/**
 * Puts PROJ's recorded placements (the fixture made by `build-fixture.ts`: `out/fixture.json`, or the file in
 * `FIXTURE`) through the library, the way a GeoTIFF reader would: geokeys naming the EPSG code, `toProj4()`,
 * `convertCoordinates()`, then proj4.js back to longitude and latitude on WGS 84, with proj4.js's `enforceAxis` set so
 * that it reads `+axis`. The distance from where PROJ itself puts the point read back from the CRS is how far the
 * library is from pyproj, GDAL and QGIS for that CRS.
 *
 * Read back, not where the fixture's point started: the library reads a GeoTIFF from the CRS to WGS 84, and PROJ's own
 * answer in that direction can differ from the starting point by centimetres, and at a few points by tens or hundreds
 * of metres (see build-fixture.ts). Held to the starting point, the library would be blamed for PROJ's own asymmetry.
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import proj4 from "proj4";
import { toProj4 } from "@/lib/toProj4";

/** PROJ's placements, as `build-fixture.ts` writes them */
interface Fixture {
  proj: string;
  epsg: string;
  /** The PROJ data the proj.db was built from: a PROJ commit, and the EPSG version imported into it, if any */
  projDb?: string;
  /** The values of each point in a row; a fixture without it has longitude, latitude, x and y only */
  point?: string[];
  rows: (string | number)[][];
}

/** A fixture point: where it started on WGS 84, its x and y in the CRS, and where PROJ reads it back on WGS 84 */
export interface FixturePoint {
  lon: number;
  lat: number;
  x: number;
  y: number;
  readLon: number;
  readLat: number;
}

const fixture: Fixture = JSON.parse(
  readFileSync(process.env.FIXTURE ?? join(import.meta.dirname, "out", "fixture.json"), "utf8"),
);

const WGS84 = "+proj=longlat +datum=WGS84 +no_defs";

/** A fixture row's points. In a fixture made before points were read back, the starting point stands in for it. */
export function fixturePoints(values: number[]): FixturePoint[] {
  const size = fixture.point?.length ?? 4;
  const points: FixturePoint[] = [];

  for (let i = 0; i < values.length; i += size) {
    const [lon, lat, x, y, readLon = lon, readLat = lat] = values.slice(i, i + size);
    points.push({ lon, lat, x, y, readLon, readLat });
  }

  return points;
}

/** Distance bands, from best to worst */
export const BANDS = ["≤ 1 cm", "1 cm to 5 m", "5 to 100 m", "> 100 m", "fails", "not supported"] as const;
export type Band = (typeof BANDS)[number];

export interface Placement {
  /** Worst distance of the code's points from PROJ's, in metres; null when proj4.js fails */
  metres: number | null;
  band: Band;
  proj4: string;
  errors: string[];
}

/** Approximate ground distance between two nearby points, in metres */
export function metres(lat: number, dLon: number, dLat: number) {
  const wrapped = ((((dLon + 180) % 360) + 360) % 360) - 180; // 179.9 and -180.1 are the same longitude
  return Math.hypot(wrapped * 111320 * Math.cos((lat * Math.PI) / 180), dLat * 110574);
}

export function toBand(m: number | null, notSupported = false): Band {
  if (notSupported) {
    return "not supported";
  }

  if (m === null) {
    return "fails";
  }

  return m <= 0.01 ? "≤ 1 cm" : m <= 5 ? "1 cm to 5 m" : m <= 100 ? "5 to 100 m" : "> 100 m";
}

/** Places one fixture row */
export function place(row: (string | number)[]): Placement {
  const [code, kind, ...values] = row as [number, "g" | "p", ...number[]];
  const geoKeys =
    kind === "p"
      ? { GTModelTypeGeoKey: 1, GTRasterTypeGeoKey: 1, ProjectedCSTypeGeoKey: code }
      : { GTModelTypeGeoKey: 2, GTRasterTypeGeoKey: 1, GeographicTypeGeoKey: code };

  const result = toProj4(geoKeys);
  const errors = Object.keys(result.errors);
  let worst: number | null = 0;

  try {
    const converter = proj4(result.proj4, WGS84);

    for (const { x, y, readLon, readLat } of fixturePoints(values)) {
      const point = result.convertCoordinates({ x, y });
      // `true` makes proj4js apply +axis, which it otherwise ignores (south-oriented grids need it)
      const [l, b] = converter.forward([point.x, point.y], true);
      const d = metres(readLat, l - readLon, b - readLat);

      if (!Number.isFinite(d)) {
        worst = null;
        break;
      }

      worst = Math.max(worst, d);
    }
  } catch {
    worst = null;
  }

  return { metres: worst, band: toBand(worst, "CRSNotSupported" in result.errors), proj4: result.proj4, errors };
}

/** Places every fixture row. Keys are EPSG codes. */
export function placeAll() {
  const out: Record<string, Placement> = {};

  for (const row of fixture.rows) {
    out[row[0]] = place(row);
  }

  return out;
}

export { fixture };
