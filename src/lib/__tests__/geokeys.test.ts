// Checks how geokeys other than a CRS code are read: which of two keys for the same thing counts, the prime meridian,
// and a geographic 3D CRS in the vertical key.

import { describe, expect, test } from "vitest";
import { toProj4 } from "@/lib/toProj4";

/** User-defined geographic CRS, in degrees */
const userDefined = { GeographicTypeGeoKey: 32767, GeogAngularUnitsGeoKey: 9102 };

describe("Geokeys", () => {
  // GeoTIFF 1.1 renamed GeogGeodeticDatumGeoKey to GeodeticDatumGeoKey (the same key, 2050). Geokeys a caller builds
  // can carry both names; the newer counts.
  test("the newer of two datum keys counts", () => {
    const proj = toProj4({ ...userDefined, GeodeticDatumGeoKey: 6326, GeogGeodeticDatumGeoKey: 6267 }).proj4;

    expect(proj).toContain("+ellps=WGS84 ");
    expect(proj).not.toContain("clrk66");
  });

  test("a prime meridian key is written as +pm", () => {
    const proj = toProj4({ ...userDefined, GeogGeodeticDatumGeoKey: 6326, GeogPrimeMeridianGeoKey: 8902 }).proj4;

    expect(proj).toMatch(/ \+pm=-9\.131906111111 /);
  });

  // GeoTIFF 1.1, Annex F.3.3, Example 1, and what GDAL writes for a geographic 3D CRS: the horizontal CRS in the
  // geodetic key and the 3D CRS in the vertical key, for heights above the ellipsoid
  test.each([
    [4326, 4979],
    [4258, 4937],
  ])("a geographic 3D CRS in the vertical key is read as heights in metres (EPSG:%i with %i)", (geodetic, vertical) => {
    const projObj = toProj4({ GeodeticCRSGeoKey: geodetic, VerticalGeoKey: vertical });

    expect(projObj.errors).toEqual({});
    expect(projObj.conversionParameters.z).toBe(1);
    expect(projObj.proj4).toBe(toProj4({ GeodeticCRSGeoKey: geodetic }).proj4);
  });

  test("a geographic 2D CRS in the vertical key is still refused", () => {
    expect(toProj4({ GeodeticCRSGeoKey: 4326, VerticalGeoKey: 4326 }).errors).toEqual({ verticalCsNotSupported: 4326 });
  });
});
