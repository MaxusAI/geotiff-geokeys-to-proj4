import { ProjectionGeoKey } from "@/lib/mappings/compressed/ProjectionGeoKey";
import { decompressProj4 } from "@/mappings-generation/compression/decompressProj4";
import { CONVERSION_REF_KEY } from "@/shared/formats/conversion-ref";
import { keyValuesToProj4, proj4ToKeyValues } from "@/shared/utils/proj4";

/**
 * Decompresses a CRS's Proj4 string and puts its conversion back in front: a CRS that starts with a conversion only
 * stores `+c=<offset>`, the conversion's code minus the CRS's code (see `referenceConversions()`)
 *
 * @param crsCode The CRS's code, the key it has in the CRS mapping
 * @param str The CRS's compressed Proj4 string
 * @return The CRS's Proj4 string
 */
export function decompressCrs(crsCode: number | string, str: string) {
  const params = proj4ToKeyValues(decompressProj4(str));
  const refIndex = params.findIndex((param) => param[0] === CONVERSION_REF_KEY);

  if (refIndex === -1) {
    return keyValuesToProj4(params);
  }

  const offset = params.splice(refIndex, 1)[0][1];
  const referenced = ProjectionGeoKey[Number(crsCode) + Number(offset)]!;
  const conversion = decompressProj4(typeof referenced === "object" ? referenced.p : referenced);
  return keyValuesToProj4([...proj4ToKeyValues(conversion), ...params]);
}
