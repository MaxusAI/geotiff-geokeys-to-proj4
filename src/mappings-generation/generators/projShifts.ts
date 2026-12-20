// Prototype: the datum shifts PROJ itself uses, instead of choosing them here. A small program on PROJ's API
// (tools/ask-proj) asks PROJ, for each CRS, what `cs2cs EPSG:<code> EPSG:4326` uses at the centre of its largest area
// of use (EPSG:4979 or 4978 for a 3D or geocentric CRS), and writes one JSON line per CRS and per datum. This file only
// turns those answers into "+towgs84" values. README-DEV says how to run it.
//
// Values are written as PROJ reads them from EPSG, changed only as the EPSG Dataset Terms of Use permit: units
// converted, Coordinate Frame rotations written as Position Vector ones (PROJ's getTOWGS84Parameters() does both), a
// chain's steps summed, and a transformation reversed only where that's exact (ask-proj leaves the others out).

import { readFileSync } from "node:fs";
import { delimiter } from "node:path";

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
const expressible = (a: Answer | undefined): a is Answer =>
  a !== undefined && ["ok", "ballpark", "nostep"].includes(a.status);

/**
 * ask-proj's answers, from the files in PROJ_CHOICES, separated as in PATH: PROJ's own choice, then optionally its
 * choice with only the transformations a "+towgs84" can express (tools/ask-proj/restrict.sql), used where the first
 * can't be written
 */
function load() {
  if (!answers) {
    const files = process.env.PROJ_CHOICES?.split(delimiter).filter(Boolean) ?? [];

    if (!files.length || files.length > 2) {
      throw new Error("Set PROJ_CHOICES to one or two answer files of tools/ask-proj (see README-DEV)");
    }

    const read = (file: string) =>
      new Map(
        readFileSync(file, "utf8")
          .trim()
          .split("\n")
          .map((line) => JSON.parse(line) as Answer)
          .map((a) => [a.key, a]),
      );
    const [own, restricted] = files.map(read);

    // Both passes read the same requests: a pass that stopped early would leave answers out without a word
    if (
      restricted !== undefined &&
      (restricted.size !== own!.size || [...own!.keys()].some((k) => !restricted.has(k)))
    ) {
      throw new Error("The two PROJ_CHOICES files don't answer the same requests: run both passes again");
    }

    answers = own!;

    for (const [key, a] of restricted ?? []) {
      if (!expressible(answers.get(key))) {
        answers.set(key, a);
      }
    }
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
 * @param datum For a CRS PROJ can't run (it has no PROJ string for a few methods, such as Polar Stereographic
 * variant C), the datum whose shift to take instead
 * @returns The shift, with no "+towgs84" value if PROJ shifts nothing there; or `undefined` if PROJ's operation is
 * one a "+towgs84" can't express
 */
export function projShift(kind: "crs" | "datum", code: number | string, datum?: number): Choice | undefined {
  const key = `${kind}:${code}`;
  const a = load().get(key);

  // EPSG's old 8-digit codes (such as 61206405) aren't in proj.db, and they don't reach the mappings. A datum with no
  // CRS in proj.db (such as the deprecated 6747) has no answer either.
  if (!a && kind === "crs" && Number(code) < 1e7 && !missing.has(key)) {
    missing.add(key);
    console.warn(`No answer from ask-proj for ${key}, so no "+towgs84": are the PROJ_CHOICES files up to date?`);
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
