/**
 * Prints how far the library lands from PROJ for every CRS in the fixture, by distance band.
 *
 * Usage: npx tsx tools/proj-roundtrip/report.ts [--write] [--json <file>]
 *
 *   --write        rewrites `known-misses.json`, the CRSs the round trip lets land more than 1 cm from PROJ, and
 *                  those the library doesn't support (so that one that stops being supported fails)
 *   --json <file>  also writes every CRS's placement (distance, band, proj4 string, errors) to <file>
 */

import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { BANDS, fixture, placeAll } from "./compare";

const placements = placeAll();
const tally = Object.fromEntries(BANDS.map((b) => [b, 0])) as Record<string, number>;
const axes: Record<string, number> = {};
let withShift = 0;

for (const p of Object.values(placements)) {
  tally[p.band]++;
  const axis = /\+axis=(\S+)/.exec(p.proj4)?.[1] ?? "(none)";
  axes[axis] = (axes[axis] ?? 0) + 1;
  withShift += p.proj4.includes("+towgs84=") ? 1 : 0;
}

console.log(`PROJ: ${fixture.proj}; EPSG ${fixture.epsg}; ${fixture.rows.length} CRSs placed by PROJ`);
console.log("\nDistance from PROJ (worst of the CRS's points):");

for (const b of BANDS) {
  console.log(`  ${b.padEnd(14)} ${String(tally[b]).padStart(5)}`);
}

console.log("\n+axis values:", JSON.stringify(axes));
console.log("strings with +towgs84:", withShift);

const args = process.argv.slice(2);

if (args.includes("--write")) {
  const misses: Record<string, string> = {};

  for (const [code, p] of Object.entries(placements)) {
    if (p.band !== "≤ 1 cm") {
      misses[code] = p.band;
    }
  }

  const file = join(import.meta.dirname, "known-misses.json");
  writeFileSync(file, JSON.stringify(misses, null, 2) + "\n");
  console.log(`\n${Object.keys(misses).length} known misses written to ${file}`);
}

const jsonAt = args.indexOf("--json");

if (jsonAt !== -1 && args[jsonAt + 1]) {
  writeFileSync(args[jsonAt + 1], JSON.stringify(placements));
}
