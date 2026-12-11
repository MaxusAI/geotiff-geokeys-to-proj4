// Holds CRSs of the projection methods the library maps that it once lacked to where PROJ (what pyproj, GDAL and QGIS
// use) puts two points of each: the centre of the CRS's area of use and a point a quarter of the way from its
// south-west corner, put through `cs2cs EPSG:4326 EPSG:<code>` by PROJ 9.9.0 with EPSG v13.108 and no grid files.
// Each is [longitude, latitude, x, y], with x and y as a GeoTIFF stores them.

import proj4 from "proj4";
import { describe, expect, test } from "vitest";
import { toProj4 } from "@/lib/toProj4";

type Point = [number, number, number, number];

const cases: [number, string, Point, Point][] = [
  [
    5515,
    "Krovak Modified, axes south and west",
    [15.475, 49.82, 6082290.8212, 5671679.00835],
    [13.7825, 49.2, 6134248.51919, 5802352.50998],
  ],
  [
    5516,
    "Krovak Modified (North Orientated)",
    [15.475, 49.82, -5671679.00835, -6082290.8212],
    [13.7825, 49.2, -5802352.50998, -6134248.51919],
  ],
  [
    9549,
    "Lambert Conic Conformal (1SP variant B): standard parallel and false origin apart",
    [6.265, 45.38, 106785.02351, 72005.2347],
    [5.4575, 45.125, 43063.11885, 44403.66934],
  ],
  [
    10622,
    "Local Orthographic, in US survey feet",
    [-122.38, 37.62, 5094.80035, -1005.98266],
    [-122.405, 37.6, 2084.09823, -10825.39644],
  ],
  [
    27704,
    "Azimuthal Equidistant",
    [4.605, 56.455, 4655986.83223, 2669688.72637],
    [-18.9575, 42.8475, 2495144.41696, 1995681.76211],
  ],
  [
    27702,
    "Azimuthal Equidistant, polar",
    [0, -62.235, 3714266.977, 6500861.15658],
    [-90, -76.1175, 2163978.38599, 3402016.506],
  ],
];

/** Approximate ground distance between two nearby points, in metres */
function metres(lat: number, dLon: number, dLat: number) {
  return Math.hypot(dLon * 111320 * Math.cos((lat * Math.PI) / 180), dLat * 110574);
}

describe("Projection methods against PROJ", () => {
  test.each(cases)("EPSG:%i (%s) lands within 1 cm of PROJ", (code, _, ...points) => {
    const projObj = toProj4({ ProjectedCSTypeGeoKey: code });
    const converter = proj4(projObj.proj4, "+proj=longlat +datum=WGS84 +no_defs");

    for (const [lon, lat, x, y] of points) {
      const point = projObj.convertCoordinates({ x, y });
      const [l, b] = converter.forward([point.x, point.y], true);
      expect(metres(lat, l - lon, b - lat)).toBeLessThan(0.01);
    }
  });
});
