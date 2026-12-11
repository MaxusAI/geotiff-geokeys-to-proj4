/**
 * Feeds the library's proj4 string of every CRS in the fixture to PROJ itself (cs2cs), as pyproj, GDAL and QGIS
 * would read it, and prints how far PROJ then lands from where it reads the same point back from the EPSG code, by
 * distance band (both from the CRS to WGS 84, as a GeoTIFF reader goes; see compare.ts). A string PROJ won't read at
 * all counts as "PROJ refuses the string".
 *
 * Needs PROJ's cs2cs (on PATH or in `PROJ_BIN`), with the proj.db the fixture was built from (`PROJ_DATA`, and
 * `PROJ_NETWORK=OFF`).
 *
 * Usage: npx tsx tools/proj-roundtrip/proj-reads.ts [--json <file>]
 *
 *   --json <file>  also writes every CRS's result (band, distance, proj4 string) to <file>
 */

import { execFile } from "node:child_process";
import { writeFileSync } from "node:fs";
import { cpus } from "node:os";
import { join } from "node:path";
import { toProj4 } from "@/lib/toProj4";
import { BANDS, fixture, fixturePoints, metres, toBand } from "./compare";

const BIN = process.env.PROJ_BIN ?? "";
const WORKERS = Number(process.env.WORKERS ?? Math.max(1, cpus().length - 1));
const REFUSED = "PROJ refuses the string";
const WGS84 = ["+proj=longlat", "+datum=WGS84", "+no_defs"];

interface Read {
  band: string;
  metres: number | null;
  proj4: string;
}

function cs2cs(args: string[], input: string) {
  return new Promise<{ stdout: string; failed: boolean }>((resolve) => {
    const child = execFile(join(BIN, "cs2cs"), args, (error, stdout) => resolve({ stdout, failed: error !== null }));
    child.stdin?.on("error", () => {}); // cs2cs can exit before reading the points of a string it refuses
    child.stdin?.end(input);
  });
}

async function read(row: (string | number)[]): Promise<Read> {
  const [code, kind, ...values] = row as [number, "g" | "p", ...number[]];
  // The same geokeys as compare.ts gives proj4js
  const geoKeys =
    kind === "p"
      ? { GTModelTypeGeoKey: 1, GTRasterTypeGeoKey: 1, ProjectedCSTypeGeoKey: code }
      : { GTModelTypeGeoKey: 2, GTRasterTypeGeoKey: 1, GeographicTypeGeoKey: code };

  const result = toProj4(geoKeys);

  if ("CRSNotSupported" in result.errors) {
    return { band: toBand(null, true), metres: null, proj4: result.proj4 };
  }

  const points = fixturePoints(values);

  const input = points.map(({ x, y }) => {
    const point = result.convertCoordinates({ x, y });
    return `${point.x} ${point.y}\n`;
  });

  const { stdout, failed } = await cs2cs(["-f", "%.10f", ...result.proj4.split(" "), "+to", ...WGS84], input.join(""));

  if (failed && stdout.trim() === "") {
    return { band: REFUSED, metres: null, proj4: result.proj4 };
  }

  const lines = stdout.trim().split("\n");
  let worst = 0;

  for (const [i, { readLon, readLat }] of points.entries()) {
    const [l, b] = (lines[i] ?? "").split(/\s+/).map(Number);
    const d = metres(readLat, l - readLon, b - readLat);

    if (!Number.isFinite(d)) {
      return { band: toBand(null), metres: null, proj4: result.proj4 };
    }

    worst = Math.max(worst, d);
  }

  return { band: toBand(worst), metres: worst, proj4: result.proj4 };
}

const reads: Record<string, Read> = {};
let next = 0;

await Promise.all(
  Array.from({ length: WORKERS }, async () => {
    while (next < fixture.rows.length) {
      const row = fixture.rows[next++];
      reads[row[0]] = await read(row);
    }
  }),
);

const tally: Record<string, number> = {};

for (const r of Object.values(reads)) {
  tally[r.band] = (tally[r.band] ?? 0) + 1;
}

console.log(`PROJ reading the library's proj4 strings (cs2cs; EPSG ${fixture.epsg}; ${fixture.rows.length} CRSs):`);

for (const band of [...BANDS, REFUSED]) {
  console.log(`  ${band.padEnd(24)} ${String(tally[band] ?? 0).padStart(5)}`);
}

const args = process.argv.slice(2);
const jsonAt = args.indexOf("--json");

if (jsonAt !== -1 && args[jsonAt + 1]) {
  writeFileSync(args[jsonAt + 1], JSON.stringify(reads));
}
