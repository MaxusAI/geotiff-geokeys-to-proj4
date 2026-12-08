#!/usr/bin/env bash
# Prints the newest version in an EPSG PostgreSQL data script's version history, and its date: "13.108 2026-11-30".
#
# Usage: epsg-version.sh <PostgreSQL_Data_Script.sql>
set -euo pipefail

grep '^INSERT INTO epsg_versionhistory ' "${1:?PostgreSQL_Data_Script.sql}" |
  sed -E "s/.* VALUES \([0-9]+, '([0-9-]+)', '([^']+)'.*/\2 \1/" |
  sort -V | tail -1
