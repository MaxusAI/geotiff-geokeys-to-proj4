/**
 * Represents a user-defined value
 */
export const USER_DEFINED = 32767;

/** Decimal places of the numbers in the output Proj4 string. The mappings are rounded the same way (`roundProj4()`). */
export const PROJ4_DECIMALS = 12;

/** Order in which tokens should be written to final string to make it look nice */
export const KEYS_ORDER = [
  "proj",
  "lat_0",
  "lon_0",
  "lat_1",
  "lat_ts",
  "lon_1",
  "lat_2",
  "lon_2",
  "azi",
  "k_0",
  "x_0",
  "y_0",
  "ellps",
  "a",
  "b",
  "rf",
  "pm",
  "towgs84",
  "approx",
].map((v) => "+" + v);
