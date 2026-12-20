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

1. Make PROJ's answers for the datum shifts, as [Datum shifts from PROJ](#datum-shifts-from-proj) says.

1. Update both database and mappings by running `npm run gen:lib`.

   **Be very careful** because the update script has default arguments and it will drop the specified schema
   in the specified database.

### Updating from an existing PostgreSQL database

Run `npm run gen:lib:code`, with PROJ's answers for the datum shifts (see below).

### Updating PostgreSQL database only

Run `npm run gen:lib:db`.

### Datum shifts from PROJ

The `+towgs84` values come from [PROJ](https://proj.org/) itself. `tools/ask-proj` asks PROJ which transformation it
uses to take each CRS to WGS 84, and the generators read its answers from the files named in `PROJ_CHOICES`, so
`npm run gen:lib` and `npm run gen:lib:code` need them. To make them:

1. Install PROJ 9.9.0 with its headers, and sqlite3. An older PROJ can fail on a newer `proj.db` (PROJ 9.4.0 stops
   part-way through). If it isn't the system's PROJ, check with `ldd ask-proj` that the helper loads it (set
   `LD_LIBRARY_PATH` if not).

1. Make a `proj.db` from the same EPSG version as `src/sql/EPSG` (PROJ 9.9.0's own `proj.db` holds EPSG v13.102).
   These mappings used PROJ's source at commit 4f49290 with EPSG v13.111. In PROJ's source:
   - copy `PostgreSQL_Table_Script.sql` and `PostgreSQL_Data_Script.sql` from `src/sql/EPSG` to `scripts/`, and run
     `python3 build_db.py` in `scripts/`;
   - set the EPSG version in `data/sql/metadata.sql`;
   - build the `generate_proj_db` target. The first build stops on purpose and prints the new checksum: put it in
     `data/sql/proj.db.sql.expected.md5` and build again.

1. Put that `proj.db` alone in a folder `own`, and a copy of it in a folder `restricted`. PROJ uses any grid files it
   finds, so its answers would depend on which grids are installed.

1. Ask PROJ twice: once as is, and once with only the transformations a `+towgs84` can express. The second answer is
   used where the first can't be written.

   ```bash
   cc -O2 -o ask-proj tools/ask-proj/ask-proj.c $(pkg-config --cflags --libs proj) -lm
   sqlite3 -separator $'\t' own/proj.db < tools/ask-proj/requests.sql > requests.tsv
   sqlite3 restricted/proj.db < tools/ask-proj/restrict.sql
   export PROJ_NETWORK=OFF PROJ_USER_WRITABLE_DIRECTORY="$(mktemp -d)"
   PROJ_DATA=own ./ask-proj < requests.tsv > own.jsonl
   PROJ_DATA=restricted ./ask-proj < requests.tsv > restricted.jsonl
   ```

   Each pass asks about all EPSG geodetic and projected CRSs and takes a few minutes (about 6½ for these mappings).
   PROJ prints some messages about grids it can't find; they're expected.

1. Generate with `PROJ_CHOICES=own.jsonl:restricted.jsonl` (`;` between them on Windows). The generator warns about
   any CRS with no answer.

## Testing and benchmarking

Both are handled by Vitest.

Both can be run by `npm run test` and `npm run bench` commands respectively.

Both are co-located with the code and live inside `__tests__` directory.

The benchmarks are mainly to check if performance optimizations really produce the desired effect. It is best to run
only one benchmark as to quickly preview the performance changes.

### Testing against PROJ

`src/lib/__tests__/shifts.test.ts` holds CRSs to where [PROJ](https://proj.org/) (what pyproj, GDAL and QGIS use)
puts them, one for each way PROJ chooses the datum shift: 13 at two points each, 5 at the centre of their area only, and
two for a prime meridian taken from a longitude rotation. The points come with the CRSs, so the test doesn't need PROJ.
If a CRS stops landing within 1 cm, the rule its description names has changed.
