import { conversionsGenerator } from "@/mappings-generation/generators/conversionsGenerator";
import { crsConversions, crsGenerator } from "@/mappings-generation/generators/crsGenerator";
import { CONVERSION_REF_KEY } from "@/shared/formats/conversion-ref";
import { measured } from "@/shared/utils/perf";

/**
 * Replaces the conversion at the start of each CRS's Proj4 string with a reference to it: `+c=<offset>`, the code of a
 * conversion in ProjectionGeoKey with exactly that string minus the CRS's code. The CRS's own EPSG conversion is used
 * when it has that string, so families of CRS (e.g. the UTM zones on one datum) share an offset, which compresses well.
 * CRS whose string doesn't start with a conversion in ProjectionGeoKey keep their full string. `decompressCrs()` puts
 * the conversion back.
 *
 * Runs after the generators' backup, so the uncompressed mappings keep full strings. Modifies global state.
 */
export const referenceConversions = measured("Reference conversions", () => {
  const codesByString = new Map<string, string[]>();

  for (const code in conversionsGenerator.state) {
    const value = conversionsGenerator.state[code];
    const str = typeof value === "object" ? value.p : value;

    if (str !== undefined) {
      codesByString.set(str, [...(codesByString.get(str) ?? []), code]);
    }
  }

  const reference = (crsCode: string, str: string) => {
    const params = str.split(" ");

    // The longest run of leading parameters that is a conversion
    for (let count = params.length - 1; count > 0; count--) {
      const codes = codesByString.get(params.slice(0, count).join(" "));

      if (codes) {
        const ownCode = String(crsConversions[crsCode]);
        const offset = Number(codes.includes(ownCode) ? ownCode : codes[0]) - Number(crsCode);
        return [`${CONVERSION_REF_KEY}=${offset}`, ...params.slice(count)].join(" ");
      }
    }

    return str;
  };

  for (const code in crsGenerator.state) {
    const value = crsGenerator.state[code];

    if (typeof value === "string") {
      crsGenerator.state[code] = reference(code, value);
    } else if (typeof value === "object") {
      value.p = reference(code, value.p);
    }
  }
});
