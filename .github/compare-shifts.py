"""Compares projShifts.json with the committed one: the same CRSs, and the same values but for rounding noise"""

import json
import platform
import subprocess
import sys

import pyproj

PATH = "src/mappings-generation/predefined-mappings/projShifts.json"
committed_bytes = subprocess.check_output(["git", "show", f"HEAD:{PATH}"])
with open(PATH, "rb") as file:
    made_bytes = file.read()
committed, made = json.loads(committed_bytes), json.loads(made_bytes)

if "--empty" in sys.argv:
    # So that the comparison can only pass if ask-proj.py really made the file
    empty = {"crs": {}, "datum": {}}
    with open(PATH, "w", encoding="utf-8", newline="\n") as file:
        json.dump({**committed, "proj": "", "towgs84": empty, "pm": empty}, file)
    sys.exit()

print(platform.platform(), platform.machine(), "Python", platform.python_version(), "pyproj", pyproj.__version__)
print("PROJ", made["proj"], "EPSG", made["epsg"], "| committed: PROJ", committed["proj"], "EPSG", committed["epsg"])
print("identical file:", made_bytes == committed_bytes)

wrong = [key for key in ("proj", "epsg") if made[key] != committed[key]]
for field in ("towgs84", "pm"):
    for kind in ("crs", "datum"):
        old, new = committed[field][kind], made[field][kind]
        wrong += [f"{field} {kind} {code}: only in one file" for code in old.keys() ^ new.keys()]
        largest = 0.0
        texts = 0
        for code in old.keys() & new.keys():
            texts += old[code] != new[code]
            a, b = ([float(value) for value in str(x[code]).split(",")] for x in (old, new))
            difference = max(abs(p - q) for p, q in zip(a, b, strict=True))
            largest = max(largest, difference)
            if difference > 1e-6:
                wrong.append(f"{field} {kind} {code}: {old[code]} -> {new[code]}")
        print(f"{field} {kind}: {len(new)} values, {texts} written differently, largest difference {largest:.2g}")

print("\n".join(wrong[:50]))
sys.exit(1 if wrong else 0)
