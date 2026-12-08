# Prints PROJ's data/sql files in the order PROJ's own build concatenates them into proj.db
# (data/generate_proj_db.cmake), one per line, on stderr.
#
# Usage: cmake -DLIST=<PROJ source>/data/sql_filelist.cmake -DPROJ_DB_EXTRA_VALIDATION=<ON|OFF> -P sql-files.cmake
include("${LIST}")

foreach(SQL_FILE ${SQL_FILES})
  message("${SQL_FILE}")
endforeach()
