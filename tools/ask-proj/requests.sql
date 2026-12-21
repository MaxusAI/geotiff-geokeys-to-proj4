-- The requests for ask-proj, from PROJ's proj.db: every EPSG geodetic and projected CRS, and each EPSG datum at its
-- first geographic 2D CRS (else 3D, else geocentric).
-- Run: sqlite3 -separator $'\t' own/proj.db < requests.sql > requests.tsv (see README-DEV)
SELECT 'crs:' || code, code, CASE type WHEN 'geographic 3D' THEN 4979 WHEN 'geocentric' THEN 4978 ELSE 4326 END
  FROM geodetic_crs WHERE auth_name = 'EPSG'
UNION ALL
SELECT 'crs:' || code, code, 4326 FROM projected_crs WHERE auth_name = 'EPSG';
WITH g AS (
  SELECT datum_code AS d, code, type, ROW_NUMBER() OVER (PARTITION BY datum_code ORDER BY
    CASE type WHEN 'geographic 2D' THEN 0 WHEN 'geographic 3D' THEN 1 ELSE 2 END, deprecated, code) AS r
  FROM geodetic_crs WHERE auth_name = 'EPSG' AND datum_auth_name = 'EPSG'
)
SELECT 'datum:' || d, code, CASE type WHEN 'geographic 3D' THEN 4979 WHEN 'geocentric' THEN 4978 ELSE 4326 END
  FROM g WHERE r = 1;
