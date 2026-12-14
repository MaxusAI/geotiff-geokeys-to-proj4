import { ARGS } from "@/cli/args";
import { query } from "@/mappings-generation/db";
import type { Generator } from "@/mappings-generation/generators/mappingGenerator";
import { once } from "@/shared/utils/misc";
import { conversionsGenerator, operationParameters } from "@/mappings-generation/generators/conversionsGenerator";
import { unitsGenerator } from "@/mappings-generation/generators/unitsGenerator";
import { toDeg } from "@/mappings-generation/generators/utils/toDeg";

// Datum shifts to WGS 84 ("+towgs84") from the EPSG dataset's own transformations, chosen the way PROJ chooses one.
//
// PROJ (what pyproj, GDAL and QGIS use) transforms a point with the best transformation whose area of use contains it.
// A Proj4 string carries a single shift for the whole CRS, so the one PROJ uses at the centre of the CRS's area of use
// is taken. Left out: the transformations PROJ adds of its own, such as "ETRS89 to ETRF89"; only EPSG's are read.
//
// Reading this next to PROJ 9.9.0: the pieces follow what PROJ does when asked for WGS 84 coordinates, as in
// "cs2cs EPSG:<code> EPSG:4326", except the point test in contains(). "PROJ:" names the PROJ function a piece follows,
// and each link to PROJ's lines is followed by a quote of them ("> ", without indentation) in case the link stops
// working; a bare "#L..." points into the file linked last before it. "Differs:" says where the result can differ
// from PROJ's, "Left out:" names PROJ rules not followed, and "Not from PROJ:" marks a piece of its own. What each
// difference changes is in https://github.com/matafokka/geotiff-geokeys-to-proj4/pull/13. The quotes are from
// PROJ 9.9.0, copyright its authors, under the MIT licence:
// https://github.com/OSGeo/PROJ/blob/9.9.0/COPYING
//
// Steps 1 and 2 run once, in generate(): (1) read EPSG's transformations to WGS 84 and between datums, and (2) where a
// datum has no direct link to WGS 84 that runs without a grid file, chain two through another datum. Steps 3 to 5 run
// for each CRS and datum, in chooseShift(): (3) keep the transformations that overlap its area (from a 2D CRS or a
// datum, the geographic 2D ones if any), (4) rank them (compare()), and (5) take the one PROJ takes at the centre
// (suggestedOperation()).
//
// Values are written as EPSG gives them, changed only as the EPSG Dataset Terms of Use permit (Table 1): units are
// converted, Coordinate Frame rotations written as Position Vector ones, a chain's steps summed, and a transformation
// reversed only where that's exact.

/** Geographic bounding box. East is less than west if the box crosses the antimeridian. */
export interface Box {
  w: number;
  s: number;
  e: number;
  n: number;
}

/** A way to get from a datum to WGS 84 that a "+towgs84" can express */
export interface Shift {
  /** "+towgs84" value */
  t: string;

  /** Accuracy in metres, if known */
  acc: number | null;

  /** Name of the transformation (used for ranking only, as PROJ does) */
  name: string;

  /** Longitude rotation in degrees, if the transformation rotates longitude first */
  lon?: number;

  /** Number of transformations PROJ concatenates for it, relative to PROJ's count (used for ranking only) */
  steps: number;

  /** Whether all its transformations are geographic 2D ones (used for choosing only) */
  geog2D: boolean;

  /** Area of use */
  box: Box;

  /** Whether the area of use is offshore */
  offshore: boolean;
}

/** Translations only */
const TRANSLATIONS = new Set([9603, 1031, 1035]);

/** Position Vector rotations */
const POSITION_VECTOR = new Set([9606, 1033, 1037]);

/** Coordinate Frame rotations, which are Position Vector ones with signs reversed */
const COORDINATE_FRAME = new Set([9607, 1032, 1038]);

const HELMERT = [...TRANSLATIONS, ...POSITION_VECTOR, ...COORDINATE_FRAME];

/** Changes only the prime meridian */
const LONGITUDE_ROTATION = 9601;

/** Longitude offset, the parameter of a longitude rotation */
const LONGITUDE_OFFSET = 8602;

/**
 * Methods between geographic 2D CRSs: translations, Position Vector, Coordinate Frame, longitude rotation. Differs: the
 * 2D rule in chooseShift() keys on these methods, where PROJ keys on the CRSs' kind.
 */
const GEOG2D = new Set([9603, 9606, 9607, LONGITUDE_ROTATION]);

/** WGS 84: geographic 2D, geographic 3D and geocentric */
const WGS84 = new Set([4326, 4979, 4978]);

/** WGS 84 ensemble datum */
const WGS84_DATUM = 6326;

/** The units the shifts are written in, by the base unit of EPSG's unit: metres, arc-seconds and parts per million */
const TARGET_UNITS: Record<string, number | undefined> = { metre: 9001, radian: 9104, scale: 9202 };

/** dX, dY, dZ, rX, rY, rZ, dS */
const PARAMETERS = [8605, 8606, 8607, 8608, 8609, 8610, 8611];

interface OpRow {
  code: number;
  deprecated: number;
  name: string;
  method: number;
  source: number;
  target: number;
  accuracy: number | null;
  w: number | null;
  s: number | null;
  e: number | null;
  n: number | null;
  area: string | null;
}

interface Step {
  /** Parameters in the forward direction: dX, dY, dZ, rX, rY, rZ, dS. Undefined for a longitude rotation. */
  v?: number[];

  /** Longitude rotation in degrees, before the parameters. Undefined if there is none. */
  lon?: number;

  acc: number | null;
  name: string;
  steps: number;
  geog2D: boolean;
  box: Box;
  offshore: boolean;
}

/**
 * Removes the noise that multiplying a decimal by a factor leaves, after each conversion and sum. Not from PROJ: a
 * helper for the generator's arithmetic.
 */
function clean(x: number) {
  return x === 0 ? 0 : Number(x.toPrecision(12));
}

/** A number as written in a "+towgs84" value, never with an exponent. Not from PROJ: output formatting. */
function format(x: number) {
  const s = String(clean(x));
  return s.includes("e")
    ? clean(x)
        .toFixed(15)
        .replace(/\.?0+$/, "")
    : s;
}

/**
 * The transformation's parameters as Position Vector ones in metres, arc-seconds and ppm, or undefined if unknown.
 *
 * PROJ: Transformation::getTOWGS84Parameters(), which reverses the signs of Coordinate Frame rotations:
 * https://github.com/OSGeo/PROJ/blob/9.9.0/src/iso19111/operation/transformation.cpp#L207
 * > ci_find(methodName, "Coordinate Frame") != std::string::npos) ||
 *
 * https://github.com/OSGeo/PROJ/blob/9.9.0/src/iso19111/operation/transformation.cpp#L251
 * > const double rotSign = invertRotSigns ? -1.0 : 1.0;
 *
 * Differs: a missing parameter counts as 0, where PROJ gives up.
 */
function toParameters(row: OpRow) {
  const values = [0, 0, 0, 0, 0, 0, 0];

  for (const { f1: code, f2: value, f3: uom } of operationParameters[row.code] ?? []) {
    const i = PARAMETERS.indexOf(code);

    if (i === -1) {
      continue;
    }

    const unit = uom === null ? undefined : unitsGenerator.state[uom];
    const target = unit ? unitsGenerator.state[TARGET_UNITS[unit.t] ?? ""] : undefined;

    if (value === null || !unit || !target) {
      return;
    }

    // Through the target unit's own factor, so that a value already in that unit stays as it is
    values[i] = clean((value * unit.m) / target.m);
  }

  if (COORDINATE_FRAME.has(row.method)) {
    for (let i = 3; i < 6; i++) {
      values[i] = clean(-values[i]);
    }
  }

  return values;
}

/** A longitude rotation in degrees, or undefined if its value or unit is unknown (see primeMeridian()). */
function toRotation(row: OpRow) {
  const offset = operationParameters[row.code]?.find((p) => p.f1 === LONGITUDE_OFFSET);
  return offset && offset.f2 !== null && offset.f3 !== null ? toDeg(offset.f2, offset.f3) : undefined;
}

/**
 * The parameters from the other end, or undefined if they can't be reversed exactly.
 *
 * PROJ: createFromCoordinateReferenceSystemCodes() runs an operation backwards when it needs to:
 * https://github.com/OSGeo/PROJ/blob/9.9.0/src/iso19111/factory.cpp#L7523
 * > op = op->inverse();
 *
 * Differs: only translations alone are reversed, by changing their signs, as only for them is that exact; where PROJ
 * runs a 7-parameter transformation backwards, as for EPSG:6988-6991, whose datum EPSG links to WGS 84 only by
 * EPSG:9189, that shift isn't written.
 */
function reverse(v: number[]) {
  return v.slice(3).some((x) => x !== 0) ? undefined : v.map((x) => clean(-x));
}

/**
 * Two steps' parameters summed. Not from PROJ: a Proj4 string holds one "+towgs84", where PROJ runs the steps one after
 * the other. It's exact when every step after the first is translations alone; otherwise it leaves out the products of
 * a later step's rotations and scale difference with the earlier steps' values.
 */
function sum(a: number[], b: number[]) {
  return a.map((x, i) => clean(x + b[i]));
}

/**
 * One step after the other, or undefined if a longitude rotation would come after a shift: "+pm" is applied before
 * "+towgs84". Not from PROJ: see sum().
 */
function chain(a: Pick<Step, "v" | "lon">, b: Pick<Step, "v" | "lon">): Pick<Step, "v" | "lon"> | undefined {
  if (b.lon !== undefined && a.v?.some((x) => x !== 0)) {
    return;
  }

  return {
    v: a.v && b.v ? sum(a.v, b.v) : (a.v ?? b.v),
    lon: a.lon === undefined ? b.lon : b.lon === undefined ? a.lon : a.lon + b.lon,
  };
}

/** The "+towgs84" value: 3 numbers if there's no rotation or scale, else 7. Not from PROJ: output formatting. */
function toTowgs84(v: number[]) {
  const values = v.slice(3).every((x) => x === 0) ? v.slice(0, 3) : v;
  return values.map(format).join(",");
}

/** West and east of a box with east past west, for arithmetic. Not from PROJ: a helper. */
function span(box: Box) {
  return [box.w, box.e < box.w ? box.e + 360 : box.e];
}

/**
 * PROJ's "pseudo area": the box's area on a unit sphere. FilterResults::sort() works it out in degrees, which orders
 * boxes the same way.
 *
 * PROJ: add_coord_op_to_list(), for pj_get_suggested_operation():
 * https://github.com/OSGeo/PROJ/blob/9.9.0/src/crs_to_crs.cpp#L126-L127
 * > // Integrate cos(lat) between south_lat and north_lat
 * > const double pseudoArea = (e - w) * (std::sin(n) - std::sin(s));
 */
function pseudoArea(box: Box) {
  const [w, e] = span(box);
  const rad = Math.PI / 180;
  return (e - w) * rad * (Math.sin(box.n * rad) - Math.sin(box.s * rad));
}

/**
 * The overlap of two boxes, worked out with shifts of 360° instead of PROJ's cases.
 *
 * PROJ: GeographicBoundingBox::Private::intersection(), which keeps the larger part where one box crosses the
 * antimeridian and the other doesn't:
 * https://github.com/OSGeo/PROJ/blob/9.9.0/src/iso19111/metadata.cpp#L471
 * > // Return larger of two parts of the multipolygon
 *
 * Differs: in rounding in the last digits, for boxes that only touch along a parallel (no overlap here), and for a box
 * across the antimeridian against one around the world (only its larger part here).
 */
function intersect(a: Box, b: Box): Box | undefined {
  const [aw, ae] = span(a);
  const [bw, be] = span(b);
  const s = Math.max(a.s, b.s);
  const n = Math.min(a.n, b.n);
  let best: Box | undefined;

  for (const shift of [-360, 0, 360]) {
    const w = Math.max(aw, bw + shift);
    const e = Math.min(ae, be + shift);

    if (w < e && s < n && (!best || pseudoArea({ w, s, e, n }) > pseudoArea(best))) {
      best = { w, s, e, n };
    }
  }

  // Back to the Box convention: longitudes within ±180, east less than west if the box crosses the antimeridian
  if (best) {
    best.w = best.w >= 180 ? best.w - 360 : best.w;
    best.e = best.e > 180 ? best.e - 360 : best.e;
  }

  return best;
}

/**
 * Whether the inner box lies within the outer one, worked out with shifts of 360° like intersect().
 *
 * PROJ: GeographicBoundingBox::contains(), where a box around the world contains any other within its latitudes that
 * has a width:
 * https://github.com/OSGeo/PROJ/blob/9.9.0/src/iso19111/metadata.cpp#L302-L303
 * > if (W == -180.0 && E == 180.0) {
 * > return oW != oE;
 */
function within(outer: Box, inner: Box) {
  if (inner.s < outer.s || inner.n > outer.n) {
    return false;
  }

  if (outer.w === -180 && outer.e === 180) {
    return inner.w !== inner.e;
  }

  const [ow, oe] = span(outer);
  const [iw, ie] = span(inner);
  return [-360, 0, 360].some((k) => iw + k >= ow && ie + k <= oe);
}

/**
 * Whether a box contains a point, in longitude and latitude, as PROJ tests it going from WGS 84 to a CRS, the
 * direction the tests' PROJ points were made in.
 *
 * PROJ: pj_get_suggested_operation(), in the coordinates of the CRS it starts from:
 * https://github.com/OSGeo/PROJ/blob/9.9.0/src/trans.cpp#L92
 * > } else if (coord.xyzt.x >= alt.minxSrc &&
 *
 * Differs: reading a projected CRS into WGS 84, PROJ's box reprojected into the CRS takes in a little more near its
 * edges, so it can take another shift at the centre, as for EPSG:3069.
 */
function contains(box: Box, lon: number, lat: number) {
  if (lat < box.s || lat > box.n) {
    return false;
  }

  return box.e >= box.w ? lon >= box.w && lon <= box.e : lon >= box.w || lon <= box.e;
}

/** The centre of a box. Not from PROJ: PROJ chooses at each point, and a Proj4 string carries one shift. */
export function centre(box: Box) {
  const [w, e] = span(box);
  const lon = (w + e) / 2;
  return [lon > 180 ? lon - 360 : lon, (box.s + box.n) / 2];
}

/** Datum of each geodetic CRS */
const datumOfCrs: Record<number, number | undefined> = {};

/** Candidate shifts of each datum */
const shiftsOfDatum: Record<number, Shift[] | undefined> = {};

/** Largest area of use of each CRS and datum. Keys: "epsg_coordinatereferencesystem:<code>", "epsg_datum:<code>" */
const boxes: Record<string, Box | undefined> = {};

/** Area of use of a CRS, or `undefined` if EPSG gives none */
export function boxOfCrs(code: number | string) {
  return boxes["epsg_coordinatereferencesystem:" + code];
}

/** Area of use of a datum, or `undefined` if EPSG gives none */
export function boxOfDatum(code: number | string) {
  return boxes["epsg_datum:" + code];
}

/** A step, with the CRSs it goes between */
type SourcedStep = Step & { source: number; target: number };

/** Shifts between pairs of datums, in both directions where that's exact. Key: "from>to". */
type Direct = Record<string, Step[] | undefined>;

interface Supersession {
  code: number;
  by: number;
}

// Reading EPSG's tables. The queries are the generator's own: PROJ reads its database, proj.db, which is filled from
// the same tables.

/** The datum of each CRS, a projected CRS's through its base CRS */
async function readDatumsOfCrs() {
  const crsRows = await query<{ code: number; datum: number | null }>(`
    SELECT crs.coord_ref_sys_code AS code, COALESCE(crs.datum_code, base.datum_code) AS datum
    FROM ${ARGS.schema}.epsg_coordinatereferencesystem crs
      LEFT JOIN ${ARGS.schema}.epsg_coordinatereferencesystem base ON base.coord_ref_sys_code = crs.base_crs_code
  `);

  for (const row of crsRows) {
    datumOfCrs[row.code] = row.datum ?? undefined;
  }
}

/**
 * The area of use of each CRS and datum. Not from PROJ: datums' areas, for the datum mapping (GeogGeodeticDatumGeoKey).
 */
async function readAreas() {
  const boxRows = await query<{ t: string; code: number } & Box>(`
    SELECT u.object_table_name AS t, u.object_code AS code, e.bbox_west_bound_lon AS w, e.bbox_south_bound_lat AS s,
      e.bbox_east_bound_lon AS e, e.bbox_north_bound_lat AS n
    FROM ${ARGS.schema}.epsg_usage u JOIN ${ARGS.schema}.epsg_extent e ON e.extent_code = u.extent_code
    WHERE u.object_table_name IN ('epsg_coordinatereferencesystem', 'epsg_datum') AND e.bbox_west_bound_lon IS NOT NULL
  `);

  // The largest box, where a CRS or a datum has several: it covers the most of where the CRS is used. Differs: PROJ
  // takes a CRS's first area of use, in the order createPropertiesSearchUsages() gives: those whose scope says "large
  // scale" first, then as proj.db holds them, since it leaves the usage codes empty:
  // https://github.com/OSGeo/PROJ/blob/9.9.0/src/iso19111/factory.cpp#L4252-L4254
  // > // This replaces use of "ORDER BY score, usage.auth_name, usage.code" in
  // > // the above query because it is significantly slower with the use of an
  // > // auxiliary database.
  // https://github.com/OSGeo/PROJ/blob/9.9.0/data/sql/commit.sql#L60
  // > UPDATE usage SET auth_name = NULL, code = NULL;
  function size(box: Box) {
    return (span(box)[1] - box.w) * (box.n - box.s);
  }

  for (const row of boxRows) {
    const key = row.t + ":" + row.code;
    const box = { w: row.w, s: row.s, e: row.e, n: row.n };

    if (!boxes[key] || size(box) > size(boxes[key])) {
      boxes[key] = box;
    }
  }
}

/**
 * EPSG's single transformations that a "+towgs84" or "+pm" can express, and its concatenated operations, each with its
 * first area of use and that area's description.
 *
 * PROJ: createPropertiesSearchUsages() names an area by its description:
 * https://github.com/OSGeo/PROJ/blob/9.9.0/src/iso19111/factory.cpp#L4232
 * > "SELECT extent.description, extent.south_lat, "
 *
 * Differs: the first area is the one with the lowest usage code, where PROJ takes them in the order readAreas()
 * describes. Left out: PROJ reads an accuracy of 999 as unknown.
 */
async function readOperations() {
  const opRows = await query<OpRow>(`
    SELECT
      op.coord_op_code AS code,
      op.coord_op_name AS name,
      op.coord_op_method_code AS method,
      op.source_crs_code AS source,
      op.target_crs_code AS target,
      op.coord_op_accuracy AS accuracy,
      op.deprecated,
      ext.bbox_west_bound_lon AS w,
      ext.bbox_south_bound_lat AS s,
      ext.bbox_east_bound_lon AS e,
      ext.bbox_north_bound_lat AS n,
      ext.extent_description AS area
    FROM ${ARGS.schema}.epsg_coordoperation op
      LEFT JOIN LATERAL (
        SELECT e.* FROM ${ARGS.schema}.epsg_usage u
          JOIN ${ARGS.schema}.epsg_extent e ON e.extent_code = u.extent_code
        WHERE u.object_table_name = 'epsg_coordoperation' AND u.object_code = op.coord_op_code
        ORDER BY u.usage_code
        LIMIT 1
      ) ext ON TRUE
    WHERE (
      (op.coord_op_type = 'transformation' AND op.coord_op_method_code IN (${[...HELMERT, LONGITUDE_ROTATION].join(",")}))
      OR op.coord_op_type = 'concatenated operation'
    )
  `);

  const ops: Record<number, OpRow | undefined> = {};

  for (const row of opRows) {
    ops[row.code] = row;
  }

  return ops;
}

/** The steps of each concatenated operation, in order */
async function readPaths() {
  const pathRows = await query<{ concat: number; step: number }>(`
    SELECT concat_operation_code AS concat, single_operation_code AS step
    FROM ${ARGS.schema}.epsg_coordoperationpath ORDER BY concat_operation_code, op_path_step
  `);

  const pathsOf: Record<number, number[]> = {};

  for (const row of pathRows) {
    (pathsOf[row.concat] ??= []).push(row.step);
  }

  return pathsOf;
}

/**
 * Datums that EPSG links to WGS 84 directly by an operation of any method that needs no grid file; generate() says how
 * this decides whether to look for a chain. Call it after readDatumsOfCrs().
 *
 * PROJ: without the grid files, as for the tests' PROJ points, proj_create_crs_to_crs_from_pj() leaves out the
 * operations that need one, from the start or in a second search:
 * https://github.com/OSGeo/PROJ/blob/9.9.0/src/crs_to_crs.cpp#L576
 * > : PROJ_GRID_AVAILABILITY_DISCARD_OPERATION_IF_MISSING_GRID);
 */
async function readDatumsLinkedWithoutGrid() {
  const linkedRows = await query<{ source: number; target: number }>(`
    SELECT source_crs_code AS source, target_crs_code AS target FROM ${ARGS.schema}.epsg_coordoperation
    WHERE deprecated = 0 AND coord_op_type IN ('transformation', 'concatenated operation')
      AND (source_crs_code IN (${[...WGS84].join(",")}) OR target_crs_code IN (${[...WGS84].join(",")}))
      AND coord_op_code NOT IN (
        SELECT v.coord_op_code FROM ${ARGS.schema}.epsg_coordoperationparamvalue v
        WHERE COALESCE(v.param_value_file_ref, '') <> ''
        UNION
        SELECT p.concat_operation_code FROM ${ARGS.schema}.epsg_coordoperationpath p
          JOIN ${ARGS.schema}.epsg_coordoperationparamvalue v ON v.coord_op_code = p.single_operation_code
        WHERE COALESCE(v.param_value_file_ref, '') <> ''
      )
  `);

  return new Set(linkedRows.map((r) => datumOfCrs[WGS84.has(r.source) ? r.target : r.source]));
}

/** Which operations supersede which (see isSuperseded()) */
function readSupersessions() {
  return query<Supersession>(`
    SELECT object_code AS code, superseded_by AS by FROM ${ARGS.schema}.epsg_supersession
    WHERE object_table_name = 'epsg_coordoperation'
  `);
}

/**
 * A single transformation as a step, or undefined if PROJ leaves it out (deprecated, or with no area) or a "+towgs84"
 * can't express it. A concatenated operation, whose method is null, gives undefined too: addConcatenated() reads those.
 *
 * PROJ: createFromCoordinateReferenceSystemCodes() reads only operations that aren't deprecated, and PJCoordOperation
 * takes an area as offshore when its name says so (readOperations() says which name):
 * https://github.com/OSGeo/PROJ/blob/9.9.0/src/iso19111/factory.cpp#L7403
 * > sql += "cov.deprecated = 0";
 *
 * https://github.com/OSGeo/PROJ/blob/9.9.0/src/coord_operation.cpp#L88
 * > isOffshore(areaName.find("- offshore") != std::string::npos),
 */
function toStep(row: OpRow): SourcedStep | undefined {
  if (
    row.deprecated !== 0 ||
    row.w === null ||
    row.s === null ||
    row.e === null ||
    row.n === null ||
    row.method === null
  ) {
    return;
  }

  const step = {
    acc: row.accuracy,
    name: row.name,
    steps: 1,
    geog2D: GEOG2D.has(row.method),
    box: { w: row.w, s: row.s, e: row.e, n: row.n },
    offshore: (row.area ?? "").includes("- offshore"),
    source: row.source,
    target: row.target,
  };

  if (row.method === LONGITUDE_ROTATION) {
    const lon = toRotation(row);
    return lon === undefined ? undefined : { ...step, lon };
  }

  const v = toParameters(row);
  return v ? { ...step, v } : undefined;
}

/**
 * Whether another operation between the same CRSs, not deprecated, supersedes this one.
 *
 * PROJ: createFromCoordinateReferenceSystemCodes() leaves such an operation out:
 * https://github.com/OSGeo/PROJ/blob/9.9.0/src/iso19111/factory.cpp#L7501-L7502
 * > // Skip transformations that are superseded by others that got
 * > // returned in the result set.
 *
 * Differs: PROJ also asks for both to be of the same kind, such as both Helmert transformations.
 */
function isSuperseded(code: number, ops: Record<number, OpRow | undefined>, supersessions: Supersession[]) {
  const op = ops[code];
  return supersessions.some((r) => {
    const by = ops[r.code === code ? r.by : -1];
    return by && by.deprecated === 0 && by.source === op?.source && by.target === op?.target;
  });
}

/** The single transformations the generator keeps, by code: not deprecated (see toStep()) or superseded */
function singleTransformations(ops: Record<number, OpRow | undefined>, supersessions: Supersession[]) {
  const steps: Record<number, SourcedStep | undefined> = {};

  for (const row of Object.values(ops)) {
    const step = row && toStep(row);

    if (step) {
      steps[row.code] = step;
    }
  }

  for (const code of Object.keys(steps).map(Number)) {
    if (isSuperseded(code, ops, supersessions)) {
      delete steps[code];
    }
  }

  return steps;
}

/**
 * Adds a step from one datum to another. Differs: PROJ looks up direct operations by CRS (see chooseShift()), and its
 * datum search for chains keys by datum, as here.
 */
function add(direct: Direct, from: number | undefined, to: number | undefined, step: Step) {
  if (from !== undefined && to !== undefined && from !== to) {
    (direct[`${from}>${to}`] ??= []).push(step);
  }
}

/**
 * Adds a step both ways where that's exact. Call it after readDatumsOfCrs().
 *
 * PROJ: createFromCoordinateReferenceSystemCodes() uses an operation from either end, and createPropertiesForInverse()
 * gives the reverse the name "Inverse of" and the operation's name, and the same area:
 * https://github.com/OSGeo/PROJ/blob/9.9.0/src/iso19111/operation/oputils.cpp#L318
 * > name = INVERSE_OF + forwardName;
 *
 * https://github.com/OSGeo/PROJ/blob/9.9.0/src/iso19111/operation/oputils.cpp#L237
 * > // The domain(s) are unchanged by the inverse operation
 *
 * Differs: only exact reverses (see reverse()), and none that would put a longitude rotation after a shift.
 */
function addBothWays(direct: Direct, step: SourcedStep) {
  const from = WGS84.has(step.source) ? WGS84_DATUM : datumOfCrs[step.source];
  const to = WGS84.has(step.target) ? WGS84_DATUM : datumOfCrs[step.target];
  add(direct, from, to, step);

  const back = step.v ? reverse(step.v) : undefined;

  // A rotation and a shift reversed would put the rotation last
  if ((!step.v || back) && (step.lon === undefined || !back?.some((x) => x !== 0))) {
    add(direct, to, from, {
      ...step,
      v: back,
      lon: step.lon === undefined ? undefined : -step.lon,
      name: "Inverse of " + step.name,
    });
  }
}

/**
 * EPSG's concatenated operations whose steps are all Helmert transformations or longitude rotations, each as one step.
 *
 * PROJ: createFromCoordinateReferenceSystemCodes() reads them as it reads single transformations, with their own
 * area, and getStepCount() counts their steps for the ranking:
 * https://github.com/OSGeo/PROJ/blob/9.9.0/src/iso19111/operation/coordinateoperationfactory.cpp#L1187
 * > stepCount = concat->operations().size();
 *
 * Differs: their steps are summed (see sum()), and each has to be a single transformation the generator keeps.
 */
function addConcatenated(
  direct: Direct,
  ops: Record<number, OpRow | undefined>,
  steps: Record<number, SourcedStep | undefined>,
  pathsOf: Record<number, number[]>,
  supersessions: Supersession[],
) {
  for (const [code, path] of Object.entries(pathsOf)) {
    const op = ops[Number(code)];

    if (
      !op ||
      op.deprecated !== 0 ||
      isSuperseded(Number(code), ops, supersessions) ||
      op.w === null ||
      op.s === null ||
      op.e === null ||
      op.n === null
    ) {
      continue;
    }

    let sofar: Pick<Step, "v" | "lon"> | undefined = { v: [0, 0, 0, 0, 0, 0, 0] };
    let geog2D = true;
    let at = op.source;

    // Each step has to start where the previous one ended. EPSG can use a step backwards (EPSG:4837 does), which would
    // need its rotations reversed too, so such an operation is left out instead.
    for (const stepCode of path) {
      const step = steps[stepCode];
      sofar = step && step.source === at ? chain(sofar, step) : undefined;

      if (!step || !sofar) {
        break;
      }

      at = step.target;
      geog2D &&= step.geog2D;
    }

    if (sofar && at === op.target) {
      addBothWays(direct, {
        ...sofar,
        acc: op.accuracy,
        name: op.name,
        steps: path.length,
        geog2D,
        box: { w: op.w, s: op.s, e: op.e, n: op.n },
        offshore: (op.area ?? "").includes("- offshore"),
        source: op.source,
        target: op.target,
      });
    }
  }
}

/**
 * A datum's ways to WGS 84 through one other datum: a step to that datum, then one from it to WGS 84, where their areas
 * overlap. generate() says when PROJ looks for these, and when the generator does.
 *
 * PROJ: createBetweenGeodeticCRSWithDatumBasedIntermediates(); the chain's accuracy is the steps' added up, unknown if
 * one is (getAccuracy()), its name theirs joined by " + " (computeConcatenatedName()), its area their overlap, and
 * getStepCount() counts its steps:
 * https://github.com/OSGeo/PROJ/blob/9.9.0/src/iso19111/factory.cpp#L8494
 * > // Find transformations that share a pivot datum, and do bbox filtering
 *
 * https://github.com/OSGeo/PROJ/blob/9.9.0/src/iso19111/operation/oputils.cpp#L635
 * > accuracy += subops_accuracy;
 *
 * https://github.com/OSGeo/PROJ/blob/9.9.0/src/iso19111/operation/oputils.cpp#L450
 * > name += " + ";
 *
 * Differs: PROJ joins two operations at the same datum where joining them at the same CRS finds none, or where all
 * direct ones say "Replaced by" (see generate()); the generator joins them only at the datum, which finds those and
 * more. Left out: the conversion steps PROJ adds, its skipping of pivots published before 1900, its dropping of a chain
 * that passes back through the source or target, and a few more cases in which PROJ runs this search.
 */
function chainsThroughAnotherDatum(datum: number, direct: Direct) {
  const found: Step[] = [];

  for (const key of Object.keys(direct)) {
    const [from, via] = key.split(">").map(Number);

    if (from !== datum || via === WGS84_DATUM) {
      continue;
    }

    for (const first of direct[key]!) {
      for (const second of direct[`${via}>${WGS84_DATUM}`] ?? []) {
        const box = intersect(first.box, second.box);
        const both = second.v ? chain(first, second) : undefined;

        if (!box || !both) {
          continue;
        }

        found.push({
          ...both,
          acc: first.acc !== null && second.acc !== null ? first.acc + second.acc : null,
          name: first.name + " + " + second.name,
          steps: first.steps + second.steps,
          geog2D: first.geog2D && second.geog2D,
          box,
          // PROJ names the overlap after the step whose area lies within the other's, or gives it no name where
          // neither does, so only that step can make the chain offshore (Extent::intersection()):
          // https://github.com/OSGeo/PROJ/blob/9.9.0/src/iso19111/metadata.cpp#L892-L893
          // > if (contains(other)) {
          // > return other.as_nullable();
          // Differs: where both areas are the same, PROJ keeps the second step's name: the step to WGS 84, as
          // here, except going from WGS 84 to a geographic CRS.
          offshore: within(first.box, second.box) ? second.offshore : within(second.box, first.box) && first.offshore,
        });
      }
    }
  }

  return found;
}

/** Steps 1 and 2 of the header, once for all datums. Not from PROJ: PROJ looks them up for each pair of CRSs. */
async function generate() {
  // The transformations' parameters and their units come from these
  await Promise.all([conversionsGenerator.generate(), unitsGenerator.generate()]);

  await readDatumsOfCrs();
  await readAreas();
  const ops = await readOperations();
  const pathsOf = await readPaths();
  const linked = await readDatumsLinkedWithoutGrid();
  const supersessions = await readSupersessions();

  const steps = singleTransformations(ops, supersessions);
  const direct: Direct = {};

  for (const step of Object.values(steps)) {
    if (step) {
      addBothWays(direct, step);
    }
  }

  addConcatenated(direct, ops, steps, pathsOf, supersessions);

  // Each datum's ways to WGS 84: directly, or, where it has no direct link that runs without a grid file, through one
  // other datum. PROJ: createOperationsFromDatabase() looks for a chain only when it finds no direct operation, or,
  // through another datum, when all those left after the area filter have "Replaced by" in their remarks (true too
  // when none is left):
  // https://github.com/OSGeo/PROJ/blob/9.9.0/src/iso19111/operation/coordinateoperationfactory.cpp#L4472-L4473
  // > (!resFindDirectNonEmptyBeforeFiltering ||
  // > (bUseOnlyReplacedOperations = useOnlyReplacedOperations(res)))) {
  // Differs: the generator decides once for each datum, so it doesn't chain where none of the direct operations
  // overlaps the CRS's area (as for the deprecated EPSG:26592), or where all those left say "Replaced by".
  const datums = new Set(Object.keys(direct).map((key) => Number(key.split(">")[0])));

  for (const datum of datums) {
    if (datum === WGS84_DATUM) {
      continue;
    }

    let found = direct[`${datum}>${WGS84_DATUM}`]?.filter((step) => step.v) ?? [];

    if (!found.length && !linked.has(datum)) {
      found = chainsThroughAnotherDatum(datum, direct);
    }

    found = found.filter((step) => step.v);

    if (found.length) {
      shiftsOfDatum[datum] = found.map((step) => ({
        t: toTowgs84(step.v!),
        acc: step.acc,
        name: step.name,
        lon: step.lon,
        steps: step.steps,
        geog2D: step.geog2D,
        box: step.box,
        offshore: step.offshore,
      }));
    }
  }
}

/** A datum's way to WGS 84 */
export interface Choice {
  /** "+towgs84" value; empty if PROJ shifts nothing there */
  towgs84: string;

  /**
   * Longitude rotation in degrees that PROJ applies first, if its transformation has one: the "+pm" to write where it
   * differs from the datum's prime meridian
   */
  pm?: number;
}

/** A candidate shift, with its overlap with the CRS's area and its own area, both as pseudo areas */
interface Candidate {
  shift: Shift;
  overlap: number;
  area: number;
}

/**
 * Ranks two candidates.
 *
 * PROJ: SortFunction::compare(), rule by rule in its order:
 * https://github.com/OSGeo/PROJ/blob/9.9.0/src/iso19111/operation/coordinateoperationfactory.cpp#L929-L930
 * > // CAUTION: the order of the comparisons is extremely important
 * > // to get the intended result.
 *
 * Left out: its rules for what doesn't occur here (operations PROJ can't export, ballpark and null ones, grids, the
 * ETRS89 hub) and its special cases for ballpark and NTF (Paris) names.
 */
function compare(a: Candidate, b: Candidate) {
  const accA = a.shift.acc;
  const accB = b.shift.acc;

  // Known accuracy first (#L982):
  // > // Operations with known accuracy go before those with unknown accuracy
  if ((accA === null) !== (accB === null)) {
    return accA === null ? 1 : -1;
  }

  // The larger overlap with the CRS's area (#L1003-L1004):
  // > // Operations with larger non-zero area of use go before those with
  // > // lower one
  // FilterResults::sort() takes that area as the overlap with the area of interest (#L1456-L1457):
  // > area = getPseudoArea(
  // > extentOp->intersection(NN_NO_CHECK(areaOfInterest)));
  if (a.overlap !== b.overlap) {
    return b.overlap - a.overlap;
  }

  // The better accuracy (#L1018):
  // > // Operations with better accuracy go before those with worse one
  if (accA !== null && accB !== null && accA !== accB) {
    return accA - accB;
  }

  // Fewer transformations (#L1059):
  // > // The less intermediate steps, the better
  if (a.shift.steps !== b.shift.steps) {
    return a.shift.steps - b.shift.steps;
  }

  // A zero shift first, as it takes fewer steps in PROJ's pipeline (#L1067-L1068):
  // > // Compare number of steps in PROJ pipeline, and prefer the ones
  // > // with less operations.
  // Differs: the generator only tells a zero shift from the rest.
  const zeroA = /^[0,]+$/.test(a.shift.t);
  const zeroB = /^[0,]+$/.test(b.shift.t);

  if (zeroA !== zeroB) {
    return zeroA ? -1 : 1;
  }

  // The shorter name (#L1123):
  // > // The shorter name, the better ?
  if (a.shift.name.length !== b.shift.name.length) {
    return a.shift.name.length - b.shift.name.length;
  }

  // Then the name that sorts last (#L1159):
  // > return a_name > b_name;
  return a.shift.name > b.shift.name ? -1 : a.shift.name < b.shift.name ? 1 : 0;
}

/**
 * The candidate PROJ takes at a point: down the sorted list, the first whose area contains the point, unless a later
 * one is more accurate, or as accurate with a smaller area; an offshore one never replaces another. An unknown accuracy
 * counts as -1.
 *
 * PROJ: pj_get_suggested_operation():
 * https://github.com/OSGeo/PROJ/blob/9.9.0/src/trans.cpp#L157-L158
 * > // If two operations have the same accuracy, use
 * > // the one that has the smallest area
 *
 * Left out: its rules for areas with no name and for NAD83 HARN, GDA94 and GDA2020, and
 * pj_create_prepared_operations()'s split of an area across the antimeridian into two.
 */
function suggestedOperation(candidates: Candidate[], lon: number, lat: number) {
  let best: Candidate | undefined;

  for (const c of candidates) {
    if (!contains(c.shift.box, lon, lat)) {
      continue;
    }

    const acc = c.shift.acc ?? -1;
    const bestAcc = best?.shift.acc ?? -1;

    if (!best || (((acc >= 0 && acc < bestAcc) || (acc === bestAcc && c.area < best.area)) && !c.shift.offshore)) {
      best = c;
    }
  }

  return best;
}

/**
 * Chooses a datum's shift to WGS 84 for an area, as PROJ would at the area's centre.
 *
 * @param datum EPSG datum code
 * @param box Area of use of the CRS (or of the datum)
 * @param from2D Whether the CRS is projected or geographic 2D (or it's a datum): then geocentric and geographic 3D
 * transformations count only when no geographic 2D one overlaps the area, as PROJ looks for them only then
 * @returns The shift, with no "+towgs84" value if PROJ shifts nothing there; or `undefined` if no shift is built for
 * this datum, or none of them overlaps the area
 */
export function chooseShift(datum: number, box: Box, from2D = true): Choice | undefined {
  // The candidates whose area overlaps the CRS's. PROJ: FilterResults::filterOut() keeps those whose area partly
  // intersects the area of interest, by default the smaller of the two CRSs' areas (WGS 84's is the world):
  // https://github.com/OSGeo/PROJ/blob/9.9.0/src/iso19111/operation/coordinateoperationfactory.cpp#L1371
  // > !extent->intersects(NN_NO_CHECK(areaOfInterest))) {
  const overlapping: Candidate[] = (shiftsOfDatum[datum] ?? [])
    .map((shift) => ({ shift, overlap: intersect(shift.box, box) }))
    .filter((c) => c.overlap)
    .map(({ shift, overlap }) => ({ shift, overlap: pseudoArea(overlap!), area: pseudoArea(shift.box) }));

  // From a 2D CRS, geocentric and 3D transformations only when no geographic 2D one overlaps. PROJ:
  // createOperationsFromDatabase() goes through the datum's other geodetic CRSs (createOperationsWithDatumPivot()) only
  // when it finds nothing between the geographic 2D CRSs:
  // https://github.com/OSGeo/PROJ/blob/9.9.0/src/iso19111/operation/coordinateoperationfactory.cpp#L4404
  // > if (res.empty() && !sameGeodeticDatum &&
  // Differs: PROJ does this for direct operations only; here chains are filtered the same way.
  const geog2D = overlapping.filter((c) => c.shift.geog2D);
  const candidates = from2D && geog2D.length ? geog2D : overlapping;

  if (!candidates.length) {
    return;
  }

  candidates.sort(compare);

  const [lon, lat] = centre(box);
  const best = suggestedOperation(candidates, lon, lat);

  // None contains the centre. PROJ: there it uses its "ballpark" transformation, which doesn't shift the datum and has
  // an area around the world (createBallparkGeographicOffset()). It isn't added where an exact operation contains the
  // whole area (hasPerfectAccuracyResult()), and removeSyntheticNullTransforms() drops it where one that needs no grid
  // does:
  // https://github.com/OSGeo/PROJ/blob/9.9.0/src/iso19111/operation/coordinateoperationfactory.cpp#L1593
  // > if (hasOpThatContainsAreaOfInterestAndNoGrid && res.size() > 1) {
  // So it's there wherever no other operation contains the point.
  return best ? { towgs84: best.shift.t, pm: best.shift.lon } : { towgs84: "" };
}

/**
 * The "+pm" value to write: the datum's prime meridian, or the longitude rotation of PROJ's transformation where that
 * differs from it: EPSG:3913, "MGI (Ferro) to MGI 1901 (1)", rotates by 17°39'46.02" W where Ferro is at 17°40' W.
 * Not from PROJ: PROJ runs the rotation as a step, which "+pm" matches.
 *
 * @param pm The datum's "+pm" value in degrees, if any
 * @param shift The chosen shift
 */
export function primeMeridian(pm: string | undefined, shift: Choice | undefined) {
  const lon = shift?.pm;

  // The same angle given in another unit can differ in its last digits: only a real difference counts
  return lon === undefined || Math.abs(lon - Number(pm ?? 0)) < 1e-9 ? pm : String(lon);
}

export const shiftsGenerator: Generator<never> = {
  state: {},
  writable: false,
  generate: once(generate),
  write: async () => {},
  backup: () => {},
};
