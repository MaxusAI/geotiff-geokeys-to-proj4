import { forEachProjString } from "@/mappings-generation/transformations/forEachProjString";
import { PROJ4_DECIMALS } from "@/lib/const";
import { measured } from "@/shared/utils/perf";
import { toFixed } from "@/shared/utils/math";
import { keyValuesToProj4, proj4ToKeyValues } from "@/shared/utils/proj4";

/**
 * Rounds numeric parameters to `PROJ4_DECIMALS` places, as `finalizeProj4()` rounds the library's output, so the
 * mappings don't carry digits that never reach the user. Lists such as `+towgs84` are left as they are, as there.
 * Modifies global state.
 */
export const roundProj4 = measured("Round proj4 numbers", () =>
  forEachProjString((str) => {
    const params = proj4ToKeyValues(str);

    for (const param of params) {
      const value = param[1];

      if (value !== undefined && /^-?\d+(\.\d+)?$/.test(value)) {
        param[1] = toFixed(Number(value), PROJ4_DECIMALS) + "";
      }
    }

    return keyValuesToProj4(params);
  }),
);
