# Documentation for the library's developers

## Backlog

The features backlog is located here: https://github.com/users/matafokka/projects/1/views/1

The backlog only tracks features. For bugs, use the [Issues](https://github.com/matafokka/geotiff-geokeys-to-proj4/issues).

## Mappings

Mappings are generated from the EPSG database. The database is imported into the PostgreSQL server. Then the mappings
are generated.

The generation can be run by `gen:lib` and `gen:lib:*` scripts. All scripts accept the same arguments.

### Updating from a new EPSG database

Before working on the project, you need to create a database and update the mappings.

1. Set up [PostgreSQL](https://www.postgresql.org/) server *(other RDBMS are not supported)*.

1. Head over to the [EPSG website](https://epsg.org/download-dataset.html)

1. Create an account (if you don't have one).

1. Download PostgreSQL scripts.

1. Extract the downloaded scripts to `src/sql/EPSG` directory.

1. See the update script's arguments by running `npm run gen:lib -- --help`.

1. If the EPSG version changed, make the datum shifts again, as [Datum shifts from PROJ](#datum-shifts-from-proj) says.

1. Update both database and mappings by running `npm run gen:lib`.

   **Be very careful** because the update script has default arguments and it will drop the specified schema
   in the specified database.

### Updating from an existing PostgreSQL database

Run `npm run gen:lib:code`.

### Updating PostgreSQL database only

Run `npm run gen:lib:db`.

### Datum shifts from PROJ

The `+towgs84` values come from [PROJ](https://proj.org/) itself. `tools/ask-proj/ask-proj.py` asks PROJ which
transformation it uses to take each CRS to WGS 84, and writes the shifts to
`src/mappings-generation/predefined-mappings/projShifts.json`, which the generators read. The file is committed, so you
only need this when the EPSG version changes.

PROJ comes with pyproj, and has its own copy of the EPSG database. That copy can be older than `src/sql/EPSG`. Then the
newest CRSs may have no `+towgs84` yet, and the generators warn about it. That's fine: do these steps again when there's
a pyproj with a newer EPSG version.

1. Install [Miniforge](https://conda-forge.org/download/), which comes with conda. Then install pyproj in a terminal (on
   Windows, in the "Miniforge Prompt"):

   ```bash
   conda create -n ask-proj -c conda-forge pyproj
   conda activate ask-proj
   ```

   pip's pyproj works too, unless its EPSG version is older than the file's. On 27 December 2026 it is: pip has v12.029
   (PROJ 9.8.1), and conda-forge has v13.108 (PROJ 9.9.1). The script needs Python 3.12 or newer.

1. Ask PROJ:

   ```bash
   python tools/ask-proj/ask-proj.py
   ```

   If pyproj's EPSG version is older than the file's, the script stops, and the file stays as it is. Otherwise it takes
   a few minutes, and uses all CPUs (`--jobs 4` uses 4). At the end, it prints how many answers it got of each kind.
   About 45 "fail" and 25 "unexpressible" are normal:
   - "fail": PROJ couldn't transform the CRS, or it has no area of use. The CRS takes its datum's shift instead.
   - "unexpressible": a `+towgs84` can't express PROJ's choice. The CRS gets no shift.

1. Generate the mappings with `npm run gen:lib`, or `npm run gen:lib:code` if the database has that version already.

`ask-proj.py` is typed: `pip install mypy`, then `mypy --strict --implicit-reexport tools/ask-proj/ask-proj.py` checks
it (pyproj leaves `CoordinateOperation` out of `pyproj.crs`'s `__all__`).

## Testing and benchmarking

Both are handled by Vitest.

Both can be run by `npm run test` and `npm run bench` commands respectively.

Both are co-located with the code and live inside `__tests__` directory.

The benchmarks are mainly to check if performance optimizations really produce the desired effect. It is best to run
only one benchmark as to quickly preview the performance changes.

### Testing against PROJ

`src/lib/__tests__/shifts.test.ts` checks CRSs against where [PROJ](https://proj.org/) (what pyproj, GDAL and QGIS use)
puts them, one for each way PROJ chooses the datum shift: 14 at two points each, 7 at the centre of their area only
(two of these because their string differs from their datum's), and two for a prime meridian taken from a longitude
rotation. The points come with the CRSs, so the test doesn't need PROJ. If a CRS stops landing within 1 cm, its
description says what it checks.
