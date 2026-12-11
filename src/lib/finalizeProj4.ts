import type { ConversionErrors } from "@/lib/types/ConversionErrors";
import { resolveSpecialCases } from "@/shared/special-cases/resolveSpecialCases";
import type { GeoKeys } from "@/shared/types/GeoKeys";
import { PROJ4_DECIMALS } from "@/lib/const";
import { toFixed } from "@/shared/utils/math";

/**
 * Applies final Proj4 string transformations
 *
 * @param projObj Proj4 parameters
 * @param geoKeys Geokeys
 */
export function finalizeProj4(
  projObj: Record<string, string | undefined>,
  geoKeys: GeoKeys,
  method: number | undefined,
  errors: ConversionErrors,
) {
  const proj = projObj["+proj"];
  const a = projObj["+a"];
  const b = projObj["+b"];

  // Some geokeys should be mapped to different Proj4 parameters than specified in PCSKeys

  // Hotine Oblique Mercator: PROJ and proj4js take the longitude of the projection's centre as +lonc and ignore
  // +lon_0, which only user-defined geokeys give (no EPSG string has one): ProjCenterLongGeoKey, or the natural or
  // false origin's longitude, which libgeotiff reads as the centre too. Like the other geokeys, it overrides the EPSG
  // conversion's.
  if (proj === "omerc" && projObj["+lon_0"] !== undefined) {
    projObj["+lonc"] = projObj["+lon_0"];
    delete projObj["+lon_0"];
  }

  // Cylindrical Equal Area's latitude of true scale: EPSG and GDAL give it as the latitude of the 1st standard
  // parallel (+lat_1). Without one, it is the equator, written out: proj4js has no default for it on a sphere.
  if (proj === "cea") {
    projObj["+lat_ts"] = projObj["+lat_1"] ?? projObj["+lat_ts"] ?? "0";
    delete projObj["+lat_1"];
  }

  // Mercator's latitude of true scale: EPSG's Mercator (variant B) gives it as the latitude of the 1st standard
  // parallel (+lat_1), user-defined geokeys as the latitude of natural origin (+lat_0), and a predefined string as
  // +lat_ts
  if (proj === "merc") {
    const latTs = projObj["+lat_1"] ?? projObj["+lat_0"] ?? projObj["+lat_ts"];
    delete projObj["+lat_1"];
    delete projObj["+lat_0"];

    if (latTs !== undefined) {
      projObj["+lat_ts"] = latTs;
    }
  }

  // Laborde Oblique Mercator: PROJ and proj4js take the longitude of the projection's centre as +lon_0 (proj4js
  // ignores +lonc there), and PROJ takes the azimuth as +azi (proj4js reads either). A +lon_0 already there, from a
  // user-defined ProjCenterLongGeoKey, stays.
  if (proj === "labrd") {
    for (const [from, to] of [
      ["+lonc", "+lon_0"],
      ["+alpha", "+azi"],
    ]) {
      if (projObj[from] !== undefined) {
        projObj[to] ??= projObj[from];
        delete projObj[from];
      }
    }
  }

  // Lambert Conic Conformal (1SP) has one standard parallel, at the latitude of natural origin. PROJ needs it as
  // +lat_1 (without it, PROJ refuses the string). proj4js assumes it already. The condition also covers Lambert Conic
  // Near-Conformal, which is written as lcc too, and user-defined geokeys.
  //
  // See http://geotiff.maptools.org/proj_list/lambert_conic_conformal_1sp.html, which quotes EPSG:
  //
  // > For a one standard parallel Lambert the natural origin of the projected coordinate system is the intersection
  // > of the standard parallel with the longitude of origin (central meridian).
  if (proj === "lcc" && projObj["+lat_1"] === undefined && projObj["+lat_0"] !== undefined) {
    projObj["+lat_1"] = projObj["+lat_0"];
  }

  const crsCode = geoKeys.ProjectedCRSGeoKey ?? geoKeys.ProjectedCSTypeGeoKey;

  // Web Mercator requires a sphere.
  // Original CRS defines an ellipsoid for some reason, it also should be replaced with a sphere.
  // See: https://github.com/matafokka/geotiff-geokeys-to-proj4/issues/7

  if (crsCode === 3857 && projObj["+a"]) {
    projObj["+b"] = projObj["+a"];
  }

  // These projections don't work with spheres, Proj4 requires +approx parameter in this case
  if (a === b && a !== undefined && (proj === "tmerc" || proj === "utm" || proj === "etmerc")) {
    delete projObj["+approx"];
  }

  const specialCaseError = resolveSpecialCases(projObj, method);

  if (specialCaseError) {
    errors.specialCaseError = specialCaseError;
  }

  // Hotine Oblique Mercator (variant A or B) with an azimuth and a rectified grid angle of 90 degrees is the Swiss
  // Oblique Mercator, and PROJ writes it so, the centre's longitude as +lon_0: omerc itself, PROJ's and proj4js's, is
  // centimetres off somerc there. Without a grid angle, PROJ and proj4js take the azimuth's.
  // https://github.com/OSGeo/PROJ/blob/9.9.0/src/iso19111/operation/conversion.cpp#L3974-L4033
  const isRightAngle = (value: string | undefined) => Math.abs(Number(value) - 90) < 1e-4;

  if (
    proj === "omerc" &&
    isRightAngle(projObj["+alpha"]) &&
    (projObj["+gamma"] === undefined || isRightAngle(projObj["+gamma"]))
  ) {
    projObj["+proj"] = "somerc";

    if (projObj["+lonc"] !== undefined) {
      projObj["+lon_0"] = projObj["+lonc"];
    }

    for (const key of ["+lonc", "+alpha", "+gamma", "+no_uoff"]) {
      delete projObj[key];
    }
  }

  // proj4js's Swiss Oblique Mercator takes the ellipsoid's shape from +rf alone and gives NaN without it, while the
  // library writes +a and +b: +rf is added from them. PROJ then takes +rf over +b; the two agree to 1e-10 m.
  if (projObj["+proj"] === "somerc" && projObj["+rf"] === undefined && a !== undefined && b !== undefined && a !== b) {
    projObj["+rf"] = String(Number(a) / (Number(a) - Number(b)));
  }

  // Prettify numbers
  for (const key in projObj) {
    const value = projObj[key];
    const float = toFixed(Number(value || "-"), PROJ4_DECIMALS);

    if (!isNaN(float)) {
      projObj[key] = float + "";
    }
  }
}
