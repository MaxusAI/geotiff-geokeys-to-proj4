"""Prototype: ask PROJ which operation it uses from a CRS to WGS 84 at a point, and turn it into "+towgs84".

Run: python ask-proj.py <folder with proj.db> < requests.tsv > answers.jsonl

Input, one request per line, tab-separated:  key  crs_code  target_code  lon  lat
  key          an opaque label echoed back (e.g. crs:27700 or datum:6277)
  crs_code     EPSG code of the source CRS
  target_code  EPSG code of WGS 84 in the same dimension (4326, 4979 or 4978)
  lon, lat     the point, in degrees east of Greenwich, on the source CRS's datum; "-" or left out: the centre of
               the bounding box of the CRS's largest area of use
Output, one JSON object per line:
  {"key":..,"status":..,"op":..,"v":[dX,dY,dZ,rX,rY,rZ,dS] or null,"pm":deg or null,"lon":..,"lat":..}
  status: ok (Helmert steps summed), ballpark (PROJ shifts nothing), nostep (no shift: same datum),
          unexpressible (a step +towgs84 can't express exactly: only geocentric translations, Position Vector and
          Coordinate Frame Helmerts and longitude rotations can), inexact-inverse (a reversed rotation or scale,
          which isn't written either), fail (no area of use, or PROJ can't transform the CRS)
It does what cs2cs EPSG:<code> EPSG:<target> does: create the transformation, transform the point, and take the
operation PROJ used.
"""

import math
import sqlite3
import sys
from decimal import ROUND_HALF_UP, Decimal
from pathlib import Path

import pyproj
from pyproj import CRS, Transformer
from pyproj.transformer import TransformerGroup
from pyproj.crs import CoordinateOperation, GeographicCRS
from pyproj.database import get_database_metadata
from pyproj.exceptions import CRSError, ProjError

# The methods a "+towgs84" expresses exactly: translations, Position Vector, Coordinate Frame (2D, geocentric, 3D)
HELMERT = {9603, 1031, 1035, 9606, 1033, 1037, 9607, 1032, 1038}

# +towgs84's units: arc-seconds for the rotations, parts per million for the scale (translations are in metres)
ARC_SECOND = math.pi / 180.0 / 3600.0
# Coordinate Frame rotations: +towgs84 takes Position Vector ones, so their signs flip
COORDINATE_FRAME = {9607, 1032, 1038}

# A CRS's areas of use, in the order PROJ reads them
AREAS = """SELECT e.west_lon, e.south_lat, e.east_lon, e.north_lat FROM usage u
JOIN extent e ON e.auth_name = u.extent_auth_name AND e.code = u.extent_code
JOIN scope s ON s.auth_name = u.scope_auth_name AND s.code = u.scope_code
WHERE u.object_table_name IN ('geodetic_crs', 'projected_crs') AND u.object_auth_name = 'EPSG'
  AND u.object_code = ? AND e.south_lat IS NOT NULL
ORDER BY s.scope NOT LIKE '%large scale%', u.auth_name, u.code"""


class Sums:
    def __init__(self):
        self.v = [0.0] * 7
        self.pm = 0.0
        self.helmert = self.rotation = self.ballpark = self.other = self.inexact = 0


def add_step(op, a):
    if op.type_name == "Concatenated Operation":
        for step in op.operations:
            add_step(step, a)
        return
    if op.type_name == "Conversion":
        return
    # PROJ reverses a translation or a longitude rotation exactly, as a new operation with negated values; a Helmert
    # with rotations it wraps, keeping the forward values, with the method's authority "INVERSE(EPSG)"
    wrapped = (op.method_auth_name or "").startswith("INVERSE(")
    code = int(op.method_code) if (op.method_code or "").isdigit() else 0
    if op.name.startswith("Ballpark") or "Ballpark" in (op.method_name or ""):
        a.ballpark += 1
    elif code == 9601:
        p = op.params[0]
        deg = p.value * p.unit_conversion_factor * 180.0 / math.pi
        a.pm += -deg if wrapped else deg
        a.rotation += 1
    elif op.name.startswith(("Null geographic offset", "Null geocentric translation")):
        pass  # PROJ's own null offset between the same datum: no shift
    elif code in HELMERT and (v := towgs84(op, code)):
        if wrapped:
            # A transformation is reversed only where that's exact (translations only)
            if any(v[3:]):
                a.inexact += 1
                return
            v[:3] = [-x for x in v[:3]]
        a.v = [x + y for x, y in zip(a.v, v, strict=True)]
        a.helmert += 1
    else:
        a.other += 1


def towgs84(op, code):
    """The values as +towgs84 takes them, as PROJ's proj_coordoperation_get_towgs84_values() gives them (pyproj's
    CoordinateOperation.towgs84 returns them in the transformation's own units and sign convention)"""
    si = {int(p.code): p.value * p.unit_conversion_factor for p in op.params if p.code.isdigit()}
    if not {8605, 8606, 8607} <= si.keys():
        return None
    if code in (9603, 1031, 1035):
        return [si[8605], si[8606], si[8607], 0.0, 0.0, 0.0, 0.0]
    if not {8608, 8609, 8610, 8611} <= si.keys():
        return None
    sign = -1.0 if code in COORDINATE_FRAME else 1.0
    rot = [sign * (si[c] / ARC_SECOND) + 0.0 for c in (8608, 8609, 8610)]  # + 0.0: no negative zero, as PROJ
    return [si[8605], si[8606], si[8607], *rot, si[8611] / 1e-6]


def centre(db, code):
    """The centre of the bounding box of the largest area of use"""
    best, point = -1, None
    for w, s, e, n in db.execute(AREAS, (code,)):
        if e < w:
            e += 360
        if (e - w) * (n - s) > best:
            best = (e - w) * (n - s)
            lat = float(Decimal((s + n) / 2 * 1e6).to_integral_value(ROUND_HALF_UP)) / 1e6  # as C's round()
            point = (w + e) / 2, lat
    if point:
        while point[0] >= 180:
            point = point[0] - 360, point[1]
    return point


def ask(db, code, target, given):
    """The status, the name of the operation PROJ used, the sums of its steps, and the point"""
    a = Sums()
    lon, lat = given or (0.0, 0.0)
    try:
        src, tgt = CRS(f"EPSG:{code}"), CRS(f"EPSG:{target}")
        if not given:
            if not (found := centre(db, code)):
                return "fail", "", a, lon, lat
            lon, lat = found
        # The point in the source CRS's coordinates: from a lon/lat CRS in degrees on the same datum
        pm = src.prime_meridian
        pm_deg = pm.longitude * pm.unit_conversion_factor * 180.0 / math.pi if pm else 0.0
        to_src = Transformer.from_crs(GeographicCRS(name="lonlat", datum=src.datum), src)
        point = to_src.transform(lon - pm_deg, lat, 0.0, math.inf, errcheck=False)  # As cs2cs: no time
        if not math.isfinite(point[0]):
            return "fail", "", a, lon, lat
        # ONLY_BEST=NO, as PROJ's own proj.ini sets it: leave out the operations whose grid file is missing
        P = Transformer.from_crs(src, tgt, only_best=False)
        if not math.isfinite(P.transform(*point, errcheck=False)[0]):
            return "fail", "", a, lon, lat
        try:
            op = P.get_last_used_operation()
        except ProjError:  # pyproj doesn't run an operation that changes nothing ("noop"), so PROJ records none
            op = P
    except (CRSError, ProjError):
        return "fail", "", a, lon, lat
    # pyproj gives a single operation's method and parameters only through its PROJJSON
    steps = op.operations or (op.to_json() and [CoordinateOperation.from_json(op.to_json())])
    if not steps:  # P has alternatives, and the one it uses changes nothing: take the candidate it names
        steps = [CoordinateOperation.from_json(t.to_json()) for t in TransformerGroup(src, tgt).transformers
                 if t.description == op.description and t.definition == op.definition][:1]
    if not steps:
        print(f"{code}: can't read the operation PROJ uses", file=sys.stderr)
        return "fail", op.description, a, lon, lat
    for step in steps:
        add_step(step, a)
    status = (
        "unexpressible" if a.other
        else "inexact-inverse" if a.inexact
        else "ballpark" if a.ballpark
        else "nostep" if not a.helmert
        else "ok"
    )
    return status, op.description, a, lon, lat


def json_str(s):
    return '"' + "".join("\\" + c if c in '"\\' else f"\\u{ord(c):04x}" if c < " " else c for c in s) + '"'


def main():
    if len(sys.argv) != 2:
        sys.exit("Usage: python ask-proj.py <folder with proj.db> < requests.tsv > answers.jsonl")
    folder = sys.argv[1]
    pyproj.datadir.set_data_dir(folder)
    db = sqlite3.connect(Path(folder, "proj.db").resolve().as_uri() + "?mode=ro", uri=True)
    epsg = get_database_metadata("EPSG.VERSION")
    if epsg != db.execute("SELECT value FROM metadata WHERE key = 'EPSG.VERSION'").fetchone()[0]:
        # Where PROJ can't open the folder's proj.db, pyproj only warns and keeps its own
        sys.exit(f"PROJ doesn't read {folder}/proj.db: it reads EPSG {epsg}")
    print(f"PROJ {pyproj.proj_version_str}, EPSG {epsg}", file=sys.stderr)
    for line in sys.stdin:
        fields = line.split()
        if len(fields) < 3:
            print(f"skipped, fewer than 3 fields: {line}", end="", file=sys.stderr)
            continue
        key, code, target = fields[:3]
        slon, slat = (fields[3:5] + ["-", "-"])[:2]
        given = slon != "-" and slat != "-"
        if not given and slon != "-":
            print(f"{key}: a longitude but no latitude, taking the centre", file=sys.stderr)
        status, name, a, lon, lat = ask(db, code, target, given and (float(slon), float(slat)))
        v = "[" + ",".join(f"{x:.17g}" for x in a.v) + "]" if status == "ok" else "null"
        pm = f"{a.pm:.17g}" if a.rotation else "null"
        print(f'{{"key":{json_str(key)},"status":"{status}","op":{json_str(name)},"v":{v},"pm":{pm},'
              f'"lon":{lon:.10g},"lat":{lat:.10g}}}')


if __name__ == "__main__":
    main()
