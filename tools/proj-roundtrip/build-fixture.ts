/**
 * Records where PROJ places points of every current EPSG projected and 2D geographic CRS. The result, the fixture
 * (`out/fixture.json`, or the file in `FIXTURE`), is what `compare.ts` holds the library to.
 *
 * PROJ is the library behind pyproj, GDAL and QGIS. For each CRS this script takes two points of the bounding box of
 * its largest area of use (the centre, and a quarter of the way from the south-west corner; where the area isn't a
 * rectangle, they can fall outside it), asks PROJ where they are from the EPSG code alone (`cs2cs EPSG:4326
 * EPSG:<code>`, which picks PROJ's best transformation to WGS 84 at each point), and records the result in the CRS's
 * own units, in the order a GeoTIFF stores model coordinates. Then it reads those coordinates back to WGS 84 with PROJ
 * (`cs2cs EPSG:<code> EPSG:4326`) and records where PROJ puts them: that is the direction a GeoTIFF reader goes, and
 * the one the library is held to. The two directions don't meet exactly: PROJ drops the height at each datum shift, its
 * Helmert transformations with rotations don't reverse exactly, and it can pick another transformation on the way
 * back, so the point read back can be centimetres, and at a few points tens or hundreds of metres, from where it
 * started.
 *
 * That order is the one GDAL reads GeoTIFFs in ("traditional GIS order", OAMS_TRADITIONAL_GIS_ORDER): it swaps a CRS
 * whose EPSG axes are north, east, so X is the easting or the longitude, and keeps any other order as EPSG gives it (so
 * a south-oriented grid keeps its westing and southing).
 *
 * Requirements: PROJ's command-line tools (`projinfo`, `cs2cs`) on PATH or in `PROJ_BIN`. To reproduce the fixture
 * exactly, use the same PROJ and EPSG versions (recorded in the fixture: `projDb` is the PROJ version the proj.db was
 * built with), with no grid files and no network: `PROJ_DATA` should point to a folder holding only `proj.db`, and
 * `PROJ_NETWORK=OFF`. Then the references don't depend on which grids happen to be installed. Without grids, PROJ uses
 * Helmert transformations for most datums, which a proj4 string can express, and for a few, methods it can't
 * (Molodensky-Badekas, geographic offsets).
 *
 * Usage: PROJ_DATA=<folder with proj.db> PROJ_NETWORK=OFF npx tsx tools/proj-roundtrip/build-fixture.ts [<file>]
 *
 * The fixture is data derived from the EPSG Geodetic Parameter Dataset, owned by IOGP and used under its terms of
 * use (https://epsg.org/terms-of-use.html). It holds coordinates computed by PROJ, not EPSG's parameter values.
 */

import { execFile } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { cpus } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { promisify } from "node:util";
import { format, resolveConfig } from "prettier";

const run = promisify(execFile);
const BIN = process.env.PROJ_BIN ?? "";
const OUT = process.argv[2] ?? process.env.FIXTURE ?? join(import.meta.dirname, "out", "fixture.json");
const WORKERS = Number(process.env.WORKERS ?? Math.max(1, cpus().length - 1));

type Kind = "geographic" | "projected";

interface Axis {
  name: string;
  abbreviation: string;
  direction: string;
  unit: string | { conversion_factor: number };
}

interface BBox {
  south_latitude: number;
  west_longitude: number;
  north_latitude: number;
  east_longitude: number;
}

/** Fixture row: code, kind, then for each point longitude, latitude, x, y, and the longitude and latitude read back */
type Row = [number, "g" | "p", ...number[]];

async function tool(name: string, args: string[], input?: string) {
  const exe = BIN ? join(BIN, name) : name;

  if (input === undefined) {
    return (await run(exe, args, { maxBuffer: 1 << 26 })).stdout;
  }

  return await new Promise<string>((resolve, reject) => {
    const child = execFile(exe, args, { maxBuffer: 1 << 26 }, (error, stdout, stderr) =>
      error ? reject(new Error(stderr.split("\n").find((l) => l.startsWith("cause:")) ?? "failed")) : resolve(stdout),
    );
    child.stdin!.end(input);
  });
}

/** The largest bounding box of the CRS's areas of use. East may be past 180 when the box crosses the antimeridian. */
function largestBox(boxes: BBox[]) {
  let best: [number, number, number, number] | undefined;
  let bestSize = -1;

  for (const b of boxes) {
    const w = b.west_longitude;
    const s = b.south_latitude;
    const n = b.north_latitude;
    let e = b.east_longitude;

    if (e < w) {
      e += 360;
    }

    const size = (e - w) * (n - s);

    if (size > bestSize) {
      bestSize = size;
      best = [w, s, e, n];
    }
  }

  return best;
}

const round = (v: number, digits: number) => Number(v.toFixed(digits));
const normLon = (lon: number) => round(((((lon + 180) % 360) + 360) % 360) - 180, 6);

/** Centre, and a quarter of the way from the south-west corner */
function samplePoints([w, s, e, n]: [number, number, number, number]) {
  return [
    [normLon((w + e) / 2), round((s + n) / 2, 6)],
    [normLon(w + (e - w) / 4), round(s + (n - s) / 4, 6)],
  ];
}

/**
 * Whether GDAL swaps the axes to read a GeoTIFF: EPSG order north, east, or a polar CRS whose axes have the same
 * direction and are named northing, easting.
 */
function isNorthEast(axes: Axis[]) {
  const [a, b] = axes;

  if (a.direction === "north" && b.direction === "east") {
    return true;
  }

  return (
    a.direction === b.direction &&
    (a.direction === "north" || a.direction === "south") &&
    /^northing/i.test(a.name) &&
    /^easting/i.test(b.name)
  );
}

/** Factor that converts degrees into the axis unit (cs2cs writes angles in degrees whatever the CRS's unit) */
function degreesToUnit(axis: Axis) {
  if (typeof axis.unit === "string") {
    return 1; // "degree"
  }

  return Math.PI / 180 / axis.unit.conversion_factor;
}

async function place(code: string): Promise<Row | string> {
  const crs = JSON.parse(await tool("projinfo", ["-q", "-o", "PROJJSON", `EPSG:${code}`]));
  const kind: Kind = crs.type === "ProjectedCRS" ? "projected" : "geographic";
  const axes = crs.coordinate_system?.axis as Axis[] | undefined;

  if (!axes || axes.length !== 2) {
    return "not a 2D CRS";
  }

  const boxes: BBox[] = crs.usages?.map((u: { bbox?: BBox }) => u.bbox).filter(Boolean) ?? [crs.bbox].filter(Boolean);
  const box = largestBox(boxes);

  if (!box) {
    return "no area of use";
  }

  const points = samplePoints(box);
  const input = points.map(([lon, lat]) => `${lat} ${lon}\n`).join("");
  const output = (await tool("cs2cs", ["-f", "%.10f", "EPSG:4326", `EPSG:${code}`], input)).trim().split("\n");

  if (output.length !== points.length) {
    return "PROJ gave no answer";
  }

  const row: Row = [Number(code), kind === "projected" ? "p" : "g"];
  const swap = isNorthEast(axes);
  const placed: number[][] = [];

  for (let i = 0; i < points.length; i++) {
    const values = output[i].split(/\s+/).slice(0, 2).map(Number);

    if (values.length !== 2 || !values.every(Number.isFinite)) {
      return "PROJ cannot place its sample points";
    }

    let [first, second] = values;

    if (kind === "geographic") {
      first *= degreesToUnit(axes[0]);
      second *= degreesToUnit(axes[1]);
    }

    const [x, y] = swap ? [second, first] : [first, second];
    const digits = kind === "geographic" ? 10 : 5; // 1e-10 degree or 1e-5 unit: far below the 1 cm checked
    placed.push([round(x, digits), round(y, digits)]);
  }

  // Read back from the CRS to WGS 84. cs2cs reads a geographic CRS's input in its own unit (writing degrees), so the
  // recorded values go in as they are, in the CRS's axis order.
  const back = placed.map(([x, y]) => (swap ? `${y} ${x}\n` : `${x} ${y}\n`)).join("");
  const read = (await tool("cs2cs", ["-f", "%.10f", `EPSG:${code}`, "EPSG:4326"], back)).trim().split("\n");

  for (let i = 0; i < points.length; i++) {
    const [readLat, readLon] = (read[i] ?? "").split(/\s+/).map(Number);

    if (!Number.isFinite(readLat) || !Number.isFinite(readLon)) {
      return "PROJ cannot read its sample points back";
    }

    row.push(points[i][0], points[i][1], ...placed[i], round(readLon, 10), round(readLat, 10));
  }

  return row;
}

async function metadata() {
  const db = (process.env.PROJ_DATA ?? "")
    .split(delimiter)
    .map((d) => join(d, "proj.db"))
    .find(existsSync);
  const meta: Record<string, string> = {};

  // The versions are read with the sqlite3 command-line tool when it is installed; they are only recorded, not used
  try {
    if (db) {
      const sql = "SELECT key, value FROM metadata WHERE key IN ('EPSG.VERSION', 'EPSG.DATE', 'PROJ.VERSION')";
      const { stdout } = await run("sqlite3", ["-readonly", db, sql]);

      for (const line of stdout.trim().split("\n")) {
        const [k, v] = line.split("|");

        if (k && v) {
          meta[k] = v;
        }
      }
    }
  } catch {}

  // "proj" with no arguments prints its release ("Rel. 9.9.0, September 15th, 2026") and its usage
  const proj = await run(BIN ? join(BIN, "proj") : "proj", [], { timeout: 10000 })
    .then((r) => r.stderr + r.stdout)
    .catch((e: { stderr?: string }) => e.stderr ?? "");
  return {
    proj: proj.split("\n")[0].trim(),
    epsg: meta["EPSG.VERSION"],
    epsgDate: meta["EPSG.DATE"],
    projDb: meta["PROJ.VERSION"],
  };
}

async function main() {
  const listed = await tool("projinfo", ["--list-crs", "projected,geographic_2d", "--authority", "EPSG", "-q"]);
  const codes = [...new Set([...listed.matchAll(/^EPSG:(\d+) /gm)].map((m) => m[1]))];
  const rows: Row[] = [];
  const dropped: Record<string, string> = {};
  let next = 0;

  await Promise.all(
    Array.from({ length: WORKERS }, async () => {
      while (next < codes.length) {
        const code = codes[next++];

        try {
          const res = await place(code);

          if (typeof res === "string") {
            dropped[code] = res;
          } else {
            rows.push(res);
          }
        } catch (e) {
          dropped[code] = `PROJ refuses it (${(e as Error).message})`;
        }
      }
    }),
  );

  rows.sort((a, b) => a[0] - b[0]);
  const meta = await metadata();

  const fixture = {
    about: [
      "Where PROJ places two points of each current EPSG projected and 2D geographic CRS, from the EPSG code alone.",
      "Each row: EPSG code, kind (g geographic, p projected), then for each point its longitude and latitude (WGS 84),",
      "its x and y in the CRS's own units, x first as a GeoTIFF stores it, and the longitude and latitude PROJ reads",
      "back from those (the direction a GeoTIFF reader goes). Made by build-fixture.ts.",
      "Derived from the EPSG Geodetic Parameter Dataset, owned by IOGP, under its terms of use:",
      "https://epsg.org/terms-of-use.html",
    ],
    ...meta,
    grids: "none (PROJ_NETWORK=OFF, no grid files)",
    point: ["longitude", "latitude", "x", "y", "longitude read back", "latitude read back"],
    created: new Date().toISOString().slice(0, 10),
    listed: codes.length,
    dropped,
    rows,
  };

  // Formatted as the repository's Prettier config wants it: one row per line, so a rebuild shows up code by code
  mkdirSync(dirname(OUT), { recursive: true });
  await writeFile(OUT, await format(JSON.stringify(fixture), { ...(await resolveConfig(OUT)), filepath: OUT }));
  console.log(`${codes.length} codes listed, ${rows.length} placed, ${Object.keys(dropped).length} dropped -> ${OUT}`);
}

await main();
