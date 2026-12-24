import { conversionsGenerator } from "@/mappings-generation/generators/conversionsGenerator";
import { crsGenerator } from "@/mappings-generation/generators/crsGenerator";
import { datumsGenerator } from "@/mappings-generation/generators/datumsGenerator";
import { ellipsoidsGenerator } from "@/mappings-generation/generators/ellipsoidsGenerator";
import { meridiansGenerator } from "@/mappings-generation/generators/meridiansGenerator";
import { unitsGenerator } from "@/mappings-generation/generators/unitsGenerator";
import { verticalCsGenerator } from "@/mappings-generation/generators/verticalCsGenerator";
import type { Generator } from "@/mappings-generation/generators/mappingGenerator";
import { compressMappings } from "@/mappings-generation/compression/compressMappings";
import { writePredefinedMappings } from "@/mappings-generation/writers/writePredefinedMappings";
import { writeCompressionDict } from "@/mappings-generation/writers/writeCompressionDict";
import { dedupeProj4 } from "@/mappings-generation/transformations/dedupeProj4";
import { ARGS } from "@/cli/args";
import { query } from "@/mappings-generation/db";
import projShifts from "@/mappings-generation/predefined-mappings/projShifts.json" with { type: "json" };

const generators: Generator<any>[] = [
  conversionsGenerator,
  crsGenerator,
  datumsGenerator,
  ellipsoidsGenerator,
  meridiansGenerator,
  unitsGenerator,
  verticalCsGenerator,
];

/** Warns if the datum shifts were made from another EPSG version than the database's */
async function checkShiftsVersion() {
  const [{ version }] = await query<{ version: string }>(
    `SELECT version_number AS version FROM ${ARGS.schema}.epsg_versionhistory ORDER BY version_history_code DESC LIMIT 1`,
  );

  if (projShifts.epsg !== "v" + version) {
    console.warn(
      `projShifts.json is from EPSG ${projShifts.epsg}, and the database is v${version}. ` +
        "Make it again with tools/ask-proj (see README-DEV), or new CRSs will have no +towgs84.",
    );
  }
}

export async function generateMappings() {
  await checkShiftsVersion();
  await Promise.all(generators.map((gen) => gen.generate()));
  dedupeProj4();
  generators.forEach((gen) => gen.backup());
  const dict = compressMappings();
  await Promise.all(generators.map((gen) => gen.write()).concat(writeCompressionDict(dict), writePredefinedMappings()));
}
