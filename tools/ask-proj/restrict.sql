-- Run on a copy of proj.db: removes the Helmert-like transformations a "+towgs84" can't express (it can express
-- geocentric translations, Position Vector, Coordinate Frame and Molodensky-Badekas Helmerts, and longitude
-- rotations), the other non-grid methods below (offsets, similarity, affine, velocities), and the concatenated operations with a removed
-- step, so that PROJ's choice is its best among the rest. Grid transformations and a few others stay: PROJ leaves
-- out a grid one whose grid file is missing, and ask-proj calls any other unexpressible.
DELETE FROM helmert_transformation_table
  WHERE method_code NOT IN ('9603', '1031', '1035', '9606', '1033', '1037', '9607', '1032', '1038',
                            '9636', '1034', '1039', '1063', '1061', '1062');
DELETE FROM other_transformation WHERE method_code IN ('9618', '9619', '9621', '9624', '1143');
DELETE FROM concatenated_operation WHERE EXISTS (
  SELECT 1 FROM concatenated_operation_step s
  WHERE s.operation_auth_name = concatenated_operation.auth_name AND s.operation_code = concatenated_operation.code
    AND NOT EXISTS (SELECT 1 FROM coordinate_operation_with_conversion_view v
                    WHERE v.auth_name = s.step_auth_name AND v.code = s.step_code));
DELETE FROM concatenated_operation_step WHERE NOT EXISTS (
  SELECT 1 FROM concatenated_operation c WHERE c.auth_name = operation_auth_name AND c.code = operation_code);
