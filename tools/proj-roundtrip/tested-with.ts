/**
 * Writes the versions the round trip held the library to PROJ with, and what came of it: the EPSG version of the
 * mappings, PROJ and the EPSG data it read, proj4js and geotiff.js as installed for the run, and how many CRSs land
 * within 1 cm. They go into COMPATIBILITY.md's "tested with" block, and as badges into the README's badge block, each
 * between two markers. With --write the blocks are replaced; otherwise the run fails when a committed block differs, as
 * for KNOWN_ISSUES.md.
 *
 * Usage: npx tsx tools/proj-roundtrip/tested-with.ts <placements.json from report.ts> <output .md> \
 *          <COMPATIBILITY.md> <README.md> [--write]
 */

import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fixture, type Placement } from "./compare";

const START = "<!-- tested-with: written by tools/proj-roundtrip from its last run; don't edit it by hand -->";
const END = "<!-- /tested-with -->";
const BADGES_START = "<!-- badges: written by tools/proj-roundtrip from its last run; don't edit them by hand -->";
const BADGES_END = "<!-- /badges -->";
const REPO = "https://github.com/MaxusAI/geotiff-geokeys-to-proj4";

const [placementsFile, outFile, compatibilityFile, readmeFile] = process.argv.slice(2);
const write = process.argv.includes("--write");
const repo = join(import.meta.dirname, "..", "..");

/** The installed version of a package, read as a file, since some packages (geotiff) don't export package.json */
function installed(name: string): string {
  return JSON.parse(readFileSync(join(repo, "node_modules", name, "package.json"), "utf8")).version;
}

const script = join(repo, "src", "sql", "EPSG", "PostgreSQL_Data_Script.sql");
const epsg =
  "v" +
  execFileSync("bash", [join(import.meta.dirname, "epsg-version.sh"), script], { encoding: "utf8" }).split(" ")[0];
const proj = /Rel\. ([^\s,]+)/.exec(fixture.proj)?.[1] ?? fixture.proj;
const placements: Placement[] = Object.values(JSON.parse(readFileSync(placementsFile, "utf8")));
const within = placements.filter((p) => p.band === "≤ 1 cm").length;
const count = (n: number) => n.toLocaleString("en-US");

const block = [
  START,
  "",
  "| | Version |",
  "|---|---|",
  `| EPSG dataset, in the mappings | ${epsg} |`,
  `| PROJ, the reference | ${proj}, reading EPSG ${fixture.epsg}` +
    (fixture.projDb ? ` (PROJ's data at ${fixture.projDb})` : "") +
    ", with no grid files |",
  `| proj4js | ${installed("proj4")} |`,
  `| geotiff.js | ${installed("geotiff")} |`,
  "",
  `With these, ${count(within)} of the ${count(placements.length)} current EPSG projected and 2D geographic CRSs PROJ`,
  "places land within 1 cm of PROJ, read back as a GeoTIFF is read; [KNOWN_ISSUES.md](KNOWN_ISSUES.md) explains the",
  `other ${count(placements.length - within)}.`,
  "",
  END,
].join("\n");

/** A static shields.io badge: "-" and "_" doubled as shields.io asks, the rest escaped for a Markdown link */
function badge(label: string, message: string, link: string) {
  const part = (t: string) =>
    encodeURIComponent(t.replace(/-/g, "--").replace(/_/g, "__")).replace(/\(/g, "%28").replace(/\)/g, "%29");
  return `[![${label} ${message}](https://img.shields.io/badge/${part(label)}-${part(message)}-blue)](${link})`;
}

const versions = "COMPATIBILITY.md#tested-versions";
const badges = [
  BADGES_START,
  "",
  `[![PROJ round trip](${REPO}/actions/workflows/proj-roundtrip.yml/badge.svg?branch=master)](${REPO}/actions/workflows/proj-roundtrip.yml)`,
  `[![geotiff.js versions](${REPO}/actions/workflows/geotiff-js.yml/badge.svg?branch=master)](${REPO}/actions/workflows/geotiff-js.yml)`,
  badge("EPSG", epsg, versions),
  badge("PROJ", `${proj} (EPSG ${fixture.epsg})`, versions),
  badge("proj4js", installed("proj4"), versions),
  badge("geotiff.js", installed("geotiff"), versions),
  "",
  BADGES_END,
].join("\n");

writeFileSync(outFile, block + "\n\n" + badges + "\n");

/** Checks, or with --write replaces, a file's block between two markers; false when it's out of date */
function update(file: string, name: string, first: string, last: string, wanted: string) {
  const text = readFileSync(file, "utf8");
  const start = text.indexOf(first);
  const end = text.indexOf(last);

  if (start < 0 || end < start) {
    console.error(`${file} has no ${name} (${first} ... ${last})`);
    return false;
  }

  if (text.slice(start, end + last.length) === wanted) {
    console.log(`${name} is up to date`);
  } else if (write) {
    writeFileSync(file, text.slice(0, start) + wanted + text.slice(end + last.length));
    console.log(`${name} written`);
  } else {
    console.log(`${name} is out of date: the round trip fails; MISSES=write replaces it with the block in ${outFile}`);
    return false;
  }

  return true;
}

const results = [
  update(compatibilityFile, "COMPATIBILITY.md's tested-with block", START, END, block),
  update(readmeFile, "The README's badge block", BADGES_START, BADGES_END, badges),
];

if (results.includes(false)) {
  process.exitCode = 1;
}
