"""Asks PROJ which operation it uses from each EPSG CRS to WGS 84, and writes it as "+towgs84" for the generators.

Run: python ask-proj.py <proj.db> [--jobs N]

It asks about every EPSG geodetic and projected CRS, and each EPSG datum at one of its CRSs (requests.sql), what
`cs2cs EPSG:<code> EPSG:<target>` does at the centre of the bounding box of the CRS's largest area of use: create the
transformation, transform the point, and take the operation PROJ used. The target is WGS 84 in the same dimension
(4326, 4979 or 4978).

Output: src/mappings-generation/predefined-mappings/projShifts.json, which the generators read. By EPSG code of the CRS
or datum, it has:
  towgs84: the "+towgs84" value. A CRS or datum that PROJ shifts nothing for, or not in a way a "+towgs84" can express,
           isn't in there
  pm:      the longitude rotation of PROJ's transformation in degrees, where it isn't the datum's prime meridian
           (EPSG:3913, "MGI (Ferro) to MGI 1901 (1)", rotates by 17°39'46.02" W where Ferro is at 17°40' W)

Values are written as PROJ reads them from EPSG, with changes the EPSG Dataset Terms of Use list as permitted: units are
converted, Coordinate Frame rotations are written as Position Vector ones, and a chain's steps are summed. Two more
changes give values that aren't EPSG's data: a transformation is reversed as PROJ does it, and a Molodensky-Badekas
one's translation is moved to the earth's centre.
"""

import argparse
import json
import math
import multiprocessing
import os
import shutil
import sqlite3
import sys
import tempfile
from collections import Counter
from concurrent.futures import ProcessPoolExecutor
from contextlib import closing
from dataclasses import dataclass, field
from pathlib import Path
from typing import Literal, NamedTuple, TypedDict

import pyproj
from pyproj import CRS, Transformer
from pyproj.crs import CoordinateOperation, GeographicCRS
from pyproj.database import get_database_metadata
from pyproj.exceptions import CRSError, ProjError
from pyproj.transformer import TransformerGroup

# EPSG's codes for the methods a "+towgs84" expresses, each for 2D, geocentric and 3D CRSs. The last three codes of
# POSITION_VECTOR and COORDINATE_FRAME are Molodensky-Badekas, which rotates about another point than the earth's centre
TRANSLATIONS = {9603, 1031, 1035}
POSITION_VECTOR = {9606, 1033, 1037, 1063, 1061, 1062}
COORDINATE_FRAME = {9607, 1032, 1038, 9636, 1034, 1039}  # +towgs84 is a Position Vector one: these change signs
HELMERT = TRANSLATIONS | POSITION_VECTOR | COORDINATE_FRAME
LONGITUDE_ROTATION = 9601

# EPSG's codes for those methods' parameters: X, Y and Z of the translation and the rotation, the scale, and X, Y and Z
# of the point that Molodensky-Badekas rotates about
TRANSLATION = (8605, 8606, 8607)
ROTATION = (8608, 8609, 8610)
SCALE = 8611
ROTATION_POINT = (8617, 8618, 8667)

# +towgs84's units: arc-seconds for the rotations, parts per million for the scale (translations are in metres)
ARC_SECOND = math.pi / 180.0 / 3600.0

# A CRS's areas of use, in the order PROJ reads them, which decides between areas of the same size
AREAS = """SELECT e.west_lon, e.south_lat, e.east_lon, e.north_lat FROM usage u
JOIN extent e ON e.auth_name = u.extent_auth_name AND e.code = u.extent_code
JOIN scope s ON s.auth_name = u.scope_auth_name AND s.code = u.scope_code
WHERE u.object_table_name IN ('geodetic_crs', 'projected_crs') AND u.object_auth_name = 'EPSG'
  AND u.object_code = ? AND e.south_lat IS NOT NULL
ORDER BY s.scope NOT LIKE '%large scale%', u.auth_name, u.code"""

# ok: a shift; ballpark: PROJ shifts nothing; nostep: no shift, as it's the same datum; unexpressible: a step that a
# "+towgs84" can't express; fail: no area of use, or PROJ can't transform the CRS
Status = Literal["ok", "ballpark", "nostep", "unexpressible", "fail"]

# Where the generators read the shifts
OUTPUT = Path(__file__).parents[2] / "src/mappings-generation/predefined-mappings/projShifts.json"

Kind = Literal["crs", "datum"]


class Request(NamedTuple):
    """One line of requests.sql"""

    kind: Kind
    code: int  # EPSG's code of the CRS or datum
    crs: int  # The CRS to ask PROJ about: the same one, or one of the datum's
    target: int
    datum: int


class Answer(NamedTuple):
    """PROJ's answer to a request, as a Proj4 string takes it"""

    status: Status
    towgs84: str | None = None
    pm: float | None = None


class Shifts(TypedDict):
    """The file the generators read"""

    proj: str
    epsg: str
    towgs84: dict[Kind, dict[int, str]]
    pm: dict[Kind, dict[int, float]]


@dataclass
class Sums:
    """The steps of PROJ's operation, added up"""

    v: list[float] = field(default_factory=lambda: [0.0] * 7)
    pm: float = 0.0
    helmert: int = 0
    rotation: int = 0
    ballpark: int = 0
    other: int = 0


def add_step(op: CoordinateOperation, sums: Sums) -> None:
    if op.type_name == "Concatenated Operation":
        for step in op.operations:
            add_step(step, sums)
        return
    if op.type_name == "Conversion":
        return
    # PROJ reverses a translation or a longitude rotation exactly, as a new operation with negated values; a Helmert
    # with rotations it wraps, keeping the forward values, with the method's authority "INVERSE(EPSG)"
    wrapped = (op.method_auth_name or "").startswith("INVERSE(")
    code = int(op.method_code) if (op.method_code or "").isdigit() else 0
    if op.name.startswith("Ballpark") or "Ballpark" in (op.method_name or ""):
        sums.ballpark += 1
    elif code == LONGITUDE_ROTATION:
        # float(): pyproj's type hints call a parameter's value a str, as a grid's file name is; here it's a number
        p = list(op.params)[0]
        sums.pm += float(p.value) * p.unit_conversion_factor * 180.0 / math.pi
        sums.rotation += 1
    elif op.name.startswith(("Null geographic offset", "Null geocentric translation")):
        pass  # PROJ's own null offset between the same datum: no shift
    elif code in HELMERT:
        sums.v = [x + y for x, y in zip(sums.v, towgs84(op, code, wrapped), strict=True)]
        sums.helmert += 1
    else:
        sums.other += 1


def towgs84(op: CoordinateOperation, code: int, reverse: bool) -> list[float]:
    """The values as +towgs84 takes them, of the transformation or of PROJ's reverse of it

    Forward ones, except Molodensky-Badekas, are as PROJ's proj_coordoperation_get_towgs84_values() gives them (pyproj's
    CoordinateOperation.towgs84 returns them in the transformation's own units and sign convention).
    """
    si = {int(p.code): float(p.value) * p.unit_conversion_factor for p in op.params if p.code.isdigit()}
    # Methods without a rotation, a scale or a point have none of its parameters
    sign = -1.0 if code in COORDINATE_FRAME else 1.0
    r = [sign * si.get(c, 0.0) for c in ROTATION]
    scale = si.get(SCALE, 0.0)
    # The point p it rotates about: Molodensky-Badekas has its own, the others the earth's centre. PROJ takes X to
    # t + p + (1 + scale) R (X - p), where R turns by r, and in reverse to p + R' (X - t - p) / (1 + scale), where R'
    # turns by -r. A +towgs84 has no p, so its translation is what either gives for X = 0
    p = [si.get(c, 0.0) for c in ROTATION_POINT]
    moved = [si[c] + pi for c, pi in zip(TRANSLATION, p, strict=True)]
    if reverse:
        r = [-x for x in r]
        translation = [pi - x / (1 + scale) for pi, x in zip(p, turn(r, moved), strict=True)]
        scale = -scale / (1 + scale)
    else:
        translation = [x - (1 + scale) * y for x, y in zip(moved, turn(r, p), strict=True)]
    return [*translation, *(x / ARC_SECOND for x in r), scale / 1e-6]


def turn(r: list[float], x: list[float]) -> list[float]:
    """x turned by the small angles r (radians), as +towgs84 does: x + r cross x"""
    return [x[0] - r[2] * x[1] + r[1] * x[2], x[1] + r[2] * x[0] - r[0] * x[2], x[2] - r[1] * x[0] + r[0] * x[1]]


def status_of(sums: Sums) -> Status:
    """What a "+towgs84" can make of the steps"""
    if sums.other:
        return "unexpressible"
    if sums.ballpark:
        return "ballpark"
    if not sums.helmert:
        return "nostep"
    return "ok"


# Each worker's connection to the proj.db its PROJ reads, opened by start_worker()
db: sqlite3.Connection


def start_worker(folder: str) -> None:
    global db
    pyproj.datadir.set_data_dir(folder)
    db = sqlite3.connect(Path(folder, "proj.db").as_uri() + "?mode=ro", uri=True)


def centre(code: int) -> tuple[float, float] | None:
    """The centre of the bounding box of the CRS's largest area of use"""
    best, point = -1.0, None
    for w, s, e, n in db.execute(AREAS, (code,)):
        if e < w:
            e += 360
        if (e - w) * (n - s) > best:
            best = (e - w) * (n - s)
            point = (w + e) / 2, (s + n) / 2
    if point:
        while point[0] >= 180:
            point = point[0] - 360, point[1]
    return point


def steps_of(op: Transformer, src: CRS, tgt: CRS) -> list[CoordinateOperation]:
    """The steps of the operation PROJ used"""
    if op.operations:
        return list(op.operations)
    # pyproj gives a single operation's method and parameters only through its PROJJSON
    if text := op.to_json():
        return [CoordinateOperation.from_json(text)]
    # op has alternatives, and the one it uses changes nothing (as for EPSG:7678): take the candidate it names
    return [
        CoordinateOperation.from_json(t.to_json())
        for t in TransformerGroup(src, tgt).transformers
        if t.description == op.description and t.definition == op.definition
    ][:1]


def ask(request: Request) -> Answer:
    """PROJ's answer to one request"""
    try:
        src, tgt = CRS(f"EPSG:{request.crs}"), CRS(f"EPSG:{request.target}")
        if not (point := centre(request.crs)):
            return Answer("fail")
        lon, lat = point
        if src.datum is None:  # EPSG's geodetic and projected CRSs all have one, but GeographicCRS() below needs it
            return Answer("fail")
        # The point in the source CRS's coordinates: from a lon/lat CRS in degrees on the same datum
        pm = src.prime_meridian
        # float(): pyproj's type hints call this factor a str
        pm_deg = pm.longitude * float(pm.unit_conversion_factor) * 180.0 / math.pi if pm else 0.0
        to_src = Transformer.from_crs(GeographicCRS(name="lonlat", datum=src.datum), src)
        source = to_src.transform(lon - pm_deg, lat, 0.0, math.inf, errcheck=False)  # As cs2cs: no time
        if not math.isfinite(source[0]):
            return Answer("fail")
        # ONLY_BEST=NO, as PROJ's own proj.ini sets it: leave out the operations whose grid file is missing
        to_wgs84 = Transformer.from_crs(src, tgt, only_best=False)
        if not math.isfinite(to_wgs84.transform(*source, errcheck=False)[0]):
            return Answer("fail")
        try:
            op = to_wgs84.get_last_used_operation()
        except ProjError:  # pyproj doesn't run an operation that changes nothing ("noop"), so PROJ records none
            op = to_wgs84
    except (CRSError, ProjError):
        return Answer("fail")
    if not (steps := steps_of(op, src, tgt)):
        print(f"EPSG:{request.crs}: can't read the operation PROJ uses, {op.description}", file=sys.stderr)
        return Answer("fail")
    sums = Sums()
    for step in steps:
        add_step(step, sums)
    status = status_of(sums)
    if status == "unexpressible":
        return Answer(status)
    # The same angle given in another unit can differ in its last digits: only a real difference counts
    rotated = sums.rotation and abs(sums.pm - pm_deg) > 1e-9
    return Answer(status, proj4_value(sums.v) if status == "ok" else None, sums.pm if rotated else None)


def proj4_value(v: list[float]) -> str:
    """The "+towgs84" value: 3 numbers if there's no rotation or scale, else 7"""
    return ",".join(str(x).removesuffix(".0") for x in (v if any(v[3:]) else v[:3]))


def main() -> None:
    parser = argparse.ArgumentParser(description="Asks PROJ for each EPSG CRS's datum shift (see README-DEV)")
    parser.add_argument("proj_db", type=Path, help="proj.db made from the EPSG version of src/sql/EPSG")
    parser.add_argument("--jobs", type=int, help="processes asking PROJ (default: one per CPU)")
    args = parser.parse_args()
    proj_db: Path = args.proj_db.absolute()
    if proj_db.name != "proj.db":
        sys.exit(f"PROJ reads only a file named proj.db, not {proj_db.name}")
    if not proj_db.is_file():
        sys.exit(f"No such file: {proj_db}")

    # closing(): sqlite3's own "with" ends a transaction, but doesn't close the database
    with closing(sqlite3.connect(proj_db.as_uri() + "?mode=ro", uri=True)) as own_db:
        epsg = own_db.execute("SELECT value FROM metadata WHERE key = 'EPSG.VERSION'").fetchone()[0]
        requests = [Request(*row) for row in own_db.execute(Path(__file__).with_name("requests.sql").read_text())]
    # Where PROJ can't read a proj.db, pyproj only warns and keeps its own
    pyproj.datadir.set_data_dir(str(proj_db.parent))
    if epsg != (read := get_database_metadata("EPSG.VERSION")):
        sys.exit(f"PROJ doesn't read {proj_db}: it reads EPSG {read}")
    print(f"PROJ {pyproj.proj_version_str}, EPSG {epsg}", file=sys.stderr)

    # ignore_cleanup_errors: Windows can't delete a file that's still open, and that shouldn't fail a finished run
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as folder:
        # A copy of proj.db alone in a folder: PROJ uses any grid files it finds, in PROJ's user folder and on the
        # network too, so its answers would depend on which are there. The workers inherit these variables
        shutil.copyfile(proj_db, Path(folder, "proj.db"))
        os.environ["PROJ_NETWORK"] = "OFF"
        os.environ["PROJ_USER_WRITABLE_DIRECTORY"] = folder

        print(f"Asking PROJ about {len(requests)} CRSs and datums, in parallel", file=sys.stderr)
        # spawn, not fork: each worker starts its own PROJ, as on Windows and macOS
        with ProcessPoolExecutor(
            args.jobs, mp_context=multiprocessing.get_context("spawn"), initializer=start_worker, initargs=(folder,)
        ) as pool:
            answers = list(pool.map(ask, requests, chunksize=16))

    counts = Counter(answer.status for answer in answers)
    print("Answers: " + ", ".join(f"{n} {status}" for status, n in counts.most_common()), file=sys.stderr)

    shifts: Shifts = {
        "proj": pyproj.proj_version_str,
        "epsg": epsg,
        "towgs84": {"crs": {}, "datum": {}},
        "pm": {"crs": {}, "datum": {}},
    }
    answered = list(zip(requests, answers, strict=True))
    datums = {request.code: answer for request, answer in answered if request.kind == "datum"}
    for request, answer in answered:
        # A CRS PROJ can't run (it has no PROJ string for a few methods, such as Polar Stereographic variant C) or that
        # has no area of use takes its datum's shift
        if answer.status == "fail":
            answer = datums[request.datum]
        if answer.towgs84 is not None:
            shifts["towgs84"][request.kind][request.code] = answer.towgs84
        if answer.pm is not None:
            shifts["pm"][request.kind][request.code] = answer.pm
    OUTPUT.write_text(json.dumps(shifts, indent=2, allow_nan=False) + "\n", encoding="utf-8", newline="\n")


if __name__ == "__main__":
    main()
