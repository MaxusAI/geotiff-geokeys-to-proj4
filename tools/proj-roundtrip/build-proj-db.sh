#!/usr/bin/env bash
# Builds PROJ's proj.db the way PROJ's own build does: the files of PROJ's data/sql, concatenated in the order of
# data/sql_filelist.cmake, run through sqlite3.
#
# With --import, it first imports EPSG's PostgreSQL scripts with PROJ's scripts/build_db.py, as PROJ's maintainers do
# for each EPSG release, and records the EPSG version in metadata.sql. So PROJ reads the same EPSG version as the
# library, even before PROJ has taken that version in. After an import it also builds the database with PROJ's extra
# validation (consistency triggers before the data, then final_consistency_checks.sql), as PROJ's build does whenever
# data/sql has changed, and stops if that fails.
#
# Usage: build-proj-db.sh [--import <folder with PostgreSQL_Table_Script.sql and PostgreSQL_Data_Script.sql>] \
#          <PROJ source with data/sql, data/sql_filelist.cmake and scripts/build_db.py> <output folder>
#
# The output folder ends up holding proj.db only, with no grids, to be used as PROJ_DATA. build_db.log there has
# build_db.py's output (it lists the EPSG operations PROJ doesn't import).
#
# Exit status: 3 when PROJ's validation rejects the imported data (PROJ hasn't adapted to that EPSG version yet), 1 for
# any other failure. A failed build leaves no proj.db behind.
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
epsg=""

if [ "${1:-}" = "--import" ]; then
  epsg="$(cd "${2:?folder with the EPSG scripts}" && pwd)"
  shift 2
fi

src="$(cd "${1:?PROJ source folder}" && pwd)"
out="$(mkdir -p "${2:?output folder}" && cd "$2" && pwd)"
# An earlier build's database must not outlive a failed one
rm -f "$out/proj.db"
ref="$(cat "$src/REF" 2>/dev/null || echo unknown)"
[[ "$ref" =~ ^[0-9a-f]{40}$ ]] && ref="${ref:0:7}"
label="$ref"

work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
mkdir -p "$work/data" "$work/scripts"
cp -r "$src/data/sql" "$work/data/sql"
cp "$src/data/sql_filelist.cmake" "$work/data/"

# Builds a database from the work copy: $1 is PROJ_DB_EXTRA_VALIDATION (ON or OFF), $2 the database file
build() {
  rm -f "$2"
  cmake -DLIST="$work/data/sql_filelist.cmake" -DPROJ_DB_EXTRA_VALIDATION="$1" -P "$here/sql-files.cmake" \
    2>&1 >/dev/null |
    while read -r file; do cat "$file" || exit 1; done |
    sed "s|\${PROJ_VERSION}|$label|" |
    sqlite3 -bail "$2"
}

if [ -n "$epsg" ]; then
  info="$("$here/epsg-version.sh" "$epsg/PostgreSQL_Data_Script.sql")"
  read -r version date <<<"$info"
  echo "Importing EPSG v$version ($date) into PROJ's data at $ref with PROJ's build_db.py"
  cp "$src/scripts/build_db.py" "$work/scripts/"
  cp "$epsg/PostgreSQL_Table_Script.sql" "$epsg/PostgreSQL_Data_Script.sql" "$work/scripts/"

  if ! (cd "$work/scripts" && python3 build_db.py >"$out/build_db.log" 2>&1); then
    tail -20 "$out/build_db.log" >&2
    echo "build_db.py failed (log: $out/build_db.log)" >&2
    exit 1
  fi

  sed -i -E "s/('EPSG\.VERSION', *)'[^']*'/\1'v$version'/; s/('EPSG\.DATE', *)'[^']*'/\1'$date'/" \
    "$work/data/sql/metadata.sql"
  label="$ref with EPSG v$version imported"

  echo "Checking the imported data with PROJ's extra validation"
  if ! build ON "$work/validation.db"; then
    echo "PROJ's validation rejects EPSG v$version imported into PROJ's data at $ref (error above)" >&2
    exit 3
  fi
fi

build OFF "$out/proj.db.new"
mv "$out/proj.db.new" "$out/proj.db"
echo "proj.db: $label; EPSG $(sqlite3 -readonly "$out/proj.db" "SELECT value FROM metadata WHERE key = 'EPSG.VERSION'")"
