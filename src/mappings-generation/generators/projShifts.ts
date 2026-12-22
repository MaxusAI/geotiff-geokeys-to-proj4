// The datum shifts PROJ itself uses, instead of choosing them here. A Python script on pyproj (tools/ask-proj) asks
// PROJ, for each CRS, what `cs2cs EPSG:<code> EPSG:4326` uses at the centre of its largest area of use (EPSG:4979 or
// 4978 for a 3D or geocentric CRS), and writes one JSON line per CRS and per datum: PROJ's next choice where a
// "+towgs84" can't express its first. This file only turns those answers into "+towgs84" values. README-DEV says how
// to run it.
//
// Values are written as PROJ reads them from EPSG, with changes the EPSG Dataset Terms of Use list as permitted: units
// converted, Coordinate Frame rotations written as Position Vector ones (PROJ's getTOWGS84Parameters() does both) and a
// chain's steps summed. They don't list reversing a transformation, so a reversed one's values aren't EPSG's data.
// ask-proj reverses only where that's exact, and leaves the others out.

import { readFileSync } from "node:fs";
import { ARGS } from "@/cli/args";

/** A datum's way to WGS 84 */
export interface Choice {
  /** "+towgs84" value; empty if PROJ shifts nothing there */
  towgs84: string;

  /** Longitude rotation in degrees that PROJ applies first, if its transformation has one */
  pm?: number;
}

/** One answer of ask-proj */
interface Answer {
  key: string;
  status: "ok" | "ballpark" | "nostep" | "unexpressible" | "inexact-inverse" | "fail";
  op: string;
  v: number[] | null;
  pm: number | null;
}

let answers: Map<string, Answer> | undefined;

/** The CRSs ask-proj gave no answer for, to warn about each once */
const missing = new Set<string>();

/** Whether a "+towgs84" can express PROJ's answer (a shift, or no shift) */
function expressible(a: Answer | undefined): a is Answer {
  return a !== undefined && ["ok", "ballpark", "nostep"].includes(a.status);
}

/** ask-proj's answers, from the file in --answers */
function load() {
  if (!answers) {
    answers = new Map(
      readFileSync(ARGS.answers, "utf8")
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line) as Answer)
        .map((a) => [a.key, a]),
    );
  }

  return answers;
}

/** Removes the noise that converting units leaves */
function clean(x: number) {
  return x === 0 ? 0 : Number(x.toPrecision(12));
}

/** A number as written in a "+towgs84" value, never with an exponent */
function format(x: number) {
  const s = String(clean(x));
  return s.includes("e")
    ? clean(x)
        .toFixed(15)
        .replace(/\.?0+$/, "")
    : s;
}

/** The "+towgs84" value: 3 numbers if there's no rotation or scale, else 7 */
function toTowgs84(v: number[]) {
  const values = v.slice(3).every((x) => x === 0) ? v.slice(0, 3) : v;
  return values.map(format).join(",");
}

/**
 * The shift PROJ uses for a CRS, or for a datum (at its geographic 2D CRS)
 *
 * @param datum The datum whose shift to take for a CRS PROJ can't run (it has no PROJ string for a few methods, such as
 * Polar Stereographic variant C) or that has no area of use
 * @returns The shift, with no "+towgs84" value if PROJ shifts nothing there; or `undefined` if there's no answer, or
 * PROJ's operation is one a "+towgs84" can't express
 */
export function projShift(kind: "crs" | "datum", code: number | string, datum?: number): Choice | undefined {
  const key = `${kind}:${code}`;
  const a = load().get(key);

  // EPSG's old 8-digit codes (such as 61206405) aren't in proj.db, and they don't reach the mappings. A datum with no
  // CRS in proj.db (such as the deprecated 6747) has no answer either.
  if (!a && kind === "crs" && Number(code) < 1e7 && !missing.has(key)) {
    missing.add(key);
    console.warn(`No answer from ask-proj for ${key}, so no "+towgs84": is the --answers file up to date?`);
  }

  if (a?.status === "fail" && datum !== undefined) {
    return projShift("datum", datum);
  }

  if (!expressible(a)) {
    return;
  }

  return {
    towgs84: a.status === "ok" && a.v ? toTowgs84(a.v) : "",
    ...(a.pm === null ? {} : { pm: a.pm }),
  };
}

/**
 * The "+pm" value to write: the datum's prime meridian, or the longitude rotation of PROJ's transformation where that
 * differs from it (EPSG:3913, "MGI (Ferro) to MGI 1901 (1)", rotates by 17°39'46.02" W where Ferro is at 17°40' W).
 *
 * @param pm The datum's "+pm" value in degrees, if any
 * @param shift The chosen shift
 */
export function primeMeridian(pm: string | undefined, shift: Choice | undefined) {
  const lon = shift?.pm;

  // The same angle given in another unit can differ in its last digits: only a real difference counts
  return lon === undefined || Math.abs(lon - Number(pm ?? 0)) < 1e-9 ? pm : String(lon);
}
