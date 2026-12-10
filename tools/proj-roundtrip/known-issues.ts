/**
 * Writes KNOWN_ISSUES.md: the CRSs the round trip lets land more than 1 cm from PROJ (those in `known-misses.json`)
 * and those the library doesn't support, grouped by why, with what PROJ does there and what a user can do.
 *
 * For each of them it asks PROJ, as build-fixture.ts does (`PROJ_DATA` holding only proj.db, `PROJ_NETWORK=OFF`):
 * - which operation PROJ uses at each of the fixture's two points (`PROJ_DEBUG=2 cs2cs`, the last operation it names,
 *   or the single one `projinfo` lists when PROJ names none), and that operation's method and parameters (from
 *   proj.db, through the sqlite3 command-line tool);
 * - where each point is on the CRS's own geographic CRS, before any datum shift, which tells the projection's part of
 *   the distance from the datum shift's;
 * - where PROJ puts each point when it reads it back from the CRS to WGS 84, as a GeoTIFF reader does;
 * - PROJ's own Proj4 string for the CRS, to see whether proj4js gets it right.
 * Where PROJ lands when it reads the library's string (proj-reads.ts) tells a string PROJ agrees with, so that only
 * proj4js is off, from one that is off for both.
 *
 * The library takes each CRS's datum shift as PROJ would at the centre of the CRS's area, the fixture's first point.
 * So a CRS that is off at the centre is explained by what PROJ does there, and one that is right at the centre by what
 * PROJ does at the other point.
 *
 * Usage: PROJ_DATA=<folder with proj.db> PROJ_NETWORK=OFF npx tsx tools/proj-roundtrip/known-issues.ts \
 *          <placements.json from report.ts> <proj-reads.json from proj-reads.ts> <output .md>
 */

import { execFile, execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { cpus } from "node:os";
import { delimiter, join } from "node:path";
import proj4 from "proj4";
import { toProj4 } from "@/lib/toProj4";
import { fixture, metres, type Placement } from "./compare";

const BIN = process.env.PROJ_BIN ?? "";
const WORKERS = Number(process.env.WORKERS ?? Math.max(1, cpus().length - 1));
const WGS84 = "+proj=longlat +datum=WGS84 +no_defs";
const ARCSEC = Math.PI / 648000;
const [placementsFile, readsFile, outFile] = process.argv.slice(2);

if (!placementsFile || !readsFile || !outFile) {
  console.error("Usage: known-issues.ts <placements.json> <proj-reads.json> <output .md>");
  process.exit(2);
}

const placements: Record<string, Placement> = JSON.parse(readFileSync(placementsFile, "utf8"));
/** Where PROJ lands when it reads the library's string: the worst distance from its own placement, by EPSG code */
const reads: Record<string, { metres: number | null }> = JSON.parse(readFileSync(readsFile, "utf8"));
const rows = new Map(fixture.rows.map((row) => [String(row[0]), row]));
const db = (process.env.PROJ_DATA ?? "")
  .split(delimiter)
  .map((d) => join(d, "proj.db"))
  .find(existsSync);

/**
 * Runs one of PROJ's tools (or sqlite3, from PATH) and resolves with its stdout and stderr, whatever its exit status;
 * rejects only when the tool can't be started at all
 */
function tool(name: string, args: string[], input = "", env: Record<string, string> = {}) {
  return new Promise<{ out: string; err: string }>((resolve, reject) => {
    const child = execFile(
      BIN && name !== "sqlite3" ? join(BIN, name) : name,
      args,
      { maxBuffer: 1 << 26, env: { ...process.env, ...env } },
      (error, out, err) =>
        (error as NodeJS.ErrnoException | null)?.code === "ENOENT"
          ? reject(new Error(`${name} can't be run: ${error!.message}`))
          : resolve({ out: String(out), err: String(err) }),
    );
    child.stdin?.on("error", () => {});
    child.stdin?.end(input);
  });
}

/** Stops before writing a report that would explain nothing because PROJ or its database can't be asked */
async function preflight() {
  if (!db) {
    throw new Error("No proj.db in PROJ_DATA");
  }

  const { out } = await tool("projinfo", ["-q", "-o", "PROJ", "EPSG:4326"]);
  const { out: version } = await tool("sqlite3", [
    "-readonly",
    db,
    "SELECT value FROM metadata WHERE key = 'EPSG.VERSION'",
  ]);

  if (!out.includes("+proj=longlat") || !version.trim()) {
    throw new Error("projinfo or sqlite3 gives no answer");
  }
}

//------------------------------//
//  What PROJ says about a CRS  //
//------------------------------//

interface Axis {
  name: string;
  direction: string;
  unit?: string | { conversion_factor: number };
}

/** Factor from an angular axis unit to degrees */
function toDegrees(axis: Axis | undefined) {
  return typeof axis?.unit === "object" ? (axis.unit.conversion_factor * 180) / Math.PI : 1;
}

interface CrsInfo {
  name: string;
  axes: Axis[];
  /** The conversion's method, for a projected CRS */
  method?: string;
  /** EPSG code of the geographic CRS the CRS is based on (itself for a geographic one) */
  base: number;
  /** Whether that geographic CRS's first axis is the latitude */
  latFirst: boolean;
}

async function crsInfo(code: string): Promise<CrsInfo | undefined> {
  const { out } = await tool("projinfo", ["-q", "-o", "PROJJSON", `EPSG:${code}`]);

  try {
    const crs = JSON.parse(out);
    const geog = crs.type === "ProjectedCRS" ? crs.base_crs : crs;
    return {
      name: crs.name,
      axes: crs.coordinate_system?.axis ?? [],
      method: crs.conversion?.method?.name,
      base: geog.id?.authority === "EPSG" ? geog.id.code : Number(code),
      latFirst: geog.coordinate_system?.axis?.[0]?.direction !== "east",
    };
  } catch {
    return undefined;
  }
}

/** An operation's name as PROJ logs it, without the note PROJ 9.9 adds when no operation's area contains the point */
function cleanOperation(name: string) {
  return name.replace(/ as a fallback due to lack of more appropriate operations$/, "").trim();
}

/** The operation PROJ uses from WGS 84 to the CRS at a point */
async function operationAt(code: string, lon: number, lat: number) {
  const { err } = await tool("cs2cs", ["EPSG:4326", `EPSG:${code}`], `${lat} ${lon}\n`, { PROJ_DEBUG: "2" });
  // The last one named: PROJ tries the best first, and moves on when it needs a grid that isn't there
  const used = [...err.matchAll(/^Using coordinate operation (.+)$/gm)].pop()?.[1];

  if (used) {
    return cleanOperation(used);
  }

  // PROJ names none when it has a single operation, which cs2cs applies anywhere: projinfo lists it, with no area
  const { out } = await tool("projinfo", [
    "-s",
    "EPSG:4326",
    "-t",
    `EPSG:${code}`,
    "--spatial-test",
    "intersects",
    "--summary",
  ]);
  const lines = out.split("\n").filter((l) => /^[^,]+, /.test(l) && !l.startsWith("Candidate"));
  return lines.length === 1 ? /^[^,]+, (.+?), (?:unknown accuracy|[\d.]+ m)/.exec(lines[0])?.[1] : undefined;
}

/** Whether GDAL swaps the axes to read a GeoTIFF (as in build-fixture.ts) */
function isNorthEast([a, b]: Axis[]) {
  if (a?.direction === "north" && b?.direction === "east") {
    return true;
  }

  return (
    a?.direction === b?.direction &&
    (a?.direction === "north" || a?.direction === "south") &&
    /^northing/i.test(a.name) &&
    /^easting/i.test(b.name)
  );
}

/** Reads cs2cs's output lines as [longitude, latitude], or undefined where it gave none */
function lonLat(out: string, latFirst: boolean) {
  return out
    .trim()
    .split("\n")
    .map((line) => {
      const [a, b] = line.split(/\s+/).map(Number);
      return Number.isFinite(a) && Number.isFinite(b) ? (latFirst ? [b, a] : [a, b]) : undefined;
    });
}

/**
 * Where PROJ puts the fixture's points when it reads them back from the CRS to WGS 84, as a GeoTIFF reader does. The
 * fixture's x and y are in the CRS's own units, as cs2cs reads them; only their order is GeoTIFF's.
 */
async function placeBack(code: string, info: CrsInfo, points: number[][]) {
  const swap = isNorthEast(info.axes);
  const input = points.map(([, , x, y]) => (swap ? `${y} ${x}\n` : `${x} ${y}\n`)).join("");
  const { out } = await tool("cs2cs", ["-f", "%.10f", `EPSG:${code}`, "EPSG:4326"], input);
  return lonLat(out, true);
}

/** Where PROJ puts points on the CRS's own geographic CRS, in degrees from its prime meridian */
async function placeOnGeographic(info: CrsInfo, points: number[][]) {
  const input = points.map(([lon, lat]) => `${lat} ${lon}\n`).join("");
  const { out } = await tool("cs2cs", ["-f", "%.10f", "EPSG:4326", `EPSG:${info.base}`], input);
  return lonLat(out, info.latFirst);
}

/**
 * How far proj4js puts the CRS's projection from PROJ's, with PROJ's own Proj4 string for the CRS: the farthest of the
 * points from where PROJ puts them on the CRS's own datum, without any datum shift. Null if proj4js can't read it.
 */
async function projectionWithProjString(
  code: string,
  info: CrsInfo,
  points: number[][],
  onDatum: (number[] | undefined)[],
): Promise<number | "no string" | "fails"> {
  const { out } = await tool("projinfo", ["-q", "-o", "PROJ", `EPSG:${code}`]);

  if (!out.includes("+proj=")) {
    return "no string";
  }

  // A geographic CRS's fixture values are in its own angular unit; PROJ's longlat string reads degrees
  const factor = info.axes.length === 2 && !info.method ? toDegrees(info.axes[0]) : 1;
  const str = out
    .trim()
    .replace(/ \+type=crs$/, "")
    .replace(/ \+(towgs84|nadgrids)=\S+/g, "");
  const own = `+proj=longlat ${(str.match(/\+(ellps|a|b|R|rf|f|pm|datum)=\S+/g) ?? []).join(" ")} +no_defs`;

  try {
    return Math.max(
      ...points.map(([, , x, y], i) => {
        const datumPoint = onDatum[i];

        if (!datumPoint) {
          return Infinity;
        }

        const [l, b] = proj4(str, own).forward([x * factor, y * factor], true);
        const d = metres(datumPoint[1], l - datumPoint[0], b - datumPoint[1]);
        return Number.isFinite(d) ? d : Infinity;
      }),
    );
  } catch {
    return "fails";
  }
}

//------------------------------------//
//  What PROJ's operations are made of //
//------------------------------------//

const TABLES = ["helmert_transformation", "grid_transformation", "other_transformation"];
const methods = new Map<string, string[]>();

async function sql(query: string) {
  const { out } = await tool("sqlite3", ["-readonly", "-separator", "|", db!, query]);
  return out.trim() ? out.trim().split("\n") : [];
}

/** The method of a current transformation, or of each step of a current concatenated operation, by name */
async function methodsInDb(name: string) {
  const q = name.replace(/'/g, "''");
  const direct = await sql(
    TABLES.map((t) => `SELECT method_name FROM ${t} WHERE name = '${q}' AND deprecated = 0`).join(" UNION ALL "),
  );

  if (direct.length) {
    return direct.slice(0, 1);
  }

  const joins = TABLES.map(
    (t, i) => `LEFT JOIN ${t} t${i} ON t${i}.auth_name = s.step_auth_name AND t${i}.code = s.step_code`,
  ).join(" ");
  return sql(
    "SELECT coalesce(t0.method_name, t1.method_name, t2.method_name, 'unknown') FROM concatenated_operation c " +
      "JOIN concatenated_operation_step s ON s.operation_auth_name = c.auth_name AND s.operation_code = c.code " +
      `${joins} WHERE c.name = '${q}' AND c.deprecated = 0 ORDER BY s.step_number`,
  );
}

/** The method of each transformation in an operation PROJ names, e.g. "Inverse of ED50 to WGS 84 (30) + UTM zone 36N" */
async function methodsOf(operation: string) {
  const found: string[] = [];

  for (const part of operation.split(" + ")) {
    const name = part.replace(/^Inverse of /, "").trim();

    if (/^Ballpark /.test(name)) {
      found.push("Ballpark");
      continue;
    }

    if (!methods.has(name)) {
      methods.set(name, await methodsInDb(name));
    }

    found.push(...methods.get(name)!);
  }

  return found;
}

/**
 * The +towgs84 of a single current Helmert transformation in an operation PROJ names, from the CRS's datum to WGS 84:
 * 7 parameters in metres, arc-seconds and parts per million, with Coordinate Frame rotations turned into Position
 * Vector ones, as `+towgs84` takes them. Undefined for a chain or a name proj.db doesn't have.
 */
async function towgs84Of(operation: string) {
  const transformations = operation
    .split(" + ")
    .filter((part) => (methods.get(part.replace(/^Inverse of /, "").trim())?.length ?? 0) > 0);

  if (transformations.length !== 1) {
    return;
  }

  const q = transformations[0].replace(/^Inverse of /, "").replace(/'/g, "''");
  const factor = (uom: string) =>
    `(SELECT conv_factor FROM unit_of_measure u WHERE u.auth_name = ${uom}_auth_name AND u.code = ${uom}_code)`;
  const [found] = await sql(
    `SELECT method_name, tx * ${factor("translation_uom")}, ty * ${factor("translation_uom")}, ` +
      `tz * ${factor("translation_uom")}, coalesce(rx * ${factor("rotation_uom")}, 0), ` +
      `coalesce(ry * ${factor("rotation_uom")}, 0), coalesce(rz * ${factor("rotation_uom")}, 0), ` +
      `coalesce(scale_difference * ${factor("scale_difference_uom")}, 0) ` +
      `FROM helmert_transformation WHERE name = '${q}' AND deprecated = 0 LIMIT 1`,
  );

  if (!found) {
    return;
  }

  const [method, ...values] = found.split("|");
  const v = values.map(Number);

  if (v.length !== 7 || !v.every(Number.isFinite)) {
    return;
  }

  const sign = /Coordinate Frame/.test(method) ? -1 : 1;
  const params = [v[0], v[1], v[2], (sign * v[3]) / ARCSEC, (sign * v[4]) / ARCSEC, (sign * v[5]) / ARCSEC, v[6] * 1e6];

  // PROJ names the operation from WGS 84 to the CRS: "Inverse of" a transformation to WGS 84 is the +towgs84 itself
  return transformations[0].startsWith("Inverse of ") ? params : params.map((x) => -x);
}

/** Whether a +towgs84 value carries the given parameters */
function sameShift(shift: string, params: number[]) {
  const values = shift.replace("+towgs84=", "").split(",").map(Number);

  while (values.length < 7) {
    values.push(0);
  }

  return values.every((x, i) => Math.abs(x - params[i]) < 1e-6);
}

/**
 * Methods a Proj4 string carries, as the generator takes them (shiftsGenerator.ts): Helmert transformations in its
 * `+towgs84`, and a longitude rotation in its `+pm`
 */
const CARRIED =
  /^((Geocentric translations|Position Vector transformation|Coordinate Frame rotation) \((geog2D|geog3D|geocentric) domain\)|Longitude rotation)$/;

//---------------------------//
//  Why a CRS is off, if so  //
//---------------------------//

const CAUSES = {
  measurement: {
    title: "Only the round trip's own measurement floor",
    fixable: "Not needed: the library agrees with PROJ",
    remedy: "Nothing",
    text: [
      "Read from the CRS to WGS 84, as a GeoTIFF reader does, the library lands within 1 cm of PROJ. The round trip",
      "made its points the other way, from WGS 84 to the CRS, and PROJ itself, sent back, lands as far from where it",
      "started: its Helmert transformations with rotations don't reverse exactly, a translation doesn't once the height",
      "is dropped (PROJ keeps it at zero in each direction), and at some points it picks another transformation on the",
      "way back.",
    ],
  },
  proj4js: {
    title: "proj4js computes the string differently from PROJ",
    fixable: "In proj4js, or in the library's string (see the last column)",
    remedy: "Use PROJ for these CRSs; report them to proj4js",
    text: [
      "PROJ, reading the library's string, lands within 1 cm of its own placement; proj4js, reading the same string,",
      "doesn't. The last column is how far proj4js puts the projection, without any datum shift, from PROJ's when it",
      "reads PROJ's own Proj4 string for the CRS instead.",
    ],
  },
  projection: {
    title: "The string's projection differs from PROJ's",
    fixable: "Yes, in the library's string",
    remedy: "Use PROJ for these CRSs",
    text: [
      "Off before any datum shift: the library's string without its datum shift lands away from where PROJ puts the",
      "point on the CRS's own datum, and PROJ itself, reading the string, is off too, so the string describes the",
      "projection differently from EPSG's definition. The last column is how far proj4js puts the projection from",
      "PROJ's when it reads PROJ's own Proj4 string for the CRS instead: where that is within 1 cm, the library can",
      "write the projection as PROJ does.",
    ],
  },
  method: {
    title: "PROJ uses a method `+towgs84` can't carry exactly",
    fixable: "Not exactly: no `+towgs84` reproduces it, though one fitted to a small area can come close",
    remedy: "Use PROJ, or give your data's region a `+towgs84` fitted to it",
    text: [
      "Where the library is off (at the centre, or at the other point when the centre is right), PROJ's transformation to",
      "WGS 84 uses a method a Proj4 string can't express exactly (the last column), so the library carries the best",
      "Helmert transformation it has instead, or none.",
    ],
  },
  notConverted: {
    title: "PROJ uses a Molodensky-Badekas transformation the library doesn't convert",
    fixable: "Only if the EPSG terms of use allow converting it (see the text)",
    remedy: "Give your data's region the converted `+towgs84`, or use PROJ",
    text: [
      "At the centre of the CRS's area, where the library means to take PROJ's choice, PROJ's transformation to WGS 84 is",
      "a Molodensky-Badekas one: a Helmert transformation that rotates about a point other than the earth's centre. Moved",
      "to the earth's centre, it is a 7-parameter Helmert transformation, which a `+towgs84` carries to within",
      "millimetres. The library's generator changes EPSG's values only as the EPSG terms of use permit (units, the sign of",
      "rotations, summed chains, reversed translations), and doesn't convert this: it carries another transformation, or",
      "none.",
    ],
  },
  notBuilt: {
    title: "PROJ uses a chain of transformations the library doesn't build yet",
    fixable: "Yes, in the library's generator",
    remedy: "Give your data's region its own `+towgs84`, or use PROJ",
    text: [
      "At the centre of the CRS's area PROJ uses Helmert transformations a `+towgs84` could carry, chained in the",
      "direction EPSG gives them (such as via ETRS89), but the library carries no shift: its generator sums the steps of",
      "other chains, and doesn't build this one.",
    ],
  },
  notReversed: {
    title: "PROJ runs a transformation with rotations backwards, which the library leaves out",
    fixable: "Only if the EPSG terms of use allow reversing it (see the text)",
    remedy: "Give your data's region its own `+towgs84`, or use PROJ",
    text: [
      'At the centre of the CRS\'s area PROJ uses a Helmert transformation, or a chain, with a step marked "(reversed)":',
      "run against the direction EPSG gives it. The library reverses a transformation only when it is translations alone,",
      "whose reverse is exact, keeping to the changes the EPSG terms of use permit; these have rotations, so it carries no",
      "shift.",
    ],
  },
  choseDifferently: {
    title: "The library's datum shift differs from PROJ's at the centre",
    fixable: "Yes, in the library's generator",
    remedy: "Give your data's region its own `+towgs84`, or use PROJ",
    text: [
      "At the centre of the CRS's area, where the library means to take PROJ's choice, its `+towgs84` (with its `+pm`)",
      "doesn't reproduce what PROJ does: it carries another transformation, a prime meridian that differs from PROJ's",
      "longitude rotation, or a shift where PROJ applies none.",
    ],
  },
  elsewhere: {
    title: "PROJ uses another transformation at the other point",
    fixable: "No: a Proj4 string has one `+towgs84`",
    remedy: "Give your data's region its own `+towgs84` (e.g. `GeogTOWGS84GeoKey` in the file), or use PROJ",
    text: [
      "PROJ picks a transformation for each point; a Proj4 string carries one `+towgs84`, which the library takes as PROJ",
      "would at the centre of the CRS's area, and matches PROJ there. At the other point PROJ picks another one.",
    ],
  },
  noneHere: {
    title: "PROJ applies no datum shift at the other point",
    fixable: "Not needed: PROJ itself has no transformation there",
    remedy: "Only if your data is there: give it a `+towgs84`",
    text: [
      "The library matches PROJ at the centre of the CRS's area, but the other point lies outside every transformation's",
      'area, where PROJ falls back to its "ballpark" (no shift), while the library\'s one `+towgs84` applies everywhere.',
    ],
  },
  noneInLibrary: {
    title: "The library applies no datum shift, PROJ does",
    fixable: "Only by departing from PROJ's choice at the centre",
    remedy: "Give your data's region its own `+towgs84`, or use PROJ",
    text: [
      "No transformation's area contains the centre of the CRS's area (it can be at sea, or in a part of the area the",
      "transformations don't cover), so the library, like PROJ there, applies no shift; at the other point PROJ has one.",
    ],
  },
  unsupported: {
    title: "Not supported by the library",
    fixable: "Yes, in the library's mappings, where proj4js has the projection",
    remedy: "Use PROJ",
    text: ["The library has no mapping for these CRSs' projection methods."],
  },
  fails: {
    title: "proj4js can't read the library's string",
    fixable: "In the library or proj4js",
    remedy: "Use PROJ",
    text: ["proj4js throws or returns no coordinates for the string."],
  },
  unexplained: {
    title: "Not explained",
    fixable: "Unknown",
    remedy: "Use PROJ",
    text: ["None of the causes above fits what PROJ says about the CRS, or PROJ couldn't be asked."],
  },
} as const;

type Cause = keyof typeof CAUSES;

interface Issue {
  code: string;
  kind: "g" | "p";
  cause: Cause;
  name: string;
  method?: string;
  metres: number | null;
  /** What PROJ uses at the centre of the CRS's area and at the other point */
  atCentre?: string;
  atOther?: string;
  /** The methods of PROJ's transformation that a Proj4 string can't carry */
  methods?: string[];
  /** How far proj4js puts the projection from PROJ's with PROJ's own Proj4 string for the CRS */
  withProjString?: number | "no string" | "fails";
}

/** Why the library, at one point, isn't where PROJ is, from what PROJ uses there */
async function causeAt(atCentre: boolean, op: string | undefined, centreOp: string | undefined, shift: string) {
  const used = op ? await methodsOf(op) : [];

  if (!used.length) {
    return { cause: "unexplained" as Cause };
  }

  if (used.includes("Ballpark")) {
    // The library has a shift where PROJ has none: at the centre, it isn't PROJ's choice
    return { cause: (shift ? (atCentre ? "choseDifferently" : "noneHere") : "unexplained") as Cause };
  }

  // Molodensky-Badekas is a Helmert transformation about another point, which a +towgs84 can carry once converted:
  // at the centre that would be the fix; at the other point it is as carriable as any Helmert transformation
  const convertible = (m: string) => /^Molodensky-Badekas /.test(m);
  const others = [...new Set(used.filter((m) => !CARRIED.test(m) && (atCentre || !convertible(m))))];

  if (atCentre && others.length && others.every(convertible)) {
    return { cause: "notConverted" as Cause, methods: others };
  }

  if (others.length) {
    return { cause: "method" as Cause, methods: others.filter((m) => m !== "unknown") };
  }

  if (!shift) {
    if (atCentre) {
      const reversed = op!
        .split(" + ")
        .some(
          (part) =>
            !part.startsWith("Inverse of ") && (methods.get(part.trim())?.length ?? 0) > 0 && !/^Ballpark /.test(part),
        );
      return { cause: (reversed ? "notReversed" : "notBuilt") as Cause };
    }

    const centreUsed = centreOp ? await methodsOf(centreOp) : [];
    return { cause: (centreUsed.includes("Ballpark") ? "noneInLibrary" : "unexplained") as Cause };
  }

  const params = await towgs84Of(op!);

  // The same parameters as PROJ's transformation, yet off: nothing here explains that
  if (params && sameShift(shift, params)) {
    return { cause: "unexplained" as Cause };
  }

  return { cause: (atCentre ? "choseDifferently" : op !== centreOp ? "elsewhere" : "unexplained") as Cause };
}

async function explain(code: string, p: Placement): Promise<Issue> {
  const [, kind, ...values] = rows.get(code) as [number, "g" | "p", ...number[]];
  const info = await crsInfo(code);
  const base: Issue = {
    code,
    kind,
    cause: "unexplained",
    name: info?.name ?? "?",
    method: info?.method,
    metres: p.metres,
  };

  if (p.errors.includes("CRSNotSupported")) {
    return { ...base, cause: "unsupported" };
  }

  if (p.metres === null) {
    return { ...base, cause: "fails" };
  }

  if (!info) {
    return base;
  }

  const points: number[][] = [];

  for (let i = 0; i < values.length; i += 4) {
    points.push(values.slice(i, i + 4));
  }

  const geokeys =
    kind === "p"
      ? { GTModelTypeGeoKey: 1, GTRasterTypeGeoKey: 1, ProjectedCSTypeGeoKey: Number(code) }
      : { GTModelTypeGeoKey: 2, GTRasterTypeGeoKey: 1, GeographicTypeGeoKey: Number(code) };
  const result = toProj4(geokeys);
  const str = result.proj4;
  const shift = /\+towgs84=\S+/.exec(str)?.[0] ?? "";
  // The CRS's own geographic CRS: its ellipsoid and prime meridian, without the datum shift
  const own = `+proj=longlat ${(str.match(/\+(ellps|a|b|R|rf|f|pm)=\S+/g) ?? []).join(" ")} +no_defs`;
  const [onDatum, back] = await Promise.all([placeOnGeographic(info, points), placeBack(code, info, points)]);

  // Each point: how far the library is from PROJ, from PROJ reading the point back, and in the projection alone
  const parts = points.map(([lon, lat, x, y], i) => {
    const point = result.convertCoordinates({ x, y });
    const [l, b] = proj4(str, WGS84).forward([point.x, point.y], true);
    const backPoint = back[i];
    const datumPoint = onDatum[i];
    const [pl, pb] = proj4(str.replace(/ \+towgs84=\S+/, ""), own).forward([point.x, point.y], true);
    return {
      total: metres(lat, l - lon, b - lat),
      fromBack: backPoint ? metres(lat, l - backPoint[0], b - backPoint[1]) : undefined,
      projection: datumPoint ? metres(datumPoint[1], pl - datumPoint[0], pb - datumPoint[1]) : undefined,
    };
  });

  const [atCentre, atOther] = await Promise.all(points.map(([lon, lat]) => operationAt(code, lon, lat)));
  const issue: Issue = { ...base, atCentre, atOther };

  if (parts.every((part) => part.fromBack !== undefined && part.fromBack <= 0.01)) {
    return { ...issue, cause: "measurement" };
  }

  const read = reads[code]?.metres;

  if (read !== null && read !== undefined && read <= 0.01) {
    return { ...issue, cause: "proj4js", withProjString: await projectionWithProjString(code, info, points, onDatum) };
  }

  if (parts.some((part) => (part.projection ?? 0) > 0.01)) {
    return {
      ...issue,
      cause: "projection",
      withProjString: await projectionWithProjString(code, info, points, onDatum),
    };
  }

  // Off at the centre, where the library takes PROJ's choice, in both directions (PROJ can pick another transformation
  // reading a point back): explained there; otherwise at the other point
  const centreOff = parts[0].total > 0.01 && (parts[0].fromBack ?? Infinity) > 0.01;
  const found = await causeAt(centreOff, centreOff ? atCentre : atOther, atCentre, shift);
  return { ...issue, ...found };
}

//--------------//
//  The report  //
//--------------//

/** A distance to 2 significant digits, in mm, cm, m or km */
function distance(m: number | string | null | undefined) {
  if (typeof m === "string") {
    return m;
  }

  if (m === null || m === undefined || !Number.isFinite(m)) {
    return "fails";
  }

  const sig = (v: number) => Number(v.toPrecision(2)).toLocaleString("en-US", { maximumFractionDigits: 6 });

  if (m < 0.001) {
    return "under 1 mm";
  }

  return m < 0.01
    ? `${sig(m * 1000)} mm`
    : m < 1
      ? `${sig(m * 100)} cm`
      : m < 1000
        ? `${sig(m)} m`
        : `${sig(m / 1000)} km`;
}

/**
 * An operation PROJ names from WGS 84 to the CRS, as read from the CRS to WGS 84: without its projection, PROJ's own
 * prime-meridian steps, conversions between geographic and geocentric coordinates, and "Inverse of"; its steps in that
 * order with those that run backwards marked "(reversed)"; and its "ballpark" as "no shift"
 */
function operationName(op: string | undefined, kind: "g" | "p") {
  if (!op) {
    return "?";
  }

  let parts = op.split(" + ");

  if (kind === "p") {
    parts = parts.slice(0, -1);
  }

  if (parts.some((part) => /^(Inverse of )?Ballpark /.test(part))) {
    return "no shift (ballpark)";
  }

  // From the CRS to WGS 84: PROJ's inverses run that way, the other steps backwards. Conversions between geographic and
  // geocentric coordinates in a chain are left out.
  return parts
    .filter((part) => !/altered to use prime meridian/.test(part) && !/^(Inverse of )?Conversion from /.test(part))
    .map((part) => (part.startsWith("Inverse of ") ? part.replace(/^Inverse of /, "") : `${part} (reversed)`))
    .reverse()
    .join(" + ");
}

/** Text for a table cell: "|" would end the cell, and "[" or "]" starts a Markdown link (EPSG names such as "[OSNet v2009]") */
const cell = (s: string) => s.replace(/[|[\]]/g, "\\$&");

/**
 * The library's EPSG version against PROJ's, for the header: when PROJ can't take the library's version in yet, the
 * round trip holds the library to PROJ's older data (see the README's "When PROJ can't take an EPSG version in"), and
 * CRSs EPSG added since then aren't measured.
 */
function epsgVersions(): string[] {
  const script = join(import.meta.dirname, "..", "..", "src", "sql", "EPSG", "PostgreSQL_Data_Script.sql");
  const ours =
    "v" +
    execFileSync("bash", [join(import.meta.dirname, "epsg-version.sh"), script], { encoding: "utf8" }).split(" ")[0];
  const theirs = fixture.epsg;
  const order = ours.localeCompare(theirs, "en", { numeric: true });

  if (order === 0) {
    return ["The library's mappings come from the same EPSG version."];
  }

  if (order < 0) {
    return [`The library's mappings come from EPSG ${ours}, older than PROJ's data.`];
  }

  return [
    `The library's mappings come from EPSG ${ours}, which PROJ's data doesn't have yet, so CRSs added to EPSG after`,
    `${theirs} aren't measured (see [the round trip's README](tools/proj-roundtrip/README.md#when-proj-cant-take-an-epsg-version-in)).`,
  ];
}

async function main() {
  await preflight();
  const codes = Object.keys(placements)
    .filter((c) => placements[c].band !== "≤ 1 cm")
    .sort((a, b) => Number(a) - Number(b));
  const issues: Issue[] = [];
  let next = 0;

  await Promise.all(
    Array.from({ length: WORKERS }, async () => {
      while (next < codes.length) {
        const code = codes[next++];
        issues.push(await explain(code, placements[code]));
      }
    }),
  );

  issues.sort((a, b) => Number(a.code) - Number(b.code));
  const all = Object.values(placements);
  const within = all.filter((p) => p.band === "≤ 1 cm").length;
  const unsupported = all.filter((p) => p.band === "not supported").length;
  const byCause = (cause: Cause) => issues.filter((i) => i.cause === cause);
  const count = (n: number) => n.toLocaleString("en-US");
  const lines: string[] = [
    "# Known issues",
    "",
    "<!-- Generated by tools/proj-roundtrip/known-issues.ts from the PROJ round trip; don't edit it by hand. -->",
    "",
    "Where the library's Proj4 strings, read by proj4js, land more than 1 cm from PROJ (the library behind pyproj, GDAL",
    `and QGIS), and which CRSs the library doesn't support. Measured for the ${count(all.length)} current EPSG projected and 2D`,
    "geographic CRSs PROJ can place, at two points of the bounding box of each one's largest area of use (its centre,",
    "and a quarter of the way from its south-west corner), against",
    `PROJ ${/Rel\. ([^\s,]+)/.exec(fixture.proj)?.[1] ?? fixture.proj} with EPSG ${fixture.epsg}` +
      (fixture.projDb ? ` (PROJ's data at ${fixture.projDb})` : "") +
      " and no grid files.",
    ...epsgVersions(),
    "",
    "| | CRSs |",
    "|---|---|",
    `| Within 1 cm of PROJ | ${count(within)} |`,
    `| More than 1 cm off | ${count(issues.length - unsupported)} |`,
    `| Not supported | ${count(unsupported)} |`,
    "",
    "## Why, and what you can do",
    "",
    "| Cause | CRSs | Can the library fix it? | What you can do |",
    "|---|---|---|---|",
  ];

  for (const cause of Object.keys(CAUSES) as Cause[]) {
    const n = byCause(cause).length;
    const c = CAUSES[cause];

    if (n) {
      const anchor = c.title
        .toLowerCase()
        .replace(/[^a-z0-9 -]/g, "")
        .replace(/ /g, "-");
      lines.push(`| [${c.title}](#${anchor}) | ${n} | ${c.fixable} | ${c.remedy} |`);
    }
  }

  lines.push(
    "",
    "The tables show the operations PROJ uses from WGS 84 to the CRS, written from the CRS to WGS 84 and without the",
    'projection and the conversions between geographic and geocentric coordinates: "(reversed)" marks a step run',
    'against the direction EPSG gives it, and "no shift (ballpark)" is PROJ\'s fallback where no transformation applies.',
    "",
    "PROJ with grid files (NADCON, NTv2 and others) is more accurate than any of these for the datums that have them; the",
    "round trip runs PROJ without grids on purpose, so its answers don't depend on what's installed.",
    "",
    "Who this affects: software that reads GeoTIFFs through this library with proj4js, such as web maps. GDAL, QGIS and",
    "pyproj read the EPSG code with PROJ itself, so they are the reference here, not affected.",
  );

  for (const cause of Object.keys(CAUSES) as Cause[]) {
    const list = byCause(cause);

    if (!list.length) {
      continue;
    }

    const c = CAUSES[cause];
    lines.push("", `## ${c.title}`, "", ...c.text);

    // The method most of them share; the table names it when there is one
    if (cause === "projection" && list.length > 1) {
      const tally = new Map<string, number>();
      list.forEach((i) => tally.set(i.method ?? "?", (tally.get(i.method ?? "?") ?? 0) + 1));
      const [top, n] = [...tally].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))[0];
      lines.push(`${n} of these ${list.length} use ${top}.`);
    }

    lines.push("");
    const ops = (i: Issue) =>
      `${cell(operationName(i.atCentre, i.kind))} | ${
        i.atOther === i.atCentre ? "the same" : cell(operationName(i.atOther, i.kind))
      }`;

    if (cause === "unsupported") {
      lines.push("| EPSG | Name | Method |", "|---|---|---|");
      list.forEach((i) => lines.push(`| ${i.code} | ${cell(i.name)} | ${cell(i.method ?? "")} |`));
    } else if (cause === "projection" || cause === "proj4js") {
      lines.push("| EPSG | Name | Method | Off by | Projection, proj4js with PROJ's string |", "|---|---|---|---|---|");
      list.forEach((i) =>
        lines.push(
          `| ${i.code} | ${cell(i.name)} | ${cell(i.method ?? "")} | ${distance(i.metres)} | ${distance(i.withProjString)} |`,
        ),
      );
    } else if (cause === "measurement" || cause === "fails") {
      lines.push("| EPSG | Name | Off by |", "|---|---|---|");
      list.forEach((i) => lines.push(`| ${i.code} | ${cell(i.name)} | ${distance(i.metres)} |`));
    } else if (cause === "method" || cause === "notConverted") {
      lines.push(
        `| EPSG | Name | Off by | PROJ at the centre | PROJ at the other point | ${cause === "method" ? "Method a Proj4 string can't carry exactly" : "Method"} |`,
        "|---|---|---|---|---|---|",
      );
      list.forEach((i) =>
        lines.push(
          `| ${i.code} | ${cell(i.name)} | ${distance(i.metres)} | ${ops(i)} | ${cell((i.methods ?? []).join(", "))} |`,
        ),
      );
    } else {
      lines.push("| EPSG | Name | Off by | PROJ at the centre | PROJ at the other point |", "|---|---|---|---|---|");
      list.forEach((i) => lines.push(`| ${i.code} | ${cell(i.name)} | ${distance(i.metres)} | ${ops(i)} |`));
    }
  }

  lines.push(
    "",
    "CRS and operation names are from the EPSG Geodetic Parameter Dataset, owned by IOGP, under its terms of use:",
    "https://epsg.org/terms-of-use.html",
    "",
  );

  writeFileSync(outFile, lines.join("\n"));
  const counts = (Object.keys(CAUSES) as Cause[]).map((c) => `${c} ${byCause(c).length}`).join(", ");
  console.log(`${issues.length} CRSs explained (${counts}) -> ${outFile}`);
}

await main();
