import { existsSync } from "node:fs";
import { ARGS } from "@/cli/args";
import { measure } from "@/shared/utils/perf";

(async function () {
  if (ARGS.help) {
    const { printHelp } = await import("@/cli/printHelp");
    printHelp();
    return;
  }

  const isAll = ARGS.mode === "all";
  const isCode = isAll || ARGS.mode === "code";

  // Checked here because the import drops the schema
  if (isCode && !existsSync(ARGS.answers)) {
    throw new Error(`No answer file "${ARGS.answers}": pass tools/ask-proj's answers with --answers (see README-DEV)`);
  }

  if (isAll || ARGS.mode === "db") {
    const { importEPSG } = await import("@/cli/importEPSG");
    await measure("Import EPSG database", importEPSG); // There
  }

  if (isCode) {
    const { generateMappings } = await import("@/cli/generateMappings");
    await generateMappings();
  }
})();
