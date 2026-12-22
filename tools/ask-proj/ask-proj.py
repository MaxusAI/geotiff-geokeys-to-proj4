"""Asks PROJ which operation it uses from each EPSG CRS to WGS 84, and turns it into "+towgs84".

Run: python ask-proj.py <proj.db> <answers.jsonl> [--jobs N]

It asks about every EPSG geodetic and projected CRS, and each EPSG datum at one of its CRSs (requests.sql), what
`cs2cs EPSG:<code> EPSG:<target>` does at the centre of the bounding box of the CRS's largest area of use: create the
transformation, transform the point, and take the operation PROJ used. The target is WGS 84 in the same dimension
(4326, 4979 or 4978). Where a "+towgs84" can't express that operation, it asks again on a copy of proj.db without
most of the transformations a "+towgs84" can't express (restrict.sql says which), and keeps that answer.

Output, one JSON object per line:
  {"key":..,"status":..,"op":..,"v":[dX,dY,dZ,rX,rY,rZ,dS] or null,"pm":deg or null,"lon":..,"lat":..}
  key: crs:<code> or datum:<code>
  status: ok (Helmert steps summed), ballpark (PROJ shifts nothing), nostep (no shift: same datum),
          unexpressible (a step +towgs84 can't express: only geocentric translations, Position Vector, Coordinate
          Frame and Molodensky-Badekas Helmerts and longitude rotations can), fail (no area of use, or PROJ can't
          transform the CRS)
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

# EPSG's codes for the methods a "+towgs84" expresses, each for 2D, geocentric and 3D CRSs
TRANSLATION_METHODS = {9603, 1031, 1035}
POSITION_VECTOR = {9606, 1033, 1037}
COORDINATE_FRAME = {9607, 1032, 1038}  # +towgs84 takes Position Vector rotations, so the signs of these flip
# Molodensky-Badekas: the same two, rotating about a point of their own instead of the earth's centre
BADEKAS_POSITION_VECTOR = {1063, 1061, 1062}
BADEKAS_COORDINATE_FRAME = {9636, 1034, 1039}
BADEKAS = BADEKAS_POSITION_VECTOR | BADEKAS_COORDINATE_FRAME
HELMERT = TRANSLATION_METHODS | POSITION_VECTOR | COORDINATE_FRAME | BADEKAS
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

Status = Literal["ok", "ballpark", "nostep", "unexpressible", "fail"]

# The answers a "+towgs84" can write: a shift, or no shift
EXPRESSIBLE: set[Status] = {"ok", "ballpark", "nostep"}


class Request(NamedTuple):
    """One line of requests.sql"""

    key: str
    code: int
    target: int


class Answer(TypedDict):
    """One line of the answers"""

    key: str
    status: Status
    op: str
    v: list[float] | None
    pm: float | None
    lon: float
    lat: float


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
    elif code in HELMERT and (v := towgs84(op, code, wrapped)):
        sums.v = [x + y for x, y in zip(sums.v, v, strict=True)]
        sums.helmert += 1
    else:
        sums.other += 1


def towgs84(op: CoordinateOperation, code: int, reverse: bool) -> list[float] | None:
    """The values as +towgs84 takes them, of the transformation or of PROJ's reverse of it

    Forward ones are as PROJ's proj_coordoperation_get_towgs84_values() gives them (pyproj's CoordinateOperation.towgs84
    returns them in the transformation's own units and sign convention).
    """
    si = {int(p.code): float(p.value) * p.unit_conversion_factor for p in op.params if p.code.isdigit()}
    needed = {*TRANSLATION}
    if code not in TRANSLATION_METHODS:
        needed |= {*ROTATION, SCALE}
    if code in BADEKAS:
        needed |= {*ROTATION_POINT}
    if not needed <= si.keys():
        return None
    sign = -1.0 if code in COORDINATE_FRAME | BADEKAS_COORDINATE_FRAME else 1.0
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
    # + 0.0: no negative zero, as PROJ
    return [*translation, *(x / ARC_SECOND + 0.0 for x in r), scale / 1e-6 + 0.0]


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


def start_worker(folder: Path) -> None:
    global db
    pyproj.datadir.set_data_dir(str(folder))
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
    """PROJ's answer for one CRS"""
    sums = Sums()
    lon, lat = 0.0, 0.0

    # Reads lon and lat when it's called: 0, 0 until the centre is found
    def answer(status: Status, op: str = "") -> Answer:
        return {
            "key": request.key,
            "status": status,
            "op": op,
            "v": sums.v if status == "ok" else None,
            "pm": sums.pm if sums.rotation else None,
            "lon": lon,
            "lat": lat,
        }

    try:
        src, tgt = CRS(f"EPSG:{request.code}"), CRS(f"EPSG:{request.target}")
        if not (found := centre(request.code)):
            return answer("fail")
        lon, lat = found
        if src.datum is None:  # EPSG's geodetic and projected CRSs all have one, but GeographicCRS() below needs it
            return answer("fail")
        # The point in the source CRS's coordinates: from a lon/lat CRS in degrees on the same datum
        pm = src.prime_meridian
        # float(): pyproj's type hints call this factor a str
        pm_deg = pm.longitude * float(pm.unit_conversion_factor) * 180.0 / math.pi if pm else 0.0
        to_src = Transformer.from_crs(GeographicCRS(name="lonlat", datum=src.datum), src)
        point = to_src.transform(lon - pm_deg, lat, 0.0, math.inf, errcheck=False)  # As cs2cs: no time
        if not math.isfinite(point[0]):
            return answer("fail")
        # ONLY_BEST=NO, as PROJ's own proj.ini sets it: leave out the operations whose grid file is missing
        to_wgs84 = Transformer.from_crs(src, tgt, only_best=False)
        if not math.isfinite(to_wgs84.transform(*point, errcheck=False)[0]):
            return answer("fail")
        try:
            op = to_wgs84.get_last_used_operation()
        except ProjError:  # pyproj doesn't run an operation that changes nothing ("noop"), so PROJ records none
            op = to_wgs84
    except (CRSError, ProjError):
        return answer("fail")
    if not (steps := steps_of(op, src, tgt)):
        print(f"{request.key}: can't read the operation PROJ uses", file=sys.stderr)
        return answer("fail", op.description)
    for step in steps:
        add_step(step, sums)
    return answer(status_of(sums), op.description)


def ask_all(folder: Path, requests: list[Request], jobs: int | None) -> list[Answer]:
    """PROJ's answers from the proj.db in folder, asked in parallel"""
    # spawn, not fork: each worker starts its own PROJ, as on Windows and macOS
    with ProcessPoolExecutor(
        jobs, mp_context=multiprocessing.get_context("spawn"), initializer=start_worker, initargs=(folder,)
    ) as pool:
        return list(pool.map(ask, requests, chunksize=16))


def main() -> None:
    parser = argparse.ArgumentParser(description="Asks PROJ for each EPSG CRS's datum shift (see README-DEV)")
    parser.add_argument("proj_db", type=Path, help="proj.db made from the EPSG version of src/sql/EPSG")
    parser.add_argument("answers", type=Path, help="the file to write, one JSON answer per line")
    parser.add_argument("--jobs", type=int, help="processes asking PROJ (default: one per CPU)")
    args = parser.parse_args()
    proj_db: Path = args.proj_db.absolute()
    if proj_db.name != "proj.db":
        sys.exit(f"PROJ reads only a file named proj.db, not {proj_db.name}")
    if not proj_db.is_file():
        sys.exit(f"No such file: {proj_db}")
    if not args.answers.parent.is_dir():
        sys.exit(f"No such folder: {args.answers.parent}")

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
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as tmp:
        # proj.db alone in a folder: PROJ uses any grid files it finds, so its answers would depend on which are there
        own, restricted, user = Path(tmp, "own"), Path(tmp, "restricted"), Path(tmp, "user")
        for folder in own, restricted, user:
            folder.mkdir()
        shutil.copyfile(proj_db, own / "proj.db")  # copyfile: writable copies, even of a read-only proj.db
        shutil.copyfile(proj_db, restricted / "proj.db")
        with closing(sqlite3.connect(restricted / "proj.db")) as restricted_db:
            restricted_db.executescript(Path(__file__).with_name("restrict.sql").read_text())
        # No grids from the network or from PROJ's user folder either: the workers inherit these
        os.environ["PROJ_NETWORK"] = "OFF"
        os.environ["PROJ_USER_WRITABLE_DIRECTORY"] = str(user)

        print(f"Asking PROJ about {len(requests)} CRSs and datums, in parallel", file=sys.stderr)
        answers = ask_all(own, requests, args.jobs)
        again = [i for i, answer in enumerate(answers) if answer["status"] not in EXPRESSIBLE]
        print(f"Asking again about {len(again)}, without most of what a +towgs84 can't express", file=sys.stderr)
        for i, answer in zip(again, ask_all(restricted, [requests[i] for i in again], args.jobs), strict=True):
            answers[i] = answer

    counts = Counter(answer["status"] for answer in answers)
    print("Answers: " + ", ".join(f"{n} {status}" for status, n in counts.most_common()), file=sys.stderr)
    lines = [
        json.dumps(answer, ensure_ascii=False, allow_nan=False, separators=(",", ":")) + "\n" for answer in answers
    ]
    args.answers.write_text("".join(lines), encoding="utf-8", newline="\n")


if __name__ == "__main__":
    main()
