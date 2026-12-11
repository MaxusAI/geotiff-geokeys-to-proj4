// Holds CRS of the projection methods whose Proj4 strings differ most from PROJ (what pyproj, GDAL and QGIS use) when
// written wrong to where PROJ puts two points of each, as shifts.test.ts does for datum shifts: the centre of the CRS's
// area of use and a point a quarter of the way from its south-west corner, put through `cs2cs EPSG:4326 EPSG:<code>` by
// PROJ 9.9.0 with EPSG v13.108 and no grid files. Each is [longitude, latitude, x, y], with x and y as a GeoTIFF stores
// them. Then the strings of the extra codes and the one deprecated CRS the fixes change, and user-defined geokeys for
// the same methods.

import proj4 from "proj4";
import { describe, expect, test } from "vitest";
import { toProj4 } from "@/lib/toProj4";
import type { GeoKeys } from "@/shared/types/GeoKeys";

type Point = [number, number, number, number];

const cases: [number, string, Point, Point][] = [
  [
    3078,
    "Hotine Oblique Mercator (variant A): +no_uoff",
    [-86.27, 45, 478560.07298, 494290.23447],
    [-88.345, 43.345, 309741.34023, 313082.11589],
  ],
  [
    3167,
    "Hotine Oblique Mercator (variant A) in chains: +no_uoff",
    [102.095, 3.965, 22658.06643, 21803.28649],
    [100.8425, 2.5875, 15718.24419, 14249.32823],
  ],
  [
    3994,
    "Mercator (variant B): +lat_ts from the 1st standard parallel",
    [172.505, -42.5, 6100221.5967, -3935671.9712],
    [163.7525, -51.25, 5363828.38898, -5012680.39853],
  ],
  [
    5641,
    "Mercator (variant B) with a false easting and northing",
    [-42.035, 0.65, 5107358.30692, 10071831.3503],
    [-46.8375, -2.545, 4573069.94529, 9718664.98348],
  ],
  [
    8441,
    "Laborde Oblique Mercator: +lon_0 and +azi",
    [46.87, -18.765, 445630.14384, 815027.18494],
    [45.025, -22.2025, 254406.05698, 434086.74949],
  ],
  [
    29701,
    "Laborde Oblique Mercator from the Paris meridian",
    [46.87, -18.765, 445630.14384, 815027.18494],
    [45.025, -22.2025, 254406.05698, 434086.74949],
  ],
  [
    24370,
    "Indian yard (EPSG unit 9084)",
    [74.095, 36.325, 2953457.4751, 2225278.31607],
    [72.6375, 35.9525, 2812940.17845, 2171613.65857],
  ],
  [
    5472,
    "Clarke's yard (EPSG unit 9037)",
    [-80.115, 8.415, 1106590.14537, 1113048.4358],
    [-81.5775, 7.7825, 930336.75407, 1036478.90847],
  ],
];

const WGS84 = "+proj=longlat +datum=WGS84 +no_defs";

/** Approximate ground distance between two nearby points, in metres */
function metres(lat: number, dLon: number, dLat: number) {
  return Math.hypot(dLon * 111320 * Math.cos((lat * Math.PI) / 180), dLat * 110574);
}

/** The worst distance from PROJ's points, in metres, reading the points with the given geokeys */
function worst(geoKeys: GeoKeys, points: Point[]) {
  const projObj = toProj4(geoKeys);
  const converter = proj4(projObj.proj4, WGS84);

  return Math.max(
    ...points.map(([lon, lat, x, y]) => {
      const point = projObj.convertCoordinates({ x, y });
      const [l, b] = converter.forward([point.x, point.y], true);
      return metres(lat, l - lon, b - lat);
    }),
  );
}

describe("Projections against PROJ", () => {
  test.each(cases)("EPSG:%i (%s) lands within 1 cm of PROJ", (code, _, ...points) => {
    expect(worst({ ProjectedCSTypeGeoKey: code }, points)).toBeLessThan(0.01);
  });
});

/** User-defined projected CRS on WGS 84, in metres */
const userDefined = {
  GTModelTypeGeoKey: 1,
  GTRasterTypeGeoKey: 1,
  GeographicTypeGeoKey: 4326,
  ProjectedCSTypeGeoKey: 32767,
  ProjectionGeoKey: 32767,
  ProjLinearUnitsGeoKey: 9001,
  ProjFalseEastingGeoKey: 0,
  ProjFalseNorthingGeoKey: 0,
};

describe("Strings PROJ writes the same way", () => {
  // As in PROJ's ESRI definitions; the projection then lands where PROJ's does
  test.each([102120, 102121, 102122, 102123, 102631])("%i is Hotine variant A, with +no_uoff", (code) => {
    expect(toProj4({ ProjectedCSTypeGeoKey: code }).proj4).toMatch(/ \+no_uoff( |$)/);
  });

  test("EPSG:24571 (deprecated) is in British chains (Benoit 1895 B), EPSG unit 9062", () => {
    expect(toProj4({ ProjectedCSTypeGeoKey: 24571 }).proj4).toContain(" +to_meter=20.116782494376 ");
  });
});

describe("User-defined geokeys", () => {
  // GDAL writes Mercator (2SP) as CT_Mercator with the latitude of natural origin at 0 and the latitude of true scale
  // as ProjStdParallel1GeoKey: the same CRS as EPSG:3994
  test("Mercator (2SP) takes its latitude of true scale from ProjStdParallel1GeoKey", () => {
    const geoKeys = {
      ...userDefined,
      ProjCoordTransGeoKey: 7,
      ProjNatOriginLatGeoKey: 0,
      ProjNatOriginLongGeoKey: 100,
      ProjStdParallel1GeoKey: -41,
    };

    expect(toProj4(geoKeys).proj4).toContain("+lat_ts=-41 ");
    expect(worst(geoKeys, cases.find(([code]) => code === 3994)!.slice(2) as Point[])).toBeLessThan(0.01);
  });

  // GDAL writes a standard parallel for this method. Without one, Proj4 takes the equator, which proj4js needs written
  // out on a sphere. Where PROJ 9.9.0 puts longitude -110, latitude 35:
  test.each([
    [
      "an ellipsoid",
      { GeographicTypeGeoKey: 4326 },
      "+proj=longlat +datum=WGS84 +no_defs",
      [779236.43555, 3639204.74377],
    ],
    [
      "a sphere",
      {
        GeographicTypeGeoKey: 32767,
        GeogGeodeticDatumGeoKey: 32767,
        GeogEllipsoidGeoKey: 32767,
        GeogSemiMajorAxisGeoKey: 6371007,
        GeogSemiMinorAxisGeoKey: 6371007,
        GeogAngularUnitsGeoKey: 9102,
      },
      "+proj=longlat +R=6371007 +no_defs",
      [778365.34172, 3654259.49103],
    ],
  ] as const)(
    "Cylindrical Equal Area without a standard parallel takes the equator, on %s",
    (_, geog, from, [x, y]) => {
      const proj = toProj4({
        ...userDefined,
        ...geog,
        ProjCoordTransGeoKey: 28,
        ProjNatOriginLatGeoKey: 30,
        ProjNatOriginLongGeoKey: -117,
      }).proj4;
      const [px, py] = proj4(from, proj).forward([-110, 35]);

      expect(Math.hypot(px - x, py - y)).toBeLessThan(0.01);
    },
  );

  // GDAL writes a Hotine Oblique Mercator or Laborde CRS that has no EPSG code with its centre, azimuth and (for
  // Hotine) rectified grid angle as keys. These are the keys of four EPSG CRSs, which EPSG gives in degrees, minutes
  // and seconds, held to where PROJ puts those CRSs' points.
  const points = (code: number) => cases.find(([c]) => c === code)!.slice(2) as Point[];
  const michigan = {
    GeographicTypeGeoKey: 4269,
    ProjCoordTransGeoKey: 3,
    ProjCenterLatGeoKey: 45 + 18 / 60 + 33 / 3600,
    ProjCenterLongGeoKey: -86,
    ProjAzimuthAngleGeoKey: 337.25556,
    ProjRectifiedGridAngleGeoKey: 337.25556,
    ProjScaleAtCenterGeoKey: 0.9996,
    ProjFalseEastingGeoKey: 2546731.496,
    ProjFalseNorthingGeoKey: -4354009.816,
  };
  const peninsula = {
    GeographicTypeGeoKey: 4742,
    ProjCoordTransGeoKey: 3,
    ProjCenterLatGeoKey: 4,
    ProjCenterLongGeoKey: 102 + 15 / 60,
    ProjAzimuthAngleGeoKey: 323 + 1 / 60 + 32.86728 / 3600,
    ProjRectifiedGridAngleGeoKey: 323 + 7 / 60 + 48.3685 / 3600,
    ProjScaleAtCenterGeoKey: 0.99984,
    ProjFalseEastingGeoKey: 804671,
    ProjFalseNorthingGeoKey: 0,
  };
  const laborde = {
    GeographicTypeGeoKey: 4297,
    ProjCoordTransGeoKey: 4,
    ProjCenterLatGeoKey: -18.9,
    ProjCenterLongGeoKey: 46 + 26 / 60 + 14.025 / 3600,
    ProjAzimuthAngleGeoKey: 18.9,
    ProjScaleAtCenterGeoKey: 0.9995,
    ProjFalseEastingGeoKey: 400000,
    ProjFalseNorthingGeoKey: 800000,
  };
  const grads = (degrees: number) => (degrees * 10) / 9;

  test.each([
    ["Hotine Oblique Mercator (variant A), CT_ObliqueMercator, as EPSG:3078", michigan, points(3078)],
    [
      "Hotine Oblique Mercator (variant A) with a rectified grid angle other than its azimuth, as EPSG:3375",
      peninsula,
      [
        [101.92, 4.47, 436306.08841, 494492.74517],
        [99.97, 2.8, 219014.30011, 310530.36432],
      ] as Point[],
    ],
    [
      "the same in grads, but the azimuth, which GDAL writes in degrees",
      {
        ...peninsula,
        GeogAngularUnitsGeoKey: 9105,
        ProjCenterLatGeoKey: grads(peninsula.ProjCenterLatGeoKey),
        ProjCenterLongGeoKey: grads(peninsula.ProjCenterLongGeoKey),
        ProjRectifiedGridAngleGeoKey: grads(peninsula.ProjRectifiedGridAngleGeoKey),
      },
      [
        [101.92, 4.47, 436306.08841, 494492.74517],
        [99.97, 2.8, 219014.30011, 310530.36432],
      ] as Point[],
    ],
    [
      "Hotine Oblique Mercator (variant B), libgeotiff's code 9815, as EPSG:2056",
      {
        GeographicTypeGeoKey: 4150,
        ProjCoordTransGeoKey: 9815,
        ProjCenterLatGeoKey: 46 + 57 / 60 + 8.66 / 3600,
        ProjCenterLongGeoKey: 7 + 26 / 60 + 22.5 / 3600,
        ProjAzimuthAngleGeoKey: 90,
        ProjRectifiedGridAngleGeoKey: 90,
        ProjScaleAtCenterGeoKey: 1,
        ProjFalseEastingGeoKey: 2600000,
        ProjFalseNorthingGeoKey: 1200000,
      },
      [
        [8.225, 46.81, 2660019.11186, 1184616.16784],
        [7.0875, 46.31, 2572949.75197, 1128793.76491],
      ] as Point[],
    ],
    ["Laborde Oblique Mercator, CT_ObliqueMercator_Laborde, as EPSG:8441", laborde, points(8441)],
  ])("%s lands within 1 cm of PROJ", (_, geoKeys, pts) => {
    expect(worst({ ...userDefined, ...geoKeys }, pts)).toBeLessThan(0.01);
  });

  // libgeotiff takes 90 degrees for a missing rectified grid angle. PROJ and proj4js take the azimuth, as EPSG:3078's
  // is.
  test("Hotine without a rectified grid angle takes the azimuth's", () => {
    expect(worst({ ...userDefined, ...michigan, ProjRectifiedGridAngleGeoKey: undefined }, points(3078))).toBeLessThan(
      0.01,
    );
  });

  test("Laborde's azimuth is +azi, the only name PROJ reads", () => {
    expect(toProj4({ ...userDefined, ...laborde }).proj4).toContain(" +azi=18.9 ");
  });

  test("Hotine keeps a user-defined ProjCenterLongGeoKey over its EPSG conversion's centre", () => {
    const proj = toProj4({ ...userDefined, ProjectionGeoKey: 12150, ProjCenterLongGeoKey: -80 }).proj4;

    expect(proj).toContain("+lonc=-80 ");
    expect(proj).not.toContain("+lon_0");
  });

  test("Laborde keeps a user-defined ProjCenterLongGeoKey over its EPSG conversion's centre", () => {
    const proj = toProj4({ ...userDefined, ProjectionGeoKey: 8440, ProjCenterLongGeoKey: 47 }).proj4;

    expect(proj).toContain("+proj=labrd ");
    expect(proj).toContain("+lon_0=47 ");
    expect(proj).not.toContain("+lonc");
  });
});
