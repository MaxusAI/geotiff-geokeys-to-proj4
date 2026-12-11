// Reads GeoTIFFs the way users do: geotiff.js's geokeys into toProj4(), the raster's origin through
// convertCoordinates(), then proj4js back to WGS 84 with `enforceAxis` (`forward(point, true)`), so that it applies
// `+axis`. The files are written in memory with geotiff.js, their origin in the order GDAL reads a GeoTIFF's model
// coordinates (easting or longitude first for a CRS whose axes are north, east; other orders, such as the
// south-oriented grids', as EPSG gives them), at the centre of each CRS's area of use as PROJ 9.9.0 with EPSG v13.108
// and no grid files places it (the PROJ round trip's fixture). Each case is [longitude, latitude, x, y].

import { fromArrayBuffer, globals, writeArrayBuffer } from "geotiff";
import proj4 from "proj4";
import { describe, expect, test } from "vitest";
import { toProj4 } from "@/lib/toProj4";

type Point = [number, number, number, number];

const projected: [number, string, Point][] = [
  [2193, "axes north, east, stored easting first", [172.5, -40.715, 1557768.54484, 5492759.65743]],
  [27700, "a 7-parameter datum shift", [-3.5, 55.38, 305055.40551, 610582.44819]],
  [2264, "US survey feet", [-79.865, 35.17, 1741504.29863, 517924.67068]],
  [2046, "south-oriented, westing and southing (+axis=wsu)", [14.475, -22.915, 53858.50288, 2535220.46681]],
  [
    8044,
    "south-oriented, southing and westing (+axis=swu), Ferro meridian",
    [14.45, 48.995, -106383.66628, -22858.23874],
  ],
];

const southOriented = [2046, 8044];

const geographic: [number, string, Point][] = [
  [4807, "grads, Paris meridian", [2.38, 46.225, 0.0482860281, 51.361159669]],
];

/** Approximate ground distance between two nearby points, in metres */
function metres(lat: number, dLon: number, dLat: number) {
  return Math.hypot(dLon * 111320 * Math.cos((lat * Math.PI) / 180), dLat * 110574);
}

/** A 1 x 1 GeoTIFF of the CRS with its origin at (x, y), read back with geotiff.js */
async function readBack(code: number, kind: "p" | "g", x: number, y: number) {
  const buffer = await writeArrayBuffer(new Uint8Array([0]), {
    width: 1,
    height: 1,
    ModelPixelScale: [1, 1, 0],
    ModelTiepoint: [0, 0, 0, x, y, 0],
    GTRasterTypeGeoKey: 1,
    ...(kind === "p"
      ? { GTModelTypeGeoKey: 1, ProjectedCSTypeGeoKey: code }
      : { GTModelTypeGeoKey: 2, GeographicTypeGeoKey: code }),
  });
  const image = await (await fromArrayBuffer(buffer)).getImage();
  const [originX, originY] = image.getOrigin();
  const geoKeys = image.getGeoKeys();

  // geotiff.js gives null for a file without a geokey directory
  if (!geoKeys) {
    throw new Error("No geokeys");
  }

  const projObj = toProj4(geoKeys);
  return { projObj, point: projObj.convertCoordinates({ x: originX, y: originY }) };
}

describe("GeoTIFFs read with geotiff.js", () => {
  test.each([
    ...projected.map(([code, what, point]) => [code, what, "p", point] as const),
    ...geographic.map(([code, what, point]) => [code, what, "g", point] as const),
  ])("EPSG:%i (%s) lands within 1 cm of PROJ", async (code, _, kind, [lon, lat, x, y]) => {
    const { projObj, point } = await readBack(code, kind, x, y);
    const [l, b] = proj4(projObj.proj4, "+proj=longlat +datum=WGS84 +no_defs").forward([point.x, point.y], true);
    expect(metres(lat, l - lon, b - lat)).toBeLessThan(0.01);
  });

  // proj4js applies +axis only with `enforceAxis`: without it, south-oriented grids land far away
  test.each(projected.filter(([code]) => southOriented.includes(code)))(
    "EPSG:%i (%s) needs forward(point, true)",
    async (code, _, [lon, lat, x, y]) => {
      const { projObj, point } = await readBack(code, "p", x, y);
      const [l, b] = proj4(projObj.proj4, "+proj=longlat +datum=WGS84 +no_defs").forward([point.x, point.y]);
      expect(metres(lat, l - lon, b - lat)).toBeGreaterThan(1000);
    },
  );
});

// User-defined CRSs spell out their parameters as numbers (GeoDoubleParams) and their names as text (GeoAsciiParams).
// geotiff.js's writer leaves out the geokeys it has no type for, which are most of these, so the geokey directory is
// built here as the GeoTIFF spec (and GDAL) writes it, and geotiff.js only reads it, as it reads a real file. The
// geokeys are those of OSGeo's sample files (https://download.osgeo.org/geotiff/samples/), as fixtures.test.ts has
// them, where toProj4()'s strings for them are held.
interface Encoded {
  short: Record<string, number>;
  double: Record<string, number | number[]>;
  ascii: Record<string, string>;
}

const userDefined: [string, Encoded][] = [
  [
    "cea.tif, a user-defined projection",
    {
      short: {
        GTModelTypeGeoKey: 1,
        GTRasterTypeGeoKey: 1,
        GeographicTypeGeoKey: 4267,
        GeogAngularUnitsGeoKey: 9102,
        ProjectedCSTypeGeoKey: 32767,
        ProjectionGeoKey: 32767,
        ProjCoordTransGeoKey: 28,
        ProjLinearUnitsGeoKey: 9001,
      },
      double: {
        ProjStdParallel1GeoKey: 33.75,
        ProjNatOriginLongGeoKey: -117.333333333333,
        ProjFalseEastingGeoKey: 0,
        ProjFalseNorthingGeoKey: 0,
      },
      ascii: { GTCitationGeoKey: "unnamed", GeogCitationGeoKey: "NAD27" },
    },
  ],
  [
    "GeogToWGS84GeoKey5.tif, a user-defined datum with a 7-parameter shift",
    {
      short: {
        GTModelTypeGeoKey: 2,
        GTRasterTypeGeoKey: 1,
        GeographicTypeGeoKey: 32767,
        GeogGeodeticDatumGeoKey: 32767,
        GeogAngularUnitsGeoKey: 9102,
        GeogEllipsoidGeoKey: 7004,
      },
      double: { GeogTOWGS84GeoKey: [598.1, 73.7, 418.2, 0.202, 0.045, -2.455, 6.7] },
      ascii: {},
    },
  ],
];

/** GeoKeyDirectory, GeoDoubleParams and GeoAsciiParams for the geokeys, as the GeoTIFF spec lays them out */
function directory({ short, double, ascii }: Encoded) {
  const codes = Object.fromEntries(Object.entries(globals.geoKeyNames).map(([code, name]) => [name, Number(code)]));
  const entries: number[][] = [];
  const doubles: number[] = [];
  let text = "";

  for (const [name, value] of Object.entries(short)) {
    entries.push([codes[name], 0, 1, value]);
  }

  for (const [name, value] of Object.entries(double)) {
    const values = [value].flat();
    entries.push([codes[name], 34736, values.length, doubles.length]);
    doubles.push(...values);
  }

  for (const [name, value] of Object.entries(ascii)) {
    entries.push([codes[name], 34737, value.length + 1, text.length]);
    text += value + "|";
  }

  entries.sort((a, b) => a[0] - b[0]);
  return {
    GeoKeyDirectory: [1, 1, 0, entries.length, ...entries.flat()],
    GeoDoubleParams: doubles,
    GeoAsciiParams: text,
  };
}

describe("User-defined GeoTIFFs read with geotiff.js", () => {
  test.each(userDefined)("%s: the geokeys, and toProj4()'s string, come through unchanged", async (_, encoded) => {
    const buffer = await writeArrayBuffer(new Uint8Array([0]), {
      width: 1,
      height: 1,
      ModelPixelScale: [1, 1, 0],
      ModelTiepoint: [0, 0, 0, 0, 0, 0],
      ...directory(encoded),
    });
    const geoKeys = (await (await fromArrayBuffer(buffer)).getImage()).getGeoKeys();

    if (!geoKeys) {
      throw new Error("No geokeys");
    }

    const expected = { ...encoded.short, ...encoded.double, ...encoded.ascii };
    // geotiff.js gives a list of numbers, such as GeogTOWGS84GeoKey, as a Float64Array
    const read = Object.fromEntries(
      Object.entries(geoKeys).map(([key, value]) => [
        key,
        ArrayBuffer.isView(value) ? Array.from(value as Float64Array) : value,
      ]),
    );
    expect(read).toEqual(expected);
    expect(toProj4(geoKeys).proj4).toBe(toProj4(expected).proj4);
  });
});
