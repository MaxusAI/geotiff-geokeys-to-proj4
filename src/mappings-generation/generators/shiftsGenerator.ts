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
// is taken. Left out: the transformations PROJ adds of its own, such as "ETRS89 to ETRF89" between a datum ensemble
// and one of its members; only EPSG's are read, so a string can lack a zero shift PROJ applies, as for about 40
// current geographic 2D and projected CRSs such as ETRF89 (EPSG:9059), ETRS89-DEU (EPSG:10284), WGS 84 (G1762)
// (EPSG:9057) and ITRF2008 (EPSG:8999) (checked with PROJ 9.9.0 on its EPSG v13.108 data).
//
// Reading this next to PROJ 9.9.0: each piece has a short comment right above it. "PROJ:" names the PROJ function it
// follows and the lines, linked at the end of the comment; a bare "#L..." points into the PROJ file named last before
// it. "Differs:" says where the generator does something else, "Left out:" names PROJ rules it skips, and "Not from
// PROJ:" marks a piece of its own, with the reason. Notes "as of EPSG v13.111" were checked against that data, mostly
// by regenerating the mappings with PROJ's way instead.
//
// The pieces follow what PROJ does when a GeoTIFF reader asks it for WGS 84 coordinates (proj_create_crs_to_crs(), as
// in "cs2cs EPSG:<code> EPSG:4326"), except the point test in contains(). The tests' PROJ points were made the other
// way, with "cs2cs EPSG:4326 EPSG:<code>", which for a projected CRS PROJ answers by inverting this direction, in
// createOperations() (coordinateoperationfactory.cpp#L3703-L3707).
// https://github.com/OSGeo/PROJ/blob/9.9.0/src/iso19111/operation/coordinateoperationfactory.cpp#L3703-L3707
//
// 1. Read EPSG's transformations that a "+towgs84" or "+pm" can express, to WGS 84 and between datums, leaving out the
//    deprecated and superseded ones: readOperations(), singleTransformations(), addBothWays(), addConcatenated().
// 2. Where EPSG has no direct operation between the datum and WGS 84 that runs without a grid file
//    (readDatumsLinkedWithoutGrid()), chain two through another datum: chainsThroughAnotherDatum().
// 3. Keep those whose area overlaps the CRS's area, and from a projected or geographic 2D CRS only the geographic 2D
//    ones if any of them overlaps: chooseShift().
// 4. Rank them: compare(), which follows PROJ's SortFunction::compare.
// 5. At a point, take the first whose area contains it, unless a later one is more accurate, or as accurate with a
//    smaller area; an offshore one never replaces another: suggestedOperation(), which follows PROJ's
//    pj_get_suggested_operation(). Where none contains it, shift nothing: chooseShift().
//
// Steps 1 and 2 run once, in generate(). Steps 3 to 5 run for each CRS and datum, in chooseShift(), which
// crsGenerator.ts and datumsGenerator.ts call.
//
// Values are written as EPSG gives them, changed only as the EPSG Dataset Terms of Use permit (Table 1): units are
// converted to metres, arc-seconds and parts per million, Coordinate Frame rotations have their signs reversed to
// Position Vector ones, the steps of a chain are summed, and a transformation is reversed only where its reverse is
// exact: translations alone, by changing their signs, or a longitude rotation.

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
 * Methods between geographic 2D CRS: translations, Position Vector, Coordinate Frame, longitude rotation. The 2D rule
 * keys on them: a concatenated operation or a chain counts as 2D when all its steps do. (As of EPSG v13.111, in its
 * non-deprecated operations, the only ones used here, a method and its CRS's kind agree, and no concatenated operation
 * mixes them with the geocentric or 3D methods read here.)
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
 * helper for the generator's arithmetic and the numbers it writes.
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
 * PROJ: Transformation::getTOWGS84Parameters(), its Helmert part (transformation.cpp#L194-L316). It reverses the signs
 * of a Coordinate Frame transformation's rotations (#L206-L220, #L251), and gives translations in metres, rotations in
 * arc-seconds and the scale difference in parts per million (#L259-L305). Differs: a parameter missing here counts as
 * 0, where PROJ gives up (#L306-L315); as of EPSG v13.111, no Helmert transformation read here lacks one, so this
 * changes no string.
 * https://github.com/OSGeo/PROJ/blob/9.9.0/src/iso19111/operation/transformation.cpp#L194-L316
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

/**
 * A longitude rotation in degrees, or undefined if its value or unit is unknown.
 *
 * Differs: PROJ runs the rotation as a step of its own; see primeMeridian().
 */
function toRotation(row: OpRow) {
  const offset = operationParameters[row.code]?.find((p) => p.f1 === LONGITUDE_OFFSET);
  return offset && offset.f2 !== null && offset.f3 !== null ? toDeg(offset.f2, offset.f3) : undefined;
}

/**
 * The parameters from the other end, or undefined if they can't be reversed exactly.
 *
 * PROJ: AuthorityFactory::createFromCoordinateReferenceSystemCodes() runs an operation backwards when it needs to
 * (factory.cpp#L7517-L7524). Differs: only translations alone are reversed here, by changing their signs, which is
 * exact. The exact reverse of a 7-parameter transformation isn't the same 7 parameters with their signs changed, and
 * the header's rule allows a value to be changed only in the ways it lists. As of EPSG v13.111, this leaves 42 current
 * CRSs and 6 datum mappings with no shift where PROJ runs a 7-parameter transformation backwards, such as
 * EPSG:6988–6991, whose only link to WGS 84 is "WGS 84 to IG05/12 Intermediate CRS" (counted by regenerating with
 * every transformation reversed by changing its signs).
 * https://github.com/OSGeo/PROJ/blob/9.9.0/src/iso19111/factory.cpp#L7517-L7524
 */
function reverse(v: number[]) {
  return v.slice(3).some((x) => x !== 0) ? undefined : v.map((x) => clean(-x));
}

/**
 * Two steps' parameters summed.
 *
 * Not from PROJ: PROJ runs the steps of a concatenated operation or a chain one after the other, and a Proj4 string
 * holds a single "+towgs84", so the steps' parameters are summed, one of the changes the header lists. The sum is exact
 * when every step after the first is translations alone; otherwise it leaves out the products of a later step's
 * rotations and scale difference with the earlier steps' values. As of EPSG v13.111, for the shifts chosen with such a
 * sum, a bound worked out from their values keeps that under 5 mm.
 */
function sum(a: number[], b: number[]) {
  return a.map((x, i) => clean(x + b[i]));
}

/**
 * One step after the other, or undefined if a longitude rotation would come after a shift: "+pm" is applied before
 * "+towgs84", so a rotation can only come first. (As of EPSG v13.111, no EPSG concatenated operation has one later,
 * and no chain through another datum is dropped this way.)
 *
 * Not from PROJ: see sum().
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
 * PROJ's "pseudo area": the box's area on a unit sphere.
 *
 * PROJ: add_coord_op_to_list() works it out for each operation (crs_to_crs.cpp#L119-L127), and
 * pj_get_suggested_operation() compares it. FilterResults::sort() uses getPseudoArea(), the same in degrees
 * (coordinateoperationfactory.cpp#L140-L160), which orders boxes the same way.
 * https://github.com/OSGeo/PROJ/blob/9.9.0/src/crs_to_crs.cpp#L119-L127
 * https://github.com/OSGeo/PROJ/blob/9.9.0/src/iso19111/operation/coordinateoperationfactory.cpp#L140-L160
 */
function pseudoArea(box: Box) {
  const [w, e] = span(box);
  const rad = Math.PI / 180;
  return (e - w) * rad * (Math.sin(box.n * rad) - Math.sin(box.s * rad));
}

/**
 * The overlap of two boxes.
 *
 * PROJ: GeographicBoundingBox::Private::intersection() (metadata.cpp#L423-L493), worked out here with shifts of 360°
 * instead of its cases. Where one box crosses the antimeridian and the other doesn't, PROJ keeps the larger part
 * (#L471-L483), and so does this.
 * Differs: apart from rounding in the last digits, boxes that only touch along a parallel don't overlap here (PROJ
 * gives them an overlap of zero area), and against a box around the world, a box across the antimeridian keeps only its
 * larger part here (PROJ keeps it whole). As of EPSG v13.111, using PROJ's exact intersection changes no string.
 * https://github.com/OSGeo/PROJ/blob/9.9.0/src/iso19111/metadata.cpp#L423-L493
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
 * Whether the inner box lies within the outer one; a box around the world contains any other within its latitudes
 * that has a width.
 *
 * PROJ: GeographicBoundingBox::contains() (metadata.cpp#L284-L331), worked out here with shifts of 360° like
 * intersect(). As of EPSG v13.111, it gives PROJ's answer for every pair of boxes it's given.
 * https://github.com/OSGeo/PROJ/blob/9.9.0/src/iso19111/metadata.cpp#L284-L331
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
 * Whether a box contains a point.
 *
 * PROJ: pj_get_suggested_operation() (trans.cpp#L92-L96), in the coordinates of the CRS it starts from, against the
 * box that add_coord_op_to_list() reprojects into them (crs_to_crs.cpp#L134-L136). Here the point is tested in
 * longitude and latitude, as PROJ does going from WGS 84 to a CRS, which needs no reprojected boxes and is the
 * direction the tests' PROJ points were made in.
 * Differs: reading a projected CRS into WGS 84, PROJ's reprojected box takes in a little more near its edges. As of
 * EPSG v13.111, that makes PROJ take another shift at the centre for four current CRSs (EPSG:3069, 5643, 9311 and
 * 32053); one string can follow only one direction.
 * https://github.com/OSGeo/PROJ/blob/9.9.0/src/trans.cpp#L92-L96
 * https://github.com/OSGeo/PROJ/blob/9.9.0/src/crs_to_crs.cpp#L134-L136
 */
function contains(box: Box, lon: number, lat: number) {
  if (lat < box.s || lat > box.n) {
    return false;
  }

  return box.e >= box.w ? lon >= box.w && lon <= box.e : lon >= box.w || lon <= box.e;
}

/**
 * The centre of a box.
 *
 * Not from PROJ: PROJ chooses a transformation at each point, and a Proj4 string carries one shift, so the generator
 * takes the one PROJ chooses at the centre of the CRS's area.
 */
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

// Reading EPSG's tables. The queries are the generator's own: PROJ reads its database, proj.db, which build_db.py fills
// from the same tables.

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
 * The area of use of each CRS and datum. Not from PROJ: a datum's area, which serves the datum mapping
 * (GeogGeodeticDatumGeoKey); PROJ transforms only between CRSs.
 */
async function readAreas() {
  const boxRows = await query<{ t: string; code: number } & Box>(`
    SELECT u.object_table_name AS t, u.object_code AS code, e.bbox_west_bound_lon AS w, e.bbox_south_bound_lat AS s,
      e.bbox_east_bound_lon AS e, e.bbox_north_bound_lat AS n
    FROM ${ARGS.schema}.epsg_usage u JOIN ${ARGS.schema}.epsg_extent e ON e.extent_code = u.extent_code
    WHERE u.object_table_name IN ('epsg_coordinatereferencesystem', 'epsg_datum') AND e.bbox_west_bound_lon IS NOT NULL
  `);

  // The largest box, in square degrees, where a CRS or a datum has several. Differs: PROJ's getExtent() takes a CRS's
  // first area of use (oputils.cpp#L490-L494), in the order createPropertiesSearchUsages() gives them: those whose
  // scope says "large scale" first, then as proj.db holds them (factory.cpp#L4231-L4269; proj.db leaves the usage
  // codes empty: commit.sql#L59-L60). The largest covers the most of where the CRS is used. As of EPSG v13.111, both
  // give the same strings.
  // https://github.com/OSGeo/PROJ/blob/9.9.0/src/iso19111/operation/oputils.cpp#L490-L494
  // https://github.com/OSGeo/PROJ/blob/9.9.0/src/iso19111/factory.cpp#L4231-L4269
  // https://github.com/OSGeo/PROJ/blob/9.9.0/data/sql/commit.sql#L59-L60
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
 * PROJ: getExtent() takes an operation's first area of use (oputils.cpp#L472-L476), in the order readAreas() describes,
 * and names an area by its description, not its shorter name (createPropertiesSearchUsages(), factory.cpp#L4231-L4233,
 * filled by build_db.py#L138). Differs: the first here is the one with the lowest usage code; as of EPSG v13.111, only
 * one operation read here has two areas, and its first is the same either way.
 * Left out: PROJ reads an accuracy of 999 as unknown (factory.cpp#L6603, and in three more places), which would count
 * in the ranking, the choice at a point and a chain's accuracy; as of EPSG v13.111, doing that here changes no string.
 * https://github.com/OSGeo/PROJ/blob/9.9.0/src/iso19111/operation/oputils.cpp#L472-L476
 * https://github.com/OSGeo/PROJ/blob/9.9.0/src/iso19111/factory.cpp#L4231-L4233
 * https://github.com/OSGeo/PROJ/blob/9.9.0/scripts/build_db.py#L138
 * https://github.com/OSGeo/PROJ/blob/9.9.0/src/iso19111/factory.cpp#L6603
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
 * operations that need one: from the start when told not to warn about missing grids, as PROJ's own proj.ini does
 * (data/proj.ini#L38, read at filemanager.cpp#L2101-L2106; crs_to_crs.cpp#L570-L576), and otherwise in a second search
 * when none of the operations it found, apart from the ballpark one, can run (#L612-L615, #L668-L718,
 * factory.cpp#L7525-L7528). An operation needs a grid when one of its parameters is a file
 * (SingleOperation::gridsNeeded(), singleoperation.cpp#L1755-L1781), and a concatenated operation when one of its steps
 * does.
 * https://github.com/OSGeo/PROJ/blob/9.9.0/data/proj.ini#L38
 * https://github.com/OSGeo/PROJ/blob/9.9.0/src/filemanager.cpp#L2101-L2106
 * https://github.com/OSGeo/PROJ/blob/9.9.0/src/crs_to_crs.cpp#L570-L576
 * https://github.com/OSGeo/PROJ/blob/9.9.0/src/crs_to_crs.cpp#L612-L615
 * https://github.com/OSGeo/PROJ/blob/9.9.0/src/crs_to_crs.cpp#L668-L718
 * https://github.com/OSGeo/PROJ/blob/9.9.0/src/iso19111/factory.cpp#L7525-L7528
 * https://github.com/OSGeo/PROJ/blob/9.9.0/src/iso19111/operation/singleoperation.cpp#L1755-L1781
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
 * A single transformation as a step, or undefined if PROJ leaves it out or a "+towgs84" can't express it. A
 * concatenated operation, whose method is null, gives undefined too: addConcatenated() reads those.
 *
 * PROJ: createFromCoordinateReferenceSystemCodes() reads only operations that aren't deprecated (factory.cpp#L7403),
 * and FilterResults::filterOut() passes over one with no area when it has an area of interest
 * (coordinateoperationfactory.cpp#L1336-L1343). An area is offshore when its name has "- offshore" in it
 * (PJCoordOperation, coord_operation.cpp#L88); readOperations() says which name.
 * https://github.com/OSGeo/PROJ/blob/9.9.0/src/iso19111/factory.cpp#L7403
 * https://github.com/OSGeo/PROJ/blob/9.9.0/src/iso19111/operation/coordinateoperationfactory.cpp#L1336-L1343
 * https://github.com/OSGeo/PROJ/blob/9.9.0/src/coord_operation.cpp#L88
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
 * PROJ: createFromCoordinateReferenceSystemCodes() leaves such an operation out (factory.cpp#L7312-L7317,
 * #L7489-L7505). Differs: PROJ also asks for both to be of the same kind, such as both Helmert transformations or both
 * concatenated operations (#L7316). As of EPSG v13.111, that changes no string.
 * https://github.com/OSGeo/PROJ/blob/9.9.0/src/iso19111/factory.cpp#L7312-L7317
 * https://github.com/OSGeo/PROJ/blob/9.9.0/src/iso19111/factory.cpp#L7489-L7505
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
 * Adds a step from one datum to another. Differs: for a direct operation, PROJ looks up the operations of the CRS it's
 * given, and reaches a datum's other CRSs only through createOperationsWithDatumPivot() when it finds nothing between
 * the geographic 2D CRSs (see chooseShift()); its datum search for chains keys by datum as here (see
 * chainsThroughAnotherDatum()). As of EPSG v13.111, no datum has two geographic 2D CRSs that both link to WGS 84
 * directly, so this changes no string.
 */
function add(direct: Direct, from: number | undefined, to: number | undefined, step: Step) {
  if (from !== undefined && to !== undefined && from !== to) {
    (direct[`${from}>${to}`] ??= []).push(step);
  }
}

/**
 * Adds a step both ways where that's exact. Call it after readDatumsOfCrs().
 *
 * PROJ: createFromCoordinateReferenceSystemCodes() uses an operation from either end, running it backwards from its
 * target (factory.cpp#L7517-L7524), named "Inverse of" and the operation's name (createPropertiesForInverse(),
 * oputils.cpp#L317-L318), with the same area (#L237-L238). Differs: only an exact reverse is added here (see
 * reverse()), and none that would put a longitude rotation after a shift. As of EPSG v13.111, the second leaves out 14
 * reverses: 12 would start at WGS 84, which no chain does, and two at ED50 and WGS 72, which link to WGS 84 directly,
 * so it changes no string.
 * https://github.com/OSGeo/PROJ/blob/9.9.0/src/iso19111/factory.cpp#L7517-L7524
 * https://github.com/OSGeo/PROJ/blob/9.9.0/src/iso19111/operation/oputils.cpp#L317-L318
 * https://github.com/OSGeo/PROJ/blob/9.9.0/src/iso19111/operation/oputils.cpp#L237-L238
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
 * PROJ: createFromCoordinateReferenceSystemCodes() reads them as it reads single transformations, with the same rules
 * for deprecated and superseded ones; getExtent() takes their own area (oputils.cpp#L472-L476), and getStepCount()
 * counts their steps for the ranking (coordinateoperationfactory.cpp#L1183-L1190). Differs: the steps' parameters are
 * summed into one (see sum()), and each step has to be a single transformation kept here (not deprecated or superseded,
 * with an area, and with parameters and units it can read), where PROJ uses the steps EPSG lists. Of these operations,
 * as of EPSG v13.111, only EPSG:4837 uses a step not kept here (EPSG:1672, superseded), and it's left out anyway (see
 * below). It goes between Amersfoort and ED50, which both link to WGS 84 directly, so it changes no string.
 * https://github.com/OSGeo/PROJ/blob/9.9.0/src/iso19111/operation/oputils.cpp#L472-L476
 * https://github.com/OSGeo/PROJ/blob/9.9.0/src/iso19111/operation/coordinateoperationfactory.cpp#L1183-L1190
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
 * PROJ: createFromCRSCodesWithIntermediates() joins two operations that meet at the same CRS, if neither is deprecated
 * and their areas intersect (factory.cpp#L7744-L7751, #L7812-L7818, and three more cases with a step used backwards),
 * and createBetweenGeodeticCRSWithDatumBasedIntermediates() joins two that meet at the same datum (#L8494-L8525), which
 * PROJ tries in the cases generate() gives and a few more (coordinateoperationfactory.cpp#L4465-L4518). The chain gets
 * the steps' accuracies added up, unknown if one is (getAccuracy(), oputils.cpp#L586-L638), their names joined by " + "
 * (computeConcatenatedName(), #L445-L460) and the overlap of their areas (getExtent(), #L529-L555), and getStepCount()
 * counts its steps.
 * Left out: from the datum search, the conversion steps it adds where a step doesn't start or end at the CRS next to
 * it, which count as steps and show in the name (factory.cpp#L8739-L8767); its skipping of a pivot datum published
 * before 1900 (#L8708-L8737); and its dropping of a chain whose step passes back through the source or target CRS
 * (#L7547-L7572). As of EPSG v13.111, emulating the first changes no string, no pivot datum here is dated before 1900,
 * and no chain here has such a step.
 * Differs: the generator does only the second search, which also finds the first one's chains; as of EPSG v13.111, no
 * datum has both chains that meet at a CRS and chains that meet only at the datum, so this changes no string. PROJ's
 * few more cases for the datum search otherwise need a datum linked to WGS 84 only through geocentric or 3D CRSs; as
 * of EPSG v13.111, the two such datums, Oman National Geodetic Datum 2017 and Georgia Geodetic Datum, each have one
 * static transformation whose area covers all their CRSs, so these cases don't arise.
 * https://github.com/OSGeo/PROJ/blob/9.9.0/src/iso19111/factory.cpp#L7744-L7751
 * https://github.com/OSGeo/PROJ/blob/9.9.0/src/iso19111/factory.cpp#L7812-L7818
 * https://github.com/OSGeo/PROJ/blob/9.9.0/src/iso19111/operation/coordinateoperationfactory.cpp#L4465-L4518
 * https://github.com/OSGeo/PROJ/blob/9.9.0/src/iso19111/factory.cpp#L8494-L8525
 * https://github.com/OSGeo/PROJ/blob/9.9.0/src/iso19111/factory.cpp#L8739-L8767
 * https://github.com/OSGeo/PROJ/blob/9.9.0/src/iso19111/factory.cpp#L8708-L8737
 * https://github.com/OSGeo/PROJ/blob/9.9.0/src/iso19111/factory.cpp#L7547-L7572
 * https://github.com/OSGeo/PROJ/blob/9.9.0/src/iso19111/operation/oputils.cpp#L586-L638
 * https://github.com/OSGeo/PROJ/blob/9.9.0/src/iso19111/operation/oputils.cpp#L445-L460
 * https://github.com/OSGeo/PROJ/blob/9.9.0/src/iso19111/operation/oputils.cpp#L529-L555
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
          // neither does (Extent::intersection()), so only that step can make the chain offshore. Where both areas are
          // the same, PROJ keeps the second step's name: the step to WGS 84 when reading a CRS into WGS 84 or going
          // from WGS 84 to a projected CRS (built the other way and inverted, which keeps the area), and the datum's
          // own step from WGS 84 to a geographic CRS. The generator takes the step to WGS 84. As of EPSG v13.111, no
          // two such steps differ in being offshore.
          // https://github.com/OSGeo/PROJ/blob/9.9.0/src/iso19111/metadata.cpp#L889-L910
          // https://github.com/OSGeo/PROJ/blob/9.9.0/src/iso19111/operation/coordinateoperationfactory.cpp#L3703-L3707
          offshore: within(first.box, second.box) ? second.offshore : within(second.box, first.box) && first.offshore,
        });
      }
    }
  }

  return found;
}

/**
 * Steps 1 and 2 of the header: each datum's candidate shifts, into shiftsOfDatum. Not from PROJ: PROJ looks them up
 * for each pair of CRSs it's asked about; the pieces called here say what each follows.
 */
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
  // other datum. PROJ: createOperationsFromDatabase() looks for a chain only when it finds no direct operation (through
  // another CRS: coordinateoperationfactory.cpp#L4447-L4463; through another datum: #L4465-L4473), or, through another
  // datum, when every direct operation left after the area filter has "Replaced by" in its remarks, which is also true
  // when none is left (#L4032-L4039, #L4472-L4473). Differs: the generator decides once for each datum, so it doesn't
  // chain where none of the direct operations, of any method, overlaps the CRS's area, or where all those left say
  // "Replaced by". As of EPSG v13.111, the first changes one string, the deprecated EPSG:26592, where PROJ chains
  // through Monte Mario; the second shows up for CH1903 (EPSG:4149, 21781 and 21782), where PROJ still takes EPSG:1766,
  // so no string changes there.
  // https://github.com/OSGeo/PROJ/blob/9.9.0/src/iso19111/operation/coordinateoperationfactory.cpp#L4447-L4463
  // https://github.com/OSGeo/PROJ/blob/9.9.0/src/iso19111/operation/coordinateoperationfactory.cpp#L4465-L4473
  // https://github.com/OSGeo/PROJ/blob/9.9.0/src/iso19111/operation/coordinateoperationfactory.cpp#L4032-L4039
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
 * PROJ: SortFunction::compare() (coordinateoperationfactory.cpp#L922-L1160); each rule below names the lines of that
 * file it follows. Left out: its rules for operations PROJ can't export, approximate (ballpark) operations, ballpark
 * vertical ones, null operations and grids (#L932-L980, #L992-L1001, #L1026-L1041), none of which applies to the
 * candidates here; its ETRS89 hub rule (#L1043-L1057), which needs an ETRS89 CRS at both ends; and its special cases
 * for ballpark names and for two pairs of NTF (Paris) names (#L1082-L1121, #L1135-L1157). As of EPSG v13.111, no
 * candidate here is a ballpark one or has those NTF names in it: NTF (Paris) has EPSG's direct
 * "NTF (Paris) to WGS 84 (1)", so no chain is built for it.
 * https://github.com/OSGeo/PROJ/blob/9.9.0/src/iso19111/operation/coordinateoperationfactory.cpp#L922-L1160
 */
function compare(a: Candidate, b: Candidate) {
  const accA = a.shift.acc;
  const accB = b.shift.acc;

  // Known accuracy first (#L982-L990)
  if ((accA === null) !== (accB === null)) {
    return accA === null ? 1 : -1;
  }

  // The larger overlap with the CRS's area (#L1003-L1016)
  if (a.overlap !== b.overlap) {
    return b.overlap - a.overlap;
  }

  // The better accuracy (#L1018-L1024)
  if (accA !== null && accB !== null && accA !== accB) {
    return accA - accB;
  }

  // Fewer transformations: "the less intermediate steps, the better" (#L1059-L1065)
  if (a.shift.steps !== b.shift.steps) {
    return a.shift.steps - b.shift.steps;
  }

  // A shift of zero takes fewer steps in PROJ's pipeline, which PROJ prefers next (#L1067-L1077). Differs: the
  // generator only tells a zero shift from the rest, where PROJ counts the steps of its pipeline; as of EPSG v13.111,
  // counting each candidate's transformations that shift or rotate instead changes no string.
  const zeroA = /^[0,]+$/.test(a.shift.t);
  const zeroB = /^[0,]+$/.test(b.shift.t);

  if (zeroA !== zeroB) {
    return zeroA ? -1 : 1;
  }

  // The shorter name, then the name that sorts last (#L1123-L1129, #L1159)
  if (a.shift.name.length !== b.shift.name.length) {
    return a.shift.name.length - b.shift.name.length;
  }

  return a.shift.name > b.shift.name ? -1 : a.shift.name < b.shift.name ? 1 : 0;
}

/**
 * The candidate PROJ takes at a point: down the sorted list, the first whose area contains the point, unless a later
 * one is more accurate, or as accurate with a smaller area; an offshore one never replaces another. An unknown accuracy
 * counts as -1, as in PROJ.
 *
 * PROJ: pj_get_suggested_operation() (trans.cpp#L47-L175), the test at #L149-L171. Left out: its preference for an area
 * with a name over one without (#L161-L162), its special cases for NAD83 HARN, GDA94 and GDA2020 (#L163,
 * coord_operation.cpp#L58-L75), and pj_create_prepared_operations()'s split of an area across the antimeridian into
 * two, each with its own pseudo area (crs_to_crs.cpp#L432-L449), where this compares the whole area's. As of EPSG
 * v13.111, adding any of them changes no string.
 * https://github.com/OSGeo/PROJ/blob/9.9.0/src/trans.cpp#L47-L175
 * https://github.com/OSGeo/PROJ/blob/9.9.0/src/coord_operation.cpp#L58-L75
 * https://github.com/OSGeo/PROJ/blob/9.9.0/src/crs_to_crs.cpp#L432-L449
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
  // intersects the area of interest (coordinateoperationfactory.cpp#L1368-L1373), as proj_create_crs_to_crs_from_pj()
  // asks (crs_to_crs.cpp#L568-L569). computeAreaOfInterest() makes that by default the smaller of the two CRSs' areas
  // (coordinateoperationfactory.cpp#L171-L172, #L1263-L1291): the CRS's own, as WGS 84's is the world.
  // FilterResults::sort() compares the overlap (#L1444-L1473).
  // https://github.com/OSGeo/PROJ/blob/9.9.0/src/iso19111/operation/coordinateoperationfactory.cpp#L1368-L1373
  // https://github.com/OSGeo/PROJ/blob/9.9.0/src/crs_to_crs.cpp#L568-L569
  // https://github.com/OSGeo/PROJ/blob/9.9.0/src/iso19111/operation/coordinateoperationfactory.cpp#L171-L172
  // https://github.com/OSGeo/PROJ/blob/9.9.0/src/iso19111/operation/coordinateoperationfactory.cpp#L1263-L1291
  // https://github.com/OSGeo/PROJ/blob/9.9.0/src/iso19111/operation/coordinateoperationfactory.cpp#L1444-L1473
  const overlapping: Candidate[] = (shiftsOfDatum[datum] ?? [])
    .map((shift) => ({ shift, overlap: intersect(shift.box, box) }))
    .filter((c) => c.overlap)
    .map(({ shift, overlap }) => ({ shift, overlap: pseudoArea(overlap!), area: pseudoArea(shift.box) }));

  // From a 2D CRS, geocentric and 3D transformations only when no geographic 2D one overlaps. PROJ:
  // createOperationsFromDatabase() goes through the datum's other geodetic CRSs (createOperationsWithDatumPivot())
  // only when it finds nothing between the geographic 2D CRSs (coordinateoperationfactory.cpp#L4404-L4419). Differs:
  // PROJ does this for direct operations, before it looks for a chain; here chains are filtered the same way. As of
  // EPSG v13.111, no datum's chains mix geographic 2D ones with geocentric or 3D ones, so this changes no string.
  // https://github.com/OSGeo/PROJ/blob/9.9.0/src/iso19111/operation/coordinateoperationfactory.cpp#L4404-L4419
  const geog2D = overlapping.filter((c) => c.shift.geog2D);
  const candidates = from2D && geog2D.length ? geog2D : overlapping;

  if (!candidates.length) {
    return;
  }

  candidates.sort(compare);

  const [lon, lat] = centre(box);
  const best = suggestedOperation(candidates, lon, lat);

  // None contains the centre: there PROJ uses its "ballpark" transformation, which doesn't shift the datum. PROJ:
  // createOperations() adds it with an area around the world (coordinateoperationfactory.cpp#L3669-L3674, through
  // createOperationsGeodToGeod(), createOperationsGeogToGeog() and createBallparkGeographicOffset(), #L2298-L2349),
  // unless an exact operation contains the whole area of interest (hasPerfectAccuracyResult(), #L3562-L3574,
  // #L3652-L3656), and removeSyntheticNullTransforms() drops it when an operation that needs no grid contains the
  // whole area of interest (#L1585-L1604). So it's there wherever no other operation contains the point.
  // https://github.com/OSGeo/PROJ/blob/9.9.0/src/iso19111/operation/coordinateoperationfactory.cpp#L3669-L3674
  // https://github.com/OSGeo/PROJ/blob/9.9.0/src/iso19111/operation/coordinateoperationfactory.cpp#L2298-L2349
  // https://github.com/OSGeo/PROJ/blob/9.9.0/src/iso19111/operation/coordinateoperationfactory.cpp#L3562-L3574
  // https://github.com/OSGeo/PROJ/blob/9.9.0/src/iso19111/operation/coordinateoperationfactory.cpp#L3652-L3656
  // https://github.com/OSGeo/PROJ/blob/9.9.0/src/iso19111/operation/coordinateoperationfactory.cpp#L1585-L1604
  return best ? { towgs84: best.shift.t, pm: best.shift.lon } : { towgs84: "" };
}

/**
 * The "+pm" value to write: the datum's prime meridian, or the longitude rotation of PROJ's transformation where that
 * differs from it. (EPSG:3913, "MGI (Ferro) to MGI 1901 (1)", rotates by 17°39'46.02" W where Ferro is at 17°40' W.)
 * Not from PROJ: PROJ runs the rotation as a step, and a Proj4 string can hold it only as "+pm", which places points
 * the same.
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
