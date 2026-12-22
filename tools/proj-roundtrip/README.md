# PROJ round trip

Checks a version of the EPSG dataset end to end: the library's mappings and PROJ's database are both built from the
same EPSG scripts, and the library is then held to where PROJ puts every current EPSG projected and 2D geographic CRS.
It is opt-in: `npm test` holds only a dozen CRS to PROJ (`src/lib/__tests__/shifts.test.ts`), and this compares them
all.

```text
EPSG PostgreSQL scripts ─┬─> PROJ's build_db.py ─> proj.db ─┬─> build-fixture.ts ─> fixture ─┐
                         │                                  │                                ├─> report, known misses,
                         │                                  └─> ask-proj.py ─> answers ─┐    │   KNOWN_ISSUES.md
                         └─> PostgreSQL ────────────────────────────> npm run gen:lib <─┘    │
                                                                      src/lib/mappings ──────┘
```

| step | what it does |
|---|---|
| `epsg` | takes the scripts in `src/sql/EPSG`, or replaces them with those in `EPSG_ZIP` |
| `deps` | `npm ci`, then proj4js at `PROJ4JS_VERSION` if that is set |
| `projdb` | builds PROJ's `proj.db` as PROJ's build does; when the scripts are newer than PROJ's data, it first imports them with PROJ's own `scripts/build_db.py`, and if PROJ rejects them, it uses PROJ's data as it is ([see below](#when-proj-cant-take-an-epsg-version-in)) |
| `shifts` | asks PROJ which datum shift it uses for each CRS, from that `proj.db` (`tools/ask-proj`, into `out/answers.jsonl`) |
| `generate` | imports the scripts into PostgreSQL and generates the mappings, with the datum shifts from PROJ's answers (`npm run gen:lib`) |
| `fixture` | records where PROJ places two points of every CRS, and where it reads them back to WGS 84 (`build-fixture.ts`), with no grids and no network |
| `report` | how far the library lands from PROJ through proj4js (`report.ts`), and how PROJ reads the library's strings (`proj-reads.ts`) |
| `test` | compares the placements with `known-misses.json` (a new miss, a CRS that stops being supported, a known miss that got worse, better or fixed, and a listed one PROJ no longer places fail), then runs `npm test` |
| `issues` | asks PROJ about each CRS that misses or isn't supported (which operation it uses at each point, reading from the CRS, and its method, where the point is on the CRS's own datum, and PROJ's own string for the CRS), writes why it misses and what a user can do (`known-issues.ts`, `out/KNOWN_ISSUES.md`), and fails when `KNOWN_ISSUES.md` differs; then writes the versions the run used (`tested-with.ts`) into `COMPATIBILITY.md`'s tested-with block and the README's badges, which have to match too |

PROJ's `build_db.py` is the script PROJ's maintainers run for each EPSG release. On EPSG v13.108 it gives exactly the
data PROJ committed for that version (PROJ commit 4f49290). So a new EPSG release can be checked before PROJ takes it
in.

The library's datum shifts come from PROJ itself, so the round trip doesn't test which one PROJ would choose. It tests
what's left: that the values are written as proj4js reads them, how far one shift holds away from the centre of a CRS's
area, and everything else in the strings.

## Which way it measures

The fixture starts each point on WGS 84 and has PROJ place it in the CRS, then reads those coordinates back to WGS 84
with PROJ. The library is held to that reading back, because it reads a GeoTIFF the same way: from the CRS's
coordinates to WGS 84.

This matters because the two directions don't meet exactly, even in PROJ. PROJ drops the height at each datum shift, so
a shift doesn't quite reverse; its Helmert transformations with rotations don't reverse exactly; and at some points it
picks another transformation on the way back (NAD27 / BLM 8N, for example, goes forward with NAD27 to WGS 84 (7) and
back with (13)). PROJ itself, sent back, can land centimetres, and at a few points tens or hundreds of metres, from where it started.
Measured against the starting point, the library would carry that asymmetry as misses of its own: 17 CRSs did, on
EPSG v13.108.

## Running it

Docker with Compose is all it needs. From the repository's root:

```bash
HOST_UID=$(id -u) HOST_GID=$(id -g) docker compose -f tools/proj-roundtrip/compose.yaml run --build --rm roundtrip
```

```bash
docker compose -f tools/proj-roundtrip/compose.yaml down --volumes
```

The second command stops the throwaway PostgreSQL. The container installs Linux packages into the working tree's
`node_modules`; on macOS or Windows, run `npm ci` again afterwards. The round trip leaves its results in
`tools/proj-roundtrip/out` (`summary.md` first) and the regenerated files in the working tree. It writes as
`HOST_UID:HOST_GID`, so they stay yours.

The first run builds the image (PROJ's `ghcr.io/osgeo/proj` image, plus Node, Python, pyproj built on that image's
PROJ, sqlite3 and CMake). Without
Docker, on a 28-core machine, a whole run took about 4 minutes, plus 3 for importing EPSG scripts into PROJ's data; a
small CI runner takes longer.

## Checking a new EPSG release

1. Download the PostgreSQL scripts from https://epsg.org/download-dataset.html (it needs an account), and put the zip
   in `tools/proj-roundtrip/input`.
2. Run the round trip with `EPSG_ZIP` naming it:

   ```bash
   EPSG_ZIP=EPSG-v13_109-PostgreSQL.zip HOST_UID=$(id -u) HOST_GID=$(id -g) \
     docker compose -f tools/proj-roundtrip/compose.yaml run --build --rm roundtrip
   ```

3. Read `out/summary.md`. New CRS that land more than 1 cm from PROJ, and known misses that got worse, are listed
   there and fail the round trip, as do CRS that stop being supported, known misses that got better or fixed, and
   listed CRS that PROJ no longer places (because EPSG deprecated them, for example).
4. If the result is right, run it again with `MISSES=write` to bring `known-misses.json` and `KNOWN_ISSUES.md` up to
   date. Then commit the scripts, the mappings, the known misses and `KNOWN_ISSUES.md` together. The fixture stays in
   `out`, with the results.

## Options

Set them in the environment of the `docker compose` command.

| variable | default | |
|---|---|---|
| `EPSG_ZIP` | none | zip of EPSG's PostgreSQL scripts, in `EPSG_DIR` |
| `EPSG_DIR` | `./input` | folder holding the zip, relative to `compose.yaml` |
| `PROJ_EPSG` | `auto` | `import`: PROJ reads the same scripts, and the round trip stops if PROJ rejects them; `as-is`: PROJ's data as it is at `PROJ_DATA_REF`; `auto`: `import` when the scripts are newer than PROJ's data, otherwise `as-is`, and `as-is` too when PROJ rejects the import |
| `PROJ_VERSION` | `9.9.0` | PROJ release, as tagged on `ghcr.io/osgeo/proj` |
| `PROJ_DATA_REF` | `4f49290…` | PROJ commit, branch or tag whose `data/sql` and `build_db.py` are used; `master` for PROJ's latest |
| `PROJ4JS_VERSION` | `package-lock.json`'s | proj4js version the tests and the report use, for example `latest`, or an npm spec such as `github:proj4js/proj4js#main` |
| `MISSES` | `keep` | `write` rewrites `known-misses.json` after the first comparison, then compares again, and replaces `KNOWN_ISSUES.md` with the `issues` step's output; `regressions` fails only on new misses and known misses that got worse, and reports the rest, for a proj4js other than the one the known misses are measured with |
| `NODE_VERSION` | `24` | Node image the image takes Node from; 24 as in the repository's workflows (see below) |

`PROJ_VERSION` and `PROJ_DATA_REF` are build arguments, so the next run with `--build` rebuilds the image when they
change. PROJ reads a database built from newer data as long as its layout's major version is the same.

`auto` doesn't import an EPSG version older than the one at `PROJ_DATA_REF`: PROJ's own additions can refer to newer
EPSG records, and PROJ's validation then fails (v13.103 into the default `PROJ_DATA_REF` does). It holds the library
to PROJ's newer data instead, so CRS added to EPSG since show as not supported. To hold
an older version to PROJ's data of its time, set `PROJ_DATA_REF` to a PROJ commit from then.

The compressed mappings depend on the Node version that generates them: the encoder leaves out code points that
Node's Unicode tables call unassigned, and each Node major version can know a newer Unicode (Node 20 has 16.0, Node 24
has 17.0). Decoding doesn't depend on it, and the uncompressed mappings come out the same. When only the compressed
files change, the summary says so; mappings generated with another Node then differ in encoding only.

## Other proj4js and geotiff.js versions

The known misses are measured with the proj4js in `package-lock.json`. To hold the library to the same placements with
another proj4js, run only the `deps` and `test` steps on an earlier run's fixture. They need only Node:

```bash
MISSES=regressions PROJ4JS_VERSION=latest FIXTURE=tools/proj-roundtrip/out/fixture.json OUT=/tmp/proj4js-latest \
  bash tools/proj-roundtrip/roundtrip.sh deps test
```

The workflow does that after each round trip, and weekly, with npm's latest proj4js and proj4js's main branch; main is
reported without failing the run. [COMPATIBILITY.md](../../COMPATIBILITY.md) has the older proj4js releases, measured
this way. The geotiff.js workflow (`.github/workflows/geotiff-js.yml`) runs the geotiff.js test with geotiff.js 2.1.0
and npm's latest release.

## When PROJ can't take an EPSG version in

PROJ checks the EPSG data it imports, and a new EPSG release can fail those checks until PROJ adapts to it. EPSG
v13.109 did: it added the Helmert transformation EPSG:26016 under the same name as the concatenated operation
EPSG:12172, `ITRF2020 to ETRS89-CHE [CHTRS95] (1)`. Both were current, and PROJ requires current operations to have
different names. EPSG v13.111 renamed EPSG:26016 `(2)` (change request 2026.235, from a PROJ contributor), and PROJ's
`build_db.py` imports it. PROJ's development data (the default `PROJ_DATA_REF`) and its 9.9.1 release candidate
have v13.108; PROJ 9.9.0, the latest release, ships v13.102.

When the import fails and `PROJ_EPSG=auto`, the round trip holds the library to PROJ's own data instead, and goes
on. The `projdb` step says so, the summary shows PROJ's error, a GitHub Actions run shows a warning, and
`KNOWN_ISSUES.md` names both EPSG versions. CRSs added to EPSG after PROJ's version get no datum shift (PROJ can't be
asked about them; the `generate` step warns about each) and aren't measured, and one EPSG has
changed since is measured against PROJ's older definition. `PROJ_EPSG=import` stops at the error instead. Once PROJ's
maintainers have committed the version to PROJ's data, setting `PROJ_DATA_REF` to that commit compares the same
version again.

On `master`, `src/sql/EPSG` holds the EPSG version PROJ's data has (`PROJ_DATA_REF`), so the round trip compares the
library and PROJ on the same EPSG data and this doesn't happen there. A newer EPSG version waits on the `epsg-next`
branch until PROJ's maintainers take it in (there the round trip imports it, and falls back as above when PROJ's
checks refuse it); then `PROJ_DATA_REF` moves to PROJ's commit that has it,
and the version goes to `master`. `epsg-next` takes `master` in with a merge; its round trip then writes its own
`KNOWN_ISSUES.md`, tested-with block and badges (`MISSES=write`), which say which EPSG version PROJ read, and that it
fell back when it did.

## Without Docker

`roundtrip.sh` runs anywhere with Node and npm, PROJ's command-line tools, Python 3 with pyproj, sqlite3, CMake and
unzip, and a PostgreSQL server it may create a schema in. The header of `roundtrip.sh` lists its environment variables. For
example:

```bash
PROJ_SRC=/path/to/PROJ PROJ_BIN=/path/to/proj/bin PGHOST=localhost PGUSER=me tools/proj-roundtrip/roundtrip.sh
```

The steps can also be run one at a time, for example `roundtrip.sh projdb fixture report`.

`PYPROJ_PYTHON` names the Python that has pyproj, if it isn't `python3`. A pyproj from PyPI brings a PROJ of its own, so
build pyproj on the PROJ in `PROJ_BIN` instead:

```bash
PROJ_DIR=/path/to/proj pip install --no-binary pyproj pyproj
```

## In CI

`.github/workflows/proj-roundtrip.yml` runs the round trip on a push to master or a pull request that changes the EPSG
scripts, the generator, the library, the dependencies or these tools, and on demand with the options above. The summary
shows on the run's page, and the results and regenerated files are kept as an artifact.

The EPSG dataset is owned by IOGP and used under its terms of use (https://epsg.org/terms-of-use.html).
