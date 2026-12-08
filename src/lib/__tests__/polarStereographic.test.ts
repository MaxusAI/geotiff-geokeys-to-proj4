// Polar Stereographic (variant C) against the worked example in EPSG's own record of the method (9830): for EPSG:2985,
// Petrels 1972 / Terre Adelie Polar Stereographic, latitude 66°36'18.820"S, longitude 140°04'17.040"E is
// E = 303169.52 m, N = 244055.72 m.

import proj4 from "proj4";
import { expect, test } from "vitest";
import { toProj4 } from "@/lib/toProj4";

test("Polar Stereographic (variant C) matches EPSG's worked example", () => {
  // On the CRS's own ellipsoid, without a datum shift, as in the example
  const crs = toProj4({ ProjectedCSTypeGeoKey: 2985 }).proj4.replace(/ \+towgs84=\S+/, "");
  const lon = 140 + 4 / 60 + 17.04 / 3600;
  const lat = -(66 + 36 / 60 + 18.82 / 3600);
  const [e, n] = proj4("+proj=longlat +ellps=intl +no_defs", crs).forward([lon, lat]);

  expect(e).toBeCloseTo(303169.52, 2);
  expect(n).toBeCloseTo(244055.72, 2);
});
