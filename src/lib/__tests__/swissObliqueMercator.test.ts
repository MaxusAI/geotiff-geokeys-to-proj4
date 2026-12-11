// Holds the Hotine Oblique Mercator CRS whose azimuth and rectified grid angle are 90 degrees, which PROJ (what pyproj,
// GDAL and QGIS use) writes as the Swiss Oblique Mercator, to where PROJ puts two points of each: the centre of the
// CRS's area of use and a point a quarter of the way from its south-west corner, put through `cs2cs EPSG:4326
// EPSG:<code>` by PROJ 9.9.0 with EPSG v13.108 and no grid files. Each is [longitude, latitude, x, y], with x and y as
// a GeoTIFF stores them.

import proj4 from "proj4";
import { describe, expect, test } from "vitest";
import { toProj4 } from "@/lib/toProj4";

type Point = [number, number, number, number];

const cases: [number, string, Point, Point][] = [
  [
    23700,
    "HD72 / EOV, where proj4js's omerc was centimetres off",
    [19.505, 47.16, 684692.7847, 201865.8422],
    [17.8075, 46.45, 554733.03527, 123596.55653],
  ],
  [2056, "CH1903+ / LV95", [8.225, 46.81, 2660019.11186, 1184616.16784], [7.0875, 46.31, 2572949.75197, 1128793.76491]],
  [
    21780,
    "CH1903 (Bern) / LV03C, its centre on the Bern meridian",
    [8.225, 46.81, 60019.11186, -15383.83216],
    [7.0875, 46.31, -27050.24803, -71206.23509],
  ],
];

/** Approximate ground distance between two nearby points, in metres */
function metres(lat: number, dLon: number, dLat: number) {
  return Math.hypot(dLon * 111320 * Math.cos((lat * Math.PI) / 180), dLat * 110574);
}

describe("Swiss Oblique Mercator against PROJ", () => {
  test.each(cases)("EPSG:%i (%s) is somerc and lands within 1 cm of PROJ", (code, _, ...points) => {
    const projObj = toProj4({ ProjectedCSTypeGeoKey: code });
    const converter = proj4(projObj.proj4, "+proj=longlat +datum=WGS84 +no_defs");

    expect(projObj.proj4).toContain("+proj=somerc ");

    for (const [lon, lat, x, y] of points) {
      const point = projObj.convertCoordinates({ x, y });
      const [l, b] = converter.forward([point.x, point.y], true);
      expect(metres(lat, l - lon, b - lat)).toBeLessThan(0.01);
    }
  });

  // The rule is applied at run time, so a CRS with no EPSG code that names EOV's conversion gets it too
  test("a user-defined CRS with EOV's conversion (ProjectionGeoKey 19931) is somerc, within 1 cm of PROJ", () => {
    const projObj = toProj4({
      GeographicTypeGeoKey: 4237,
      ProjectedCSTypeGeoKey: 32767,
      ProjectionGeoKey: 19931,
      ProjLinearUnitsGeoKey: 9001,
    });
    const converter = proj4(projObj.proj4, "+proj=longlat +datum=WGS84 +no_defs");

    expect(projObj.proj4).toContain("+proj=somerc ");

    for (const [lon, lat, x, y] of cases[0].slice(2) as Point[]) {
      const [l, b] = converter.forward([x, y], true);
      expect(metres(lat, l - lon, b - lat)).toBeLessThan(0.01);
    }
  });
});
