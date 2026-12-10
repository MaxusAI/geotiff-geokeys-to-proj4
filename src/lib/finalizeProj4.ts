import type { GeoKeys } from "@/shared/types/GeoKeys";
import { PROJ4_DECIMALS } from "@/lib/const";
import { toFixed } from "@/shared/utils/math";

/**
 * Applies final Proj4 string transformations
 *
 * @param obj Proj4 string tokens
 * @param geoKeys Geokeys
 */
export function finalizeProj4(obj: Record<string, string | undefined>, geoKeys: GeoKeys) {
  const proj = obj["+proj"];
  const a = obj["+a"];
  const b = obj["+b"];

  // Some geokeys should be mapped to different Proj4 parameters than specified in PCSKeys

  // Hotine Oblique Mercator: PROJ and proj4js take the longitude of the projection's centre as +lonc and ignore
  // +lon_0, which only user-defined geokeys give (no EPSG string has one): ProjCenterLongGeoKey, or the natural or
  // false origin's longitude, which libgeotiff reads as the centre too. Like the other geokeys, it overrides the EPSG
  // conversion's.
  if (proj === "omerc" && obj["+lon_0"] !== undefined) {
    obj["+lonc"] = obj["+lon_0"];
    delete obj["+lon_0"];
  }

  // Cylindrical Equal Area's latitude of true scale: EPSG and GDAL give it as the latitude of the 1st standard
  // parallel (+lat_1). Without one, it is the equator, written out: proj4js has no default for it on a sphere.
  if (proj === "cea") {
    obj["+lat_ts"] = obj["+lat_1"] ?? obj["+lat_ts"] ?? "0";
    delete obj["+lat_1"];
  }

  // Mercator's latitude of true scale: EPSG's Mercator (variant B) gives it as the latitude of the 1st standard
  // parallel (+lat_1), user-defined geokeys as the latitude of natural origin (+lat_0), and a predefined string as
  // +lat_ts
  if (proj === "merc") {
    const latTs = obj["+lat_1"] ?? obj["+lat_0"] ?? obj["+lat_ts"];
    delete obj["+lat_1"];
    delete obj["+lat_0"];

    if (latTs !== undefined) {
      obj["+lat_ts"] = latTs;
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
      if (obj[from] !== undefined) {
        obj[to] ??= obj[from];
        delete obj[from];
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
  if (proj === "lcc" && obj["+lat_1"] === undefined && obj["+lat_0"] !== undefined) {
    obj["+lat_1"] = obj["+lat_0"];
  }

  const crsCode = geoKeys.ProjectedCRSGeoKey ?? geoKeys.ProjectedCSTypeGeoKey;

  // Web Mercator requires a sphere.
  // Original CRS defines an ellipsoid for some reason, it also should be replaced with a sphere.
  // See: https://github.com/matafokka/geotiff-geokeys-to-proj4/issues/7

  if (crsCode === 3857 && obj["+a"]) {
    obj["+b"] = obj["+a"];
  }

  // These projections don't work with spheres, Proj4 requires +approx parameter in this case
  if (a === b && a !== undefined && (proj === "tmerc" || proj === "utm" || proj === "etmerc")) {
    delete obj["+approx"];
  }

  // Hotine Oblique Mercator (variant A or B) with an azimuth and a rectified grid angle of 90 degrees is the Swiss
  // Oblique Mercator, and PROJ writes it so, the centre's longitude as +lon_0: omerc itself, PROJ's and proj4js's, is
  // centimetres off somerc there. Without a grid angle, PROJ and proj4js take the azimuth's.
  // https://github.com/OSGeo/PROJ/blob/9.9.0/src/iso19111/operation/conversion.cpp#L3974-L4033
  const isRightAngle = (value: string | undefined) => Math.abs(Number(value) - 90) < 1e-4;

  if (proj === "omerc" && isRightAngle(obj["+alpha"]) && (obj["+gamma"] === undefined || isRightAngle(obj["+gamma"]))) {
    obj["+proj"] = "somerc";

    if (obj["+lonc"] !== undefined) {
      obj["+lon_0"] = obj["+lonc"];
    }

    for (const key of ["+lonc", "+alpha", "+gamma", "+no_uoff"]) {
      delete obj[key];
    }
  }

  // proj4js's Swiss Oblique Mercator takes the ellipsoid's shape from +rf alone and gives NaN without it, while the
  // library writes +a and +b: +rf is added from them. PROJ then takes +rf over +b; the two agree to 1e-10 m.
  if (obj["+proj"] === "somerc" && obj["+rf"] === undefined && a !== undefined && b !== undefined && a !== b) {
    obj["+rf"] = String(Number(a) / (Number(a) - Number(b)));
  }

  // Prettify numbers
  for (const key in obj) {
    const value = obj[key];
    const float = toFixed(Number(value || "-"), PROJ4_DECIMALS);

    if (!isNaN(float)) {
      obj[key] = float + "";
    }
  }
}
