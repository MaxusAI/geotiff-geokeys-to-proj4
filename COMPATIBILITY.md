# Compatibility

Which versions of proj4js, geotiff.js and the EPSG dataset this library is tested with, and what changes with others.
The library itself imports neither proj4js nor geotiff.js: it takes the geokeys you read and returns a Proj4 string, so
it declares neither as a dependency. [KNOWN_ISSUES.md](KNOWN_ISSUES.md) lists the CRSs that land more than 1 cm from
PROJ with the tested versions.

## Tested versions

The round trip writes this from its last run, and CI fails when it no longer matches:

<!-- tested-with: written by tools/proj-roundtrip from its last run; don't edit it by hand -->

| | Version |
|---|---|
| EPSG dataset, in the mappings | v13.111 |
| PROJ, the reference | 9.9.0, reading EPSG v13.111 (PROJ's data at 4f49290 with EPSG v13.111 imported), with no grid files |
| proj4js | 2.23.0 |
| geotiff.js | 3.0.5 |

With these, 7,282 of the 7,491 current EPSG projected and 2D geographic CRSs PROJ
places land within 1 cm of PROJ, read back as a GeoTIFF is read; [KNOWN_ISSUES.md](KNOWN_ISSUES.md) explains the
other 209.

<!-- /tested-with -->

Beyond those, CI also runs the library with npm's latest proj4js and proj4js's main branch, and the geotiff.js test with
geotiff.js 2.1.0 and npm's latest, weekly. Older proj4js versions put more CRSs more than 1 cm from PROJ
([below](#older-proj4js-versions)); older geotiff.js versions aren't tested, as their writer can't create two of the
test's files.

## Older proj4js versions

The PROJ round trip's known misses ([KNOWN_ISSUES.md](KNOWN_ISSUES.md)) are measured with proj4js 2.23.0. With older
proj4js, on the same placements by PROJ (7,491 CRSs, PROJ 9.9.0 with EPSG v13.108, held to where PROJ reads each point
back; measured on master 107aa53, 11 December 2026):

| proj4js | CRSs within 1 cm of PROJ | More CRSs off than with 2.23.0 |
|---|---|---|
| 2.23.0, and main at eeb627c | 7,282 | none |
| 2.21.0, 2.22.0 | 7,239 | 43: 38 fail (the 32 Colombia urban CRSs, 4 Krovak Modified and 2 Laborde), and 5 others are off (2 Local Orthographic, and one each Cassini, Azimuthal Equidistant and Equidistant Cylindrical) |
| 2.20.9 | 7,166 | 116: as above, plus 72 Lambert Conformal Conic CRSs more than 100 m off, and 1 other |
| 2.16.2, 2.17.0, 2.19.10 | 6,988 | 294: as above, plus 174 Transverse Mercator CRSs 1 cm to 5 m off, 3 Equal Earth CRSs more than 100 m off, and 1 other |
| 2.11.0, 2.12.1, 2.13.2, 2.14.0, 2.15.0 | 7,054 | 228: as 2.16.2 to 2.19.10, without the Lambert Conformal Conic ones, and with 6 Azimuthal Equidistant CRSs more than 100 m off |
| 2.7.5, 2.8.1, 2.9.2, 2.10.0 | 7,054 | 228: as 2.11.0 to 2.15.0, but the 3 Equal Earth CRSs fail |

proj4js 2.23.0 added the projections and variants that the 43 CRSs of the 2.21.0 and 2.22.0 row need: Colombia Urban,
Krovak Modified, Laborde, `+alpha` and `+k` in Orthographic, hyperbolic Cassini-Soldner, Guam's Azimuthal Equidistant
and the ellipsoidal Equidistant Cylindrical. `npm test` fails with every older version: 6 tests (Krovak Modified, Local
Orthographic and Laborde), and a seventh (Azimuthal Equidistant) before 2.16.

## Your PROJ may have an older EPSG dataset

On `master`, the mappings come from the EPSG version that PROJ's maintainers have taken into PROJ's data (v13.108 on
PROJ's development branch, and in PROJ 9.9.1's release candidate of 10 December 2026), so the round trip compares the
library and PROJ on the same EPSG data. A newer EPSG version waits on the `epsg-next` branch until they take it in.
There the round trip imports it into PROJ's data itself, and falls back to PROJ's own data when PROJ's checks refuse it:
they refused v13.109, in which two current operations shared a name, and accept v13.111, in which EPSG renamed one.
v13.111 changes none of the library's strings. Each branch's table above shows the versions it was tested with.

PROJ, and so pyproj, GDAL and QGIS, carries its own copy of the dataset, and a released PROJ can be older: PROJ 9.9.0
ships v13.102, which lacks 1,478 current EPSG CRSs this library knows (EPSG:10878, for example), and pyproj's wheels can
be older still. Where your PROJ lacks a CRS, or has an older definition of it, the library and PROJ can disagree.

To see which version your PROJ has, query its `proj.db`: `SELECT value FROM metadata WHERE key = 'EPSG.VERSION'`. With
pyproj: `pyproj.database.get_database_metadata("EPSG.VERSION")`.

## How this stays current

After each PROJ round trip, and weekly, the round trip's workflow holds the library to the same placements with npm's
latest proj4js and proj4js's main branch, and the geotiff.js workflow runs the geotiff.js test with geotiff.js 2.1.0 and
npm's latest. A version that places CRSs worse than the known misses, or fails the geotiff.js test, fails its run;
proj4js's main shows as a warning instead. [The round trip's
README](tools/proj-roundtrip/README.md#other-proj4js-and-geotiffjs-versions) says how to run another version. The older
proj4js results above were measured once, on master 107aa53 on 11 December 2026. The tested-with block above, and the
README's badges, change only when the round trip passes with other versions.
