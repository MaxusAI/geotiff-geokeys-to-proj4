-- The requests for ask-proj.py, from PROJ's proj.db: every EPSG geodetic and projected CRS, and each EPSG datum at its
-- first geographic 2D CRS (else 3D, else geocentric). The target is WGS 84 in the CRS's dimension.
WITH g AS (
  SELECT code, datum_code AS datum, deprecated, type,
    CASE type WHEN 'geographic 3D' THEN 4979 WHEN 'geocentric' THEN 4978 ELSE 4326 END AS target
  FROM geodetic_crs WHERE auth_name = 'EPSG' AND datum_auth_name = 'EPSG'
)
SELECT 'crs', code, code, target, datum FROM g
UNION ALL
SELECT 'crs', p.code, p.code, 4326, g.datum FROM projected_crs p
  JOIN g ON p.geodetic_crs_auth_name = 'EPSG' AND g.code = p.geodetic_crs_code WHERE p.auth_name = 'EPSG'
UNION ALL
SELECT 'datum', datum, code, target, datum FROM (
  SELECT *, ROW_NUMBER() OVER (PARTITION BY datum ORDER BY
    CASE type WHEN 'geographic 2D' THEN 0 WHEN 'geographic 3D' THEN 1 ELSE 2 END, deprecated, code) AS r FROM g
) WHERE r = 1;
