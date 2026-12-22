#!/usr/bin/env bash
# The PROJ round trip of geotiff-geokeys-to-proj4, from EPSG's PostgreSQL scripts to a verdict (see README.md):
#
#   epsg      the EPSG scripts: those in src/sql/EPSG, or those in EPSG_ZIP, which replace them
#   deps      npm ci, then proj4js at PROJ4JS_VERSION if that is set
#   projdb    PROJ's proj.db: from the same scripts imported with PROJ's build_db.py when they are newer than PROJ's
#             data (PROJ_EPSG=auto, the default), otherwise from PROJ's data as it is, as also when PROJ rejects the
#             import
#   shifts    which datum shift PROJ uses for each CRS, asked from that proj.db (tools/ask-proj), into OUT/answers.jsonl
#   generate  the mappings, from the scripts imported into PostgreSQL and PROJ's answers (npm run gen:lib)
#   fixture   where PROJ places every current EPSG projected and 2D geographic CRS (build-fixture.ts)
#   report    how far the library lands from PROJ through proj4js (report.ts), and how PROJ itself reads the
#             library's proj4 strings (proj-reads.ts)
#   test      the placements against known-misses.json (a new miss, a CRS that stops being supported, a known miss
#             that got worse, better or fixed, and a listed one PROJ no longer places fail), and npm test; with
#             MISSES=write, the known misses are then rewritten and compared again
#   issues    why each CRS that misses does, asking PROJ about it (known-issues.ts), into OUT/KNOWN_ISSUES.md, which
#             KNOWN_ISSUES.md has to match; and the versions the run used (tested-with.ts), which COMPATIBILITY.md's
#             tested-with block and the README's badges have to match; MISSES=write replaces all three
#
# It runs in the container of compose.yaml, or anywhere with the same tools: Node and npm, PROJ's command-line tools,
# python3 with pyproj, sqlite3, cmake, unzip, and a PostgreSQL server it may create a schema in.
#
# Environment:
#   EPSG_ZIP         zip of the PostgreSQL scripts from https://epsg.org/download-dataset.html: a path, or a name in
#                    EPSG_INPUT (default: none, so the scripts in src/sql/EPSG are used)
#   PROJ_SRC         PROJ source holding data/sql, data/sql_filelist.cmake and scripts/build_db.py, and a REF file
#                    naming the commit (the container has it in /opt/proj-src)
#   PROJ_EPSG        auto (default: import scripts newer than PROJ's data, otherwise as-is, or as-is after PROJ rejects
#                    the import), import (fails if PROJ rejects it) or as-is
#   PROJ_BIN         folder of PROJ's projinfo, cs2cs and proj, when they aren't on PATH
#   PYPROJ_PYTHON    Python with pyproj, which the shifts step runs (default: python3); best built on the same PROJ
#   ASK_PROJ_JOBS    processes the shifts step asks PROJ with (default: one per CPU)
#   PROJ4JS_VERSION  proj4js version to test with, for example latest, or an npm spec such as
#                    github:proj4js/proj4js#main (default: the one in package-lock.json)
#   MISSES           keep (default), write, or regressions: fail only on new misses and known misses that got worse,
#                    and report the rest, for a proj4js other than the one the known misses were measured with
#   ROUNDTRIP_WARNINGS  set (to anything) to also print a fallback to PROJ's own data as a GitHub Actions warning
#   PGHOST, PGPORT, PGUSER, PGDATABASE, PGPASSWORD
#                    the PostgreSQL server; the schema SCHEMA (default proj_roundtrip) is dropped and created again
#   OUT              results folder (default: tools/proj-roundtrip/out)
#   FIXTURE          PROJ's placements (default: OUT/fixture.json); the fixture step writes it, and report (which test
#                    and issues run first when it isn't a step of this run) reads it
#
# Usage: roundtrip.sh [step ...]   (default: every step, in the order above)
#
# Results: OUT/summary.md, and each step's output beside it, with the fixture. The regenerated files (src/sql/EPSG,
# src/lib/mappings and, with MISSES=write, the known misses and KNOWN_ISSUES.md) are left in the working tree, to be
# reviewed and committed.
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
repo="$(cd "$here/../.." && pwd)"
out="$(mkdir -p "${OUT:-$here/out}" && cd "${OUT:-$here/out}" && pwd)"
epsg_dir="$repo/src/sql/EPSG"
export FIXTURE="${FIXTURE:-$out/fixture.json}"
cd "$repo"

[ $# -gt 0 ] || set -- epsg deps projdb shifts generate fixture report test issues
export PROJ_DATA="$out/proj-db" PROJ_NETWORK=OFF

step_epsg() {
  if [ -n "${EPSG_ZIP:-}" ]; then
    local zip="$EPSG_ZIP"
    [ -f "$zip" ] || zip="${EPSG_INPUT:-.}/$EPSG_ZIP"
    echo "Replacing the scripts in src/sql/EPSG with those in $(basename "$zip")"
    unzip -o -j -q "$zip" '*PostgreSQL_*' -d "$epsg_dir"
  fi

  for name in Table Data FKey; do
    if [ ! -f "$epsg_dir/PostgreSQL_${name}_Script.sql" ]; then
      echo "No PostgreSQL_${name}_Script.sql in $epsg_dir" >&2
      return 1
    fi
  done

  local version
  version="$("$here/epsg-version.sh" "$epsg_dir/PostgreSQL_Data_Script.sql")"
  echo "EPSG scripts: v${version/ / of }"
}

step_deps() {
  npm ci --no-audit --no-fund

  if [ -n "${PROJ4JS_VERSION:-}" ]; then
    # A version or tag, or a spec of its own (a git URL, a tarball)
    case "$PROJ4JS_VERSION" in
      *:* | */*) npm install --no-save --no-audit --no-fund "$PROJ4JS_VERSION" ;;
      *) npm install --no-save --no-audit --no-fund "proj4@$PROJ4JS_VERSION" ;;
    esac
  fi

  echo "proj4js $(node -p 'require("proj4/package.json").version')," \
    "Node $(node --version) (Unicode $(node -p process.versions.unicode))"
}

step_generate() {
  local args=(--answers "$out/answers.jsonl")
  args+=(--host "${PGHOST:-localhost}" --port "${PGPORT:-5432}" --user "${PGUSER:-postgres}")
  args+=(--database "${PGDATABASE:-postgres}" --schema "${SCHEMA:-proj_roundtrip}")

  if [ -n "${PGPASSWORD:-}" ]; then
    args+=(--password "$PGPASSWORD")
  fi

  npm run gen:lib -- "${args[@]}"
}

step_projdb() {
  local src="${PROJ_SRC:?set PROJ_SRC}" mode="${PROJ_EPSG:-auto}" ours theirs auto=0 note rc=0
  ours="$("$here/epsg-version.sh" "$epsg_dir/PostgreSQL_Data_Script.sql" | cut -d' ' -f1)"
  theirs="$(sed -nE "s/.*'EPSG\.VERSION', *'v?([^']*)'.*/\1/p" "$src/data/sql/metadata.sql")"
  echo "EPSG v$ours in the library's scripts, v$theirs in PROJ's data at $(cat "$src/REF" 2>/dev/null || echo "$src")"

  if [ "$mode" = auto ]; then
    # Import only a newer version: PROJ's own additions can refer to EPSG records an older version lacks
    if [ "$ours" != "$theirs" ] && [ "$(printf '%s\n' "$ours" "$theirs" | sort -V | tail -1)" = "$ours" ]; then
      mode=import
      auto=1
    else
      mode=as-is
    fi
    echo "PROJ_EPSG=auto: $mode"
  fi

  case "$mode" in
    import)
      "$here/build-proj-db.sh" --import "$epsg_dir" "$src" "$out/proj-db" || rc=$?
      [ "$rc" -ne 0 ] || return 0
      # Only PROJ's validation rejecting the data (status 3) falls back, and only in auto mode
      [ "$rc" -eq 3 ] && [ "$auto" -eq 1 ] || return "$rc"
      # PROJ's checks can reject an EPSG release until PROJ adapts to it (v13.109: two current operations share a
      # name), so the library is held to PROJ's own data instead, and KNOWN_ISSUES.md names both versions. The
      # rejected import's log is kept apart, so that build_db.log never describes a database that wasn't built.
      mv -f "$out/proj-db/build_db.log" "$out/proj-db/build_db.rejected.log"
      note="PROJ can't take EPSG v$ours in (above), so the library is held to PROJ's own data, EPSG v$theirs:"
      note+=" CRSs added to EPSG since aren't measured"
      echo "$note"
      [ -z "${ROUNDTRIP_WARNINGS:-}" ] || echo "::warning title=PROJ round trip::$note"
      "$here/build-proj-db.sh" "$src" "$out/proj-db"
      ;;
    as-is) "$here/build-proj-db.sh" "$src" "$out/proj-db" ;;
    *) echo "PROJ_EPSG must be auto, import or as-is" >&2 && return 1 ;;
  esac
}

step_shifts() {
  local jobs=()
  [ -z "${ASK_PROJ_JOBS:-}" ] || jobs=(--jobs "$ASK_PROJ_JOBS")
  "${PYPROJ_PYTHON:-python3}" "$repo/tools/ask-proj/ask-proj.py" "$out/proj-db/proj.db" "$out/answers.jsonl" \
    ${jobs[@]+"${jobs[@]}"}
}

step_fixture() {
  # The fixture of an earlier run, if any, is kept to compare with
  local before="$out/fixture.before.json" earlier=0

  if [ -f "$FIXTURE" ]; then
    mv -f "$FIXTURE" "$before"
    earlier=1
  fi

  if ! npx tsx "$here/build-fixture.ts" "$FIXTURE"; then
    # Put the earlier fixture back, so that report and test still have one
    [ "$earlier" -eq 0 ] || mv -f "$before" "$FIXTURE"
    return 1
  fi

  if [ "$earlier" -eq 0 ]; then
    node -e 'const f = require(process.argv[1]); console.log(`Fixture: EPSG ${f.epsg}; ${f.rows.length} CRSs placed`)' \
      "$FIXTURE"
    return
  fi

  node - "$before" "$FIXTURE" <<'EOF'
const [a, b] = process.argv.slice(2).map((f) => require(require("node:path").resolve(f)));
const rows = (fixture) => new Map(fixture.rows.map((r) => [r[0], JSON.stringify(r)]));
const [before, after] = [rows(a), rows(b)];
const added = [...after.keys()].filter((c) => !before.has(c));
const gone = [...before.keys()].filter((c) => !after.has(c));
const moved = [...after.keys()].filter((c) => before.has(c) && before.get(c) !== after.get(c));
const list = (codes) => codes.slice(0, 20).map((c) => `EPSG:${c}`).join(", ") + (codes.length > 20 ? ", ..." : "");
console.log(`Fixture: EPSG ${a.epsg} before, ${b.epsg} now; ${after.size} CRSs placed: ${added.length} added,`,
  `${gone.length} gone, ${moved.length} placed differently`);
if (moved.length) console.log(`Placed differently: ${list(moved)}`);
if (gone.length) console.log(`Gone: ${list(gone)}`);
EOF
}

step_report() {
  npx tsx "$here/report.ts" --json "$out/placements.json"
  echo
  npx tsx "$here/proj-reads.ts" --json "$out/proj-reads.json"
}

# Compares the placements with the known misses as they stand: new misses (a CRS that stops being supported is one),
# misses that got worse or better (an unsupported one that is supported now but more than 1 cm off is better), fixed
# ones still listed, and listed ones PROJ no longer places. Any of them fails, until MISSES=write brings the list up
# to date.
compare_misses() {
  node - "$out/placements.json" "$here/known-misses.json" <<'EOF'
const [placements, misses] = process.argv.slice(2).map((f) => require(require("node:path").resolve(f)));
const bands = ["≤ 1 cm", "1 cm to 5 m", "5 to 100 m", "> 100 m", "fails", "not supported"];
const list = (codes) =>
  codes.length === 0
    ? "none"
    : codes.slice(0, 20).map((c) => `EPSG:${c} ${placements[c].band}`).join(", ") + (codes.length > 20 ? ", ..." : "");
const entries = Object.entries(placements);
const unsupported = entries.filter(([, p]) => p.band === "not supported").length;
const missed = entries.filter(([c, p]) => p.band !== bands[0] && !(c in misses)).map(([c]) => c);
const rank = (band) => bands.indexOf(band);
const worse = entries.filter(([c, p]) => c in misses && rank(p.band) > rank(misses[c])).map(([c]) => c);
const fixed = Object.keys(misses).filter((c) => placements[c]?.band === bands[0]);
// Better but still more than 1 cm off: listed again, so that sliding back fails ("not supported" ranks last)
const better = Object.keys(misses).filter(
  (c) => placements[c] && placements[c].band !== bands[0] && rank(placements[c].band) < rank(misses[c]),
);
const gone = Object.keys(misses).filter((c) => !(c in placements));
console.log(`New misses (${missed.length}): ${list(missed)}`);
console.log(`Known misses that got worse (${worse.length}): ${list(worse)}`);
console.log(`Known misses now within 1 cm (${fixed.length}): ${list(fixed)}`);
console.log(`Known misses that got better but are still more than 1 cm off (${better.length}): ${list(better)}`);
const goneList = gone.slice(0, 20).map((c) => `EPSG:${c}`).join(", ") + (gone.length > 20 ? ", ..." : "");
console.log(`Listed but no longer placed by PROJ (${gone.length}): ${gone.length ? goneList : "none"}`);
console.log(`Not supported by the library: ${unsupported}`);
// MISSES=regressions: only what got worse fails; a proj4js that does better than the one measured is reported
process.exitCode =
  process.env.MISSES === "regressions"
    ? missed.length || worse.length ? 1 : 0
    : missed.length || worse.length || better.length || fixed.length || gone.length ? 1 : 0;
EOF
}

step_test() {
  local rc=0 misses=0

  # This run's placements: an earlier run's would be stale
  [ -n "${status[report]:-}" ] || npx tsx "$here/report.ts" --json "$out/placements.json" >/dev/null
  compare_misses >"$out/misses.txt" || misses=$?
  cat "$out/misses.txt"
  npx vitest run || rc=$?

  if [ "${MISSES:-keep}" = "write" ]; then
    echo "Against the known misses as committed: $([ "$misses" -eq 0 ] && echo passed || echo failed)"
    npx tsx "$here/report.ts" --write
    misses=0
    compare_misses >"$out/misses.txt" || misses=$?
    cat "$out/misses.txt"
  fi

  if [ "$misses" -ne 0 ] && [ "${MISSES:-keep}" = "regressions" ]; then
    echo "proj4js $(node -p 'require("proj4/package.json").version') places CRSs worse than the known misses (see above)"
  elif [ "$misses" -ne 0 ]; then
    echo "The known misses are out of date: the round trip fails (see above)"
  fi
  [ "$rc" -ne 0 ] || rc=$misses
  return "$rc"
}

# Explains each miss: what PROJ does there, and so what a user can do (needs PROJ, as the fixture step does). Then
# KNOWN_ISSUES.md has to match, until MISSES=write replaces it.
step_issues() {
  # This run's placements and PROJ's reading of the library's strings: an earlier run's would be stale
  if [ -z "${status[report]:-}" ]; then
    npx tsx "$here/report.ts" --json "$out/placements.json" >/dev/null
    npx tsx "$here/proj-reads.ts" --json "$out/proj-reads.json" >/dev/null
  fi

  local rc=0
  npx tsx "$here/known-issues.ts" "$out/placements.json" "$out/proj-reads.json" "$out/KNOWN_ISSUES.md"

  if [ "${MISSES:-keep}" = "write" ]; then
    cp "$out/KNOWN_ISSUES.md" "$repo/KNOWN_ISSUES.md"
    echo "KNOWN_ISSUES.md written"
  elif cmp -s "$out/KNOWN_ISSUES.md" "$repo/KNOWN_ISSUES.md"; then
    echo "KNOWN_ISSUES.md is up to date"
  else
    echo "KNOWN_ISSUES.md is out of date: the round trip fails; MISSES=write replaces it with $out/KNOWN_ISSUES.md"
    rc=1
  fi

  # The versions this run held the library to PROJ with: COMPATIBILITY.md's tested-with block and the README's badges
  local write=()
  [ "${MISSES:-keep}" != "write" ] || write=(--write)
  npx tsx "$here/tested-with.ts" "$out/placements.json" "$out/tested-with.md" "$repo/COMPATIBILITY.md" \
    "$repo/README.md" ${write[@]+"${write[@]}"} || rc=1
  return "$rc"
}

# Writes a section of the summary: a step's output file, filtered by a command
section() {
  local title="$1" file="$out/$2.txt" step="$2"
  shift 2
  # Only steps of this run: files from an earlier run stay in OUT
  [ "$step" != misses ] || step=test
  [ -n "${status[$step]:-}" ] && [ -s "$file" ] || return 0
  printf '\n## %s\n\n```text\n' "$title"
  # Without colour codes, which some tools print even without a terminal
  sed 's/\x1b\[[0-9;]*m//g' "$file" | "$@" || true
  printf '```\n'
}

summary() {
  {
    echo "# PROJ round trip"
    echo
    echo "| step | result |"
    echo "|---|---|"
    for step in "$@"; do
      echo "| $step | ${status[$step]:-not run} |"
    done
    section "EPSG scripts" epsg tail -1
    section "proj4js" deps tail -1
    section "proj.db" projdb grep -E "^(EPSG v|PROJ_EPSG|Importing|proj\.db:|PROJ's validation|PROJ can't|build_db\.py)|rror"
    section "PROJ's datum shifts" shifts grep -E '^(PROJ [0-9]|Answers:)|rror'
    section "PROJ's placements" fixture grep -E '^(Fixture:|Placed differently:|Gone:|[0-9]+ codes listed)'
    section "Through proj4js, and PROJ reading the library's strings" report cat
    section "Against the known misses" misses cat
    section "Tests" test grep -E '^ *(Test Files|Tests)|^Against|^The known misses|places CRSs worse|FAIL|✗|×'
    section "Why the misses miss" issues cat
    if git rev-parse --git-dir >/dev/null 2>&1; then
      printf '\n## Changed files\n\n```text\n'
      git status --porcelain -- src tools/proj-roundtrip/known-misses.json KNOWN_ISSUES.md | head -60
      printf '```\n'
      if [ -n "$(git status --porcelain -- src/lib/mappings/compressed)" ] &&
        [ -z "$(git status --porcelain -- src/lib/mappings/uncompressed)" ]; then
        printf '\nThe uncompressed mappings are unchanged, so the compressed ones differ only in their encoding: the\n'
        printf "encoder's symbols depend on the Unicode version of the Node that ran it (here %s).\n" \
          "$(node -p process.versions.unicode)"
      fi
    fi
  } >"$out/summary.md"
  echo "Summary: $out/summary.md"
}

declare -A status
failed=0

for step in "$@"; do
  type "step_$step" >/dev/null 2>&1 || { echo "Unknown step: $step" >&2 && exit 2; }
  printf '\n== %s\n' "$step"

  # Each step in a subshell of its own with errexit on (bash ignores it in a function run as a condition)
  set +e
  (set -e; "step_$step") 2>&1 | tee "$out/$step.txt"
  rc=${PIPESTATUS[0]}
  set -e

  if [ "$rc" -eq 0 ]; then
    status[$step]=ok
  else
    status[$step]="failed ($rc)"
    failed=1
    # Later steps need this one's result
    break
  fi
done

summary "$@"
exit $failed
