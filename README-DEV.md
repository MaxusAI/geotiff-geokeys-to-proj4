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
only need this when the EPSG version changes. The generators warn if the file and the database have different versions.

1. Install Python 3.12 or newer with pyproj 3.8.0 (`pip install pyproj==3.8.0`, best in a virtual environment). pyproj
   brings its own PROJ, 9.8.1 in pyproj 3.8.0. An older PROJ can fail on a newer `proj.db`. The shifts come out the
   same with pyproj 3.8.0 and with pyproj built on PROJ 9.9.0.

1. Make a `proj.db` from the same EPSG version as `src/sql/EPSG` (pyproj 3.8.0's own `proj.db` holds EPSG v12.029).
   These shifts used PROJ's source at commit 4f49290 with EPSG v13.111. In PROJ's source:
   - copy `PostgreSQL_Table_Script.sql` and `PostgreSQL_Data_Script.sql` from `src/sql/EPSG` to `scripts/`, and run
     `python3 build_db.py` in `scripts/`;
   - set the EPSG version in `data/sql/metadata.sql`;
   - build the `generate_proj_db` target. The first build stops on purpose and prints the new checksum: put it in
     `data/sql/proj.db.sql.expected.md5` and build again.

1. Ask PROJ:

   ```bash
   python tools/ask-proj/ask-proj.py path/to/proj.db
   ```

   It asks about all EPSG geodetic and projected CRSs, and each datum at one of its CRSs, in as many processes as there
   are CPUs (`--jobs` sets another number). Where a `+towgs84` can't express PROJ's choice, it asks again on a copy of
   `proj.db` without most of the transformations a `+towgs84` can't express (`tools/ask-proj/restrict.sql` says which).
   PROJ reads copies of `proj.db` in folders of their own, without the network, so its answers don't depend on which
   grid files are installed. With 8 processes it took about 1½ minutes for these shifts with pyproj 3.8.0, and 1 with
   pyproj built on PROJ 9.9.0. It stops if PROJ can't read that `proj.db`. Check what it prints:
   - first, the PROJ and EPSG versions it uses: the EPSG version has to be that of `src/sql/EPSG`;
   - at the end, how many answers it got of each kind. "fail" means PROJ couldn't transform the CRS or it has no area of
     use, so the CRS takes its datum's shift instead: 45 for these shifts with pyproj 3.8.0, and 43 with PROJ 9.9.0.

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
puts them, one for each way PROJ chooses the datum shift: 12 at two points each, 5 at the centre of their area only, and
two for a prime meridian taken from a longitude rotation. For one more (EPSG:24819), it checks the `+towgs84` itself.
The points come with the CRSs, so the test doesn't need PROJ. If a CRS stops landing within 1 cm, its description says
which of PROJ's rules it checks.
