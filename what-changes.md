# What changes for which CRS

This page is optional. It shows how far the new shifts move the CRSs, so that you can check them without reading the generated files.

For each CRS, I compared where PROJ and [PR 13](https://github.com/matafokka/geotiff-geokeys-to-proj4/pull/13) (at 060895f) put two points: the centre of its area's bounding box, and a second point halfway between that and the south-west corner. The distance from PROJ changes by more than 1 cm for 2,515 CRSs:

- **2,457 get closer** at both points.
- **50 are now exact at the centre, but further off at the second point.**
- **8 are more than 500 km off** before and after (EPSG:3079, 3167, 3168, 3388, 8441, 26731, 29701, 29874). Something else in their strings is wrong, and this PR doesn't touch it.

The other 4,976 stay where they were, to within 1 cm. 2,908 of them still show up in the diff of `UncompressedCRS.ts`, mostly because they get a `+towgs84=0,0,0`.

**What two points can't show:** a string holds one shift, and this PR takes the one PROJ uses at the centre. Elsewhere in the area, PROJ may use another one or none, so some of the 2,457 are further off there. The README has examples, with the shift to use there, under ["One datum shift per CRS"](https://github.com/MaxusAI/geotiff-geokeys-to-proj4/blob/060895f/README.md#one-datum-shift-per-crs).

## Check a few yourself

Each one opens to the `cs2cs` commands and their results: PROJ's own answer, then the library's string from master and from this PR.

<details>
<summary><b>EPSG:5685</b>, eastern Germany: 192 m off → same as PROJ (had no shift)</summary>

```bash
# DB_REF / 3-degree Gauss-Kruger zone 5 (E-N)
echo 5449572 5720314 | cs2cs -f %.7f "EPSG:5685" EPSG:4326
# PROJ: 51.6150015 14.2700007
echo 5449572 5720314 | cs2cs -f %.7f "proj=tmerc +lat_0=0 +lon_0=15 +k_0=1 +x_0=5500000 +y_0=0 +ellps=bessel +a=6377397.155 +b=6356078.962818189 +pm=0 +no_defs" EPSG:4326
# master: 51.6162922 14.2718479, 192 m off
echo 5449572 5720314 | cs2cs -f %.7f "proj=tmerc +lat_0=0 +lon_0=15 +k_0=1 +x_0=5500000 +y_0=0 +ellps=bessel +a=6377397.155 +b=6356078.962818189 +pm=0 +towgs84=584.9636,107.7175,413.8067,1.1155,0.2824,-3.1384,7.9921999999999995 +no_defs" EPSG:4326
# this PR: 51.6150015 14.2700007, the same place
```

</details>

<details>
<summary><b>EPSG:2039</b>, Israel: 78 m off → same as PROJ (had no shift)</summary>

```bash
# Israel 1993 / Israeli TM Grid
# At the second point
echo 156570 479933 | cs2cs -f %.7f "EPSG:2039" EPSG:4326
# PROJ: 30.4075023 34.5499999
echo 156570 479933 | cs2cs -f %.7f "proj=tmerc +lat_0=31.734393611111 +lon_0=35.204516944444 +k_0=1.0000067 +x_0=219529.584 +y_0=626907.39 +ellps=GRS80 +a=6378137 +b=6356752.314140356 +pm=0 +no_defs" EPSG:4326
# master: 30.4071213 34.5493137, 78 m off
echo 156570 479933 | cs2cs -f %.7f "proj=tmerc +lat_0=31.734393611111 +lon_0=35.204516944444 +k_0=1.0000067 +x_0=219529.584 +y_0=626907.39 +ellps=GRS80 +a=6378137 +b=6356752.314140356 +pm=0 +towgs84=23.772,17.49,17.859,-0.3132,-1.85274,1.6729900000000002,-5.4262 +no_defs" EPSG:4326
# this PR: 30.4075023 34.5499999, the same place
```

</details>

<details>
<summary><b>EPSG:22991</b>, eastern Egypt: 169 m off → same as PROJ (had no shift; the new one is computed, see this PR's third commit)</summary>

```bash
# Egypt 1907 / Blue Belt
echo 297342 730384 | cs2cs -f %.7f "EPSG:22991" EPSG:4326
# PROJ: 26.6649971 34.9749961
echo 297342 730384 | cs2cs -f %.7f "proj=tmerc +lat_0=30 +lon_0=35 +k_0=1 +x_0=300000 +y_0=1100000 +ellps=helmert +a=6378200 +b=6356818.169627891 +pm=0 +no_defs" EPSG:4326
# master: 26.6649008 34.9732994, 169 m off
echo 297342 730384 | cs2cs -f %.7f "proj=tmerc +lat_0=30 +lon_0=35 +k_0=1 +x_0=300000 +y_0=1100000 +ellps=helmert +a=6378200 +b=6356818.169627891 +pm=0 +towgs84=-78.97788341436535,-50.79530152492225,-1.4921914478763938,-1.6037469999999998,0.153612,5.364408,5.33745 +no_defs" EPSG:4326
# this PR: 26.6649971 34.9749961, the same place
```

</details>

<details>
<summary><b>EPSG:20936</b>, southern Africa: at the centre: 34 m off → same as PROJ; at the second point: 4.9 m off → 37 m off</summary>

```bash
# Arc 1950 / UTM zone 36S
# At the centre
echo 496216 8308263 | cs2cs -f %.7f "EPSG:20936" EPSG:4326
# PROJ: -15.3049990 32.9649984
echo 496216 8308263 | cs2cs -f %.7f "proj=tmerc +lat_0=0 +lon_0=33 +k_0=0.9996 +x_0=500000 +y_0=10000000 +ellps=clrk80 +a=6378249.145 +b=6356514.966398753 +pm=0 +towgs84=-143,-90,-294 +no_defs" EPSG:4326
# master: -15.3047845 32.9647744, 34 m off
echo 496216 8308263 | cs2cs -f %.7f "proj=tmerc +lat_0=0 +lon_0=33 +k_0=0.9996 +x_0=500000 +y_0=10000000 +ellps=clrk80 +a=6378249.145 +b=6356514.966398753 +pm=0 +towgs84=-161,-73,-317 +no_defs" EPSG:4326
# this PR: -15.3049990 32.9649984, the same place
# At the second point
echo 340140 7914002 | cs2cs -f %.7f "EPSG:20936" EPSG:4326
# PROJ: -18.8624976 31.4825007
echo 340140 7914002 | cs2cs -f %.7f "proj=tmerc +lat_0=0 +lon_0=33 +k_0=0.9996 +x_0=500000 +y_0=10000000 +ellps=clrk80 +a=6378249.145 +b=6356514.966398753 +pm=0 +towgs84=-143,-90,-294 +no_defs" EPSG:4326
# master: -18.8624991 31.4825475, 4.9 m off
echo 340140 7914002 | cs2cs -f %.7f "proj=tmerc +lat_0=0 +lon_0=33 +k_0=0.9996 +x_0=500000 +y_0=10000000 +ellps=clrk80 +a=6378249.145 +b=6356514.966398753 +pm=0 +towgs84=-161,-73,-317 +no_defs" EPSG:4326
# this PR: -18.8627146 31.4827743, 37 m off
```

</details>

<details>
<summary><b>EPSG:3148</b>, Vietnam and Cambodia: at the centre of the bounding box (in Thailand): 458 m off → same as PROJ; in Huế, Vietnam: same as PROJ → 490 m off</summary>

```bash
# Indian 1960 / UTM zone 48N
# At the centre of the bounding box (in Thailand)
echo 507493 1753863 | cs2cs -f %.7f "EPSG:3148" EPSG:4326
# PROJ: 15.8649985 105.0699963
echo 507493 1753863 | cs2cs -f %.7f "proj=tmerc +lat_0=0 +lon_0=105 +k_0=0.9996 +x_0=500000 +y_0=0 +ellps=evrst30 +a=6377276.345 +b=6356075.413140239 +pm=0 +towgs84=198,881,317 +no_defs" EPSG:4326
# master: 15.8666505 105.0660726, 458 m off
echo 507493 1753863 | cs2cs -f %.7f "proj=tmerc +lat_0=0 +lon_0=105 +k_0=0.9996 +x_0=500000 +y_0=0 +ellps=evrst30 +a=6377276.345 +b=6356075.413140239 +pm=0 +no_defs" EPSG:4326
# this PR: 15.8649985 105.0699963, the same place
# In Huế, Vietnam
echo 777055 1821679 | cs2cs -f %.7f "EPSG:3148" EPSG:4326
# PROJ: 16.4637034 107.5908965
echo 777055 1821679 | cs2cs -f %.7f "proj=tmerc +lat_0=0 +lon_0=105 +k_0=0.9996 +x_0=500000 +y_0=0 +ellps=evrst30 +a=6377276.345 +b=6356075.413140239 +pm=0 +towgs84=198,881,317 +no_defs" EPSG:4326
# master: 16.4637034 107.5908965, the same place
echo 777055 1821679 | cs2cs -f %.7f "proj=tmerc +lat_0=0 +lon_0=105 +k_0=0.9996 +x_0=500000 +y_0=0 +ellps=evrst30 +a=6377276.345 +b=6356075.413140239 +pm=0 +no_defs" EPSG:4326
# this PR: 16.4620535 107.5951579, 490 m off
```

</details>

I left out the first `+` of the strings, because `cs2cs` would take it for an option. The results are latitude and longitude (`cs2cs` also prints a height, 0). PROJ 9.9.0 and 9.8.1 give the same. With PROJ's grid files or its network access, PROJ's own answer can differ.

## 50 CRSs get further off at the second point

All of them are now within 1 cm at the centre. At the second point, PROJ uses another shift or none.

**28 get worse by more than 5 m:**

| EPSG codes | Datum | Centre, on master | Second point, master → this PR | Shift on master | Shift in this PR |
|---|---|---|---|---|---|
| 4680 | Nouakchott 1965 | 516 m | ≤ 1 cm → 509 m | none | `124.5,-63.5,-281` |
| 6316 | MGI 1901 | 434 m | 1,181 m → 1,611 m | none | `577.8484,165.4502,390.4365,4.93131,-0.96052,-13.05072,7.86546` |
| 3371, 4400 | North American Datum 1927 | 266 m | ≤ 1 cm → 269 m | none | `2,204,105` |
| 5337 | Aratu | 233 m | ≤ 1 cm → 234 m | none | `-157.4,295.05,-150.19` |
| 27039 | Nahrwan 1967 | 219 m | ≤ 1 cm → 224 m | none | `-253.4392,-148.452,386.5267,0.15605,0.43,-0.1013,-0.0424` |
| 20824 | Aratu | 218 m | ≤ 1 cm → 224 m | none | `-160.4,302.29,-144.19` |
| 2964 | North American Datum 1927 | 150 m | ≤ 1 cm → 177 m | none | `-5,135,172` |
| 4267 | North American Datum 1927 | 84 m | ≤ 1 cm → 148 m | none | `-8,159,175` |
| 4179 | Pulkovo 1942(58) | 129 m | ≤ 1 cm → 137 m | none | `2.329,-147.042,-92.08,-0.309,0.325,0.497,5.69` |
| 4178 | Pulkovo 1942(83) | 129 m | ≤ 1 cm → 133 m | none | `28,-121,-77` |
| 3329, 3333, 5663, 5672 | Pulkovo 1942(58) | 132 m | ≤ 1 cm → 133 m | none | `33.4,-146.6,-76.3,-0.359,-0.053,0.844,-0.84` |
| 3334 | Pulkovo 1942(58) | 129 m | ≤ 1 cm → 132 m | none | `2.329,-147.042,-92.08,-0.309,0.325,0.497,5.69` |
| 3331 | Pulkovo 1942(58) | 129 m | ≤ 1 cm → 131 m | none | `2.329,-147.042,-92.08,-0.309,0.325,0.497,5.69` |
| 3839 | Pulkovo 1942(58) | 122 m | ≤ 1 cm → 124 m | none | `2.329,-147.042,-92.08,-0.309,0.325,0.497,5.69` |
| 2081 | Chos Malal 1914 | 122 m | ≤ 1 cm → 114 m | none | `15.75,164.93,126.18` |
| 4160 | Chos Malal 1914 | 122 m | ≤ 1 cm → 112 m | none | `15.75,164.93,126.18` |
| 4818 | System of the Unified Trigonometrical Cadastral Network (Ferro) | 124 m | ≤ 1 cm → 101 m | none | `485,169.5,483.8,7.786,4.398,4.103,0` |
| 23036 | European Datum 1950 | 56 m | 8.9 m → 105 m | `-87,-98,-121` | none |
| 23037 | European Datum 1950 | 57 m | 8.9 m → 103 m | `-87,-98,-121` | none |
| 22235 | Cape | 100 m | ≤ 1 cm → 87 m | `-136,-108,-292` | none |
| 4265 | Monte Mario | 72 m | ≤ 1 cm → 69 m | none | `-104.1,-49.1,-9.9,0.971,-2.917,0.714,-11.68` |
| 4805 | Militar-Geographische Institut (Ferro) | 81 m | ≤ 1 cm → 33 m | none | `682,-203,480` |
| 20936 | Arc 1950 | 34 m | 4.9 m → 37 m | `-143,-90,-294` | `-161,-73,-317` |
| 4618 | South American Datum 1969 | 7.3 m | ≤ 1 cm → 9.3 m | `-57,1,-41` | `-67.35,3.88,-38.22` |

<details>
<summary>22 get worse by less than 5 m</summary>

| EPSG codes | Datum | Centre, on master | Second point, master → this PR | Shift on master | Shift in this PR |
|---|---|---|---|---|---|
| 22192 | Campo Inchauspe | 1.9 m | ≤ 1 cm → 4.2 m | `-148,136,90` | `-154.5,150.7,100.4` |
| 4210 | Arc 1960 | 3.4 m | 7.4 m → 11 m | `-160,-8,-300` | `-157,-2,-299` |
| 23034 | European Datum 1950 | 2.8 m | ≤ 1 cm → 2.8 m | `-87,-98,-121` | `-87,-95,-120` |
| 20136 | Adindan | 2.5 m | 2.4 m → 4.8 m | `-162,-12,206` | `-165,-11,206` |
| 4201 | Adindan | 2.6 m | 2.4 m → 4.7 m | `-162,-12,206` | `-165,-11,206` |
| 4202 | Australian Geodetic Datum 1966 | 1.7 m | 1.3 m → 3.5 m | `-133,-48,148` | `-124.133,-42.003,137.4,-0.008,0.557,0.178,-1.854` |
| 4230 | European Datum 1950 | 1.9 m | 5.5 m → 7.5 m | `-87,-98,-121` | `-87,-96,-120` |
| 4298, 29871–29873 | Timbalai 1948 | 1.6 m | 1.4 m → 3.4 m | `-689,691,-46` | `-689.5937,623.8405,-65.93566,-0.02331,1.17094,-0.80054,5.88536` |
| 23032 | European Datum 1950 | 3.0 m | 68 cm → 2.4 m | `-87,-98,-121` | `-87,-95,-120` |
| 21818 | Bogota 1975 | 4.8 m | 5.0 m → 6.5 m | `307,304,-318` | `100.783,187.382,-47,9.22383,-2.423803,8.308278,-13.56561` |
| 3373, 4420 | North American Datum 1983 | 87 cm | ≤ 1 cm → 1.0 m | none | `-2,0,4` |
| 20253 | Australian Geodetic Datum 1966 | 1.5 m | 86 cm → 1.9 m | `-133,-48,148` | `-124.133,-42.003,137.4,-0.008,0.557,0.178,-1.854` |
| 20252 | Australian Geodetic Datum 1966 | 59 cm | 1.4 m → 2.0 m | `-133,-48,148` | `-124.133,-42.003,137.4,-0.008,0.557,0.178,-1.854` |
| 29189 | South American Datum 1969 | 8.9 m | 9.7 m → 10 m | `-57,1,-41` | `-59,-11,-52` |
| 7139 | Israeli Geodetic Datum 2005(2012) | 43 cm | ≤ 1 cm → 43 cm | none | `-0.2308313,0.386925,0.01469006,0.01689,-5e-05,0.0033,-0.001370557` |
| 20255 | Australian Geodetic Datum 1966 | 1.7 m | 28 cm → 47 cm | `-133,-48,148` | `-117.808,-51.536,137.784,0.303,0.446,0.234,-0.29` |
| 3061, 4663 | Porto Santo 1995 | 1.2 m | 553 m → 553 m | `-499,-249,314` | `-210.502,-66.902,-48.476,2.094,-15.067,-5.817,0.485` |

</details>

## 2,457 CRSs get closer

"Off by" is the worse of the two points, on master → in this PR. In a row with several CRSs, it's the worst of them.

<details>
<summary>1,459 had no shift and get one (236 rows)</summary>

| Datum | CRSs | EPSG codes | Off by | Shift on master | Shift in this PR |
|---|--:|---|---|---|---|
| Abidjan 1987 | 3 | 2041, 2043, 4143 | 434 m → ≤ 1 cm | none | `-124.76,53,466.79` |
| Abidjan 1987 | 1 | 2165 | 446 m → ≤ 1 cm | none | `-123.1,53.2,465.4` |
| Accra | 2 | 2136, 4168 | 314 m → 3.0 m | none | `-170,33,326` |
| Accra | 1 | 2137 | 320 m → ≤ 1 cm | none | `-171.16,17.29,325.21,0,0,0.814,-0.38` |
| Aden 1925 | 1 | 6881 | 183 m → ≤ 1 cm | none | `-24,-203,268` |
| Ain el Abd 1970 | 8 | 2318, 4204, 20436–20440, 20499 | 122 m → ≤ 1 cm | none | `-143,-236,7` |
| Albanian 1987 | 2 | 2462, 4191 | 142 m → ≤ 1 cm | none | `-44.183,-0.58,-38.489,2.3867,2.7072,-3.5196,-8.2703` |
| Amersfoort | 3 | 4289, 28991, 28992 | 126 m → ≤ 1 cm | none | `565.4171,50.3319,465.5524,-0.3989574,0.3439878,-1.877402,4.0725` |
| Ammassalik 1958 | 1 | 4196 | 367 m → ≤ 1 cm | none | `-45,417,-3.5,0,0,0.814,-0.6` |
| Aratu | 1 | 20822 | 234 m → ≤ 1 cm | none | `-157.84,308.54,-146.6` |
| Azores Occidental Islands 1939 | 2 | 2188, 4182 | 395 m → ≤ 1 cm | none | `-422.651,-172.995,84.02` |
| Azores Oriental Islands 1940 | 2 | 2190, 4184 | 110 m → ≤ 1 cm | none | `-203,141,53` |
| Azores Oriental Islands 1995 | 2 | 3062, 4664 | 111 m → ≤ 1 cm | none | `-208.719,129.685,52.092,-0.195,-0.014,0.327,0.198` |
| Barbados 1938 | 3 | 4212, 21291, 21292 | 358 m → ≤ 1 cm | none | `31.95,300.99,419.19` |
| Batavia | 4 | 3001, 4211, 21149, 21150 | 249 m → ≤ 1 cm | none | `-377,681,-50` |
| Batavia | 2 | 2308, 21148 | 183 m → ≤ 1 cm | none | `-378.873,676.002,-46.255` |
| Beduaram | 2 | 2931, 4213 | 84 m → ≤ 1 cm | none | `-106,-87,188` |
| Bekaa Valley 1920 | 1 | 6882 | 95 m → ≤ 1 cm | none | `-183,-15,273` |
| Bioko | 1 | 6883 | 403 m → ≤ 1 cm | none | `-235,-110,393` |
| Bissau | 2 | 2095, 4165 | 202 m → ≤ 1 cm | none | `-173,253,27` |
| Cadastre 1997 | 2 | 4475, 5879 | 362 m → ≤ 1 cm | none | `-381.788,-57.501,-256.673` |
| California Spatial Reference Network epoch 2025.0 (ITRF2020)  | 1 | 10952 | 1.5 m → ≤ 1 cm | none | `1.01575,-1.92011,-0.55977,-0.02778143,0.01178187,-0.01016211,-0.00113124` |
| Camacupa 1948 | 1 | 22091 | 370 m → ≤ 1 cm | none | `-50.9,-347.6,-231` |
| Camacupa 2015 | 1 | 8694 | 336 m → ≤ 1 cm | none | `-93.799,-132.737,-219.073,-1.844,0.648,-6.37,-0.169` |
| Camp Area Astro | 1 | 4715 | 217 m → ≤ 1 cm | none | `-104,-129,239` |
| Carthage (Paris) | 1 | 4816 | 194 m → ≤ 1 cm | none | `-263,6,431` |
| Centre Spatial Guyanais 1967 | 3 | 2971, 3312, 4623 | 121 m → ≤ 1 cm | none | `-186,230,110` |
| CH1903 | 3 | 4149, 21781, 21782 | 176 m → ≤ 1 cm | none | `674.374,15.056,405.346` |
| CH1903 (Bern) | 2 | 4801, 21780 | 165 m → ≤ 1 cm | none | `674.374,15.056,405.346` |
| CH1903+ | 2 | 2056, 4150 | 165 m → ≤ 1 cm | none | `674.374,15.056,405.346` |
| Chatham Islands Datum 1979 | 2 | 4673, 5519 | 72 m → ≤ 1 cm | none | `174.05,-25.49,112.57,0,0,0.554,0.2263` |
| Cocos Islands 1965 | 1 | 4708 | 654 m → ≤ 1 cm | none | `-491,-22,435` |
| Combani 1950 | 2 | 2980, 4632 | 366 m → ≤ 1 cm | none | `-382,-59,-262` |
| Conakry 1905 | 3 | 4315, 31528, 31529 | 276 m → ≤ 1 cm | none | `-23,259,-9` |
| Congo 1960 Pointe Noire | 2 | 4282, 28232 | 288 m → 1.7 m | none | `-148,51,-291` |
| Costa Rica 2005 | 2 | 5365, 5367 | 61 cm → ≤ 1 cm | none | `-0.16959,0.35312,0.51846,0.03385,-0.16325,0.03446,0.03693` |
| Cyprus Geodetic Reference System 1993 | 2 | 6311, 6312 | 3.8 m → ≤ 1 cm | none | `8.846,-4.394,-1.122,-0.00237,-0.146528,0.130428,0.783926` |
| Datum 73 | 3 | 4274, 27429, 27493 | 118 m → ≤ 1 cm | none | `-239.749,88.181,30.488,0.263,0.082,1.211,2.229` |
| Dealul Piscului 1930 | 2 | 4316, 31600 | 372 m → ≤ 1 cm | none | `103.25,-100.4,-307.19` |
| Deir ez Zor | 3 | 4227, 22770, 22780 | 135 m → ≤ 1 cm | none | `-190.421,8.532,238.69` |
| Deutsche Bahn Reference System | 5 | 5681–5685 | 192 m → ≤ 1 cm | none | `584.9636,107.7175,413.8067,1.1155,0.2824,-3.1384,7.9922` |
| Deutsches Hauptdreiecksnetz | 7 | 4314, 5676, 5677, 5679, 31466, 31467, 31469 | 165 m → ≤ 1 cm | none | `598.1,73.7,418.2,0.202,0.045,-2.455,6.7` |
| Deutsches Hauptdreiecksnetz | 3 | 3068, 5678, 31468 | 196 m → 1.6 m | none | `612.4,77,440.2,-0.054,0.057,-2.797,2.55` |
| Diego Garcia 1969 | 1 | 4724 | 413 m → ≤ 1 cm | none | `208,-435,-229` |
| Dominica 1945 | 2 | 2002, 4602 | 1,046 m → ≤ 1 cm | none | `725,685,536` |
| Douala 1948 | 2 | 3119, 4192 | 164 m → ≤ 1 cm | none | `-206.1,-174.7,-87.7` |
| Egypt 1907 | 5 | 4229, 22991–22994 | 169 m → ≤ 1 cm | none | `-78.97788,-50.7953,-1.492191,-1.603747,0.153612,5.364408,5.33745` |
| Egypt Gulf of Suez S-650 TL | 2 | 3355, 4706 | 178 m → ≤ 1 cm | none | `-146.21,112.63,4.05` |
| Estonia 1992 | 2 | 3300, 4133 | 1.1 m → ≤ 1 cm | none | `0.055,-0.541,-0.185,0.0183,-0.0003,-0.007,-0.014` |
| European Datum 1950(1977) | 5 | 2058–2061, 4154 | 130 m → ≤ 1 cm | none | `-110.33,-97.73,-119.85,0.3423,1.1634,0.2715,0.063` |
| European Libyan Datum 1979 | 15 | 2068–2080, 2087, 4159 | 170 m → ≤ 1 cm | none | `-115.8543,-99.0583,-152.4616` |
| Fahud | 3 | 4232, 23239, 23240 | 293 m → ≤ 1 cm | none | `-345,3,223` |
| Faroe Datum 1954 | 2 | 3374, 4741 | 306 m → ≤ 1 cm | none | `-242.83,-263.21,-36.71,0,0,-0.156,1.2` |
| Fatu Iva 72 | 2 | 3303, 4688 | 203 m → ≤ 1 cm | none | `347.175,1077.618,2623.677,33.9058,-70.6776,9.4013,186.0647` |
| Fiji 1956 | 3 | 3141, 3142, 4721 | 447 m → ≤ 1 cm | none | `265.025,384.929,-194.046` |
| Fiji Geodetic Datum 1986 | 2 | 3460, 4720 | 17 m → ≤ 1 cm | none | `0,0,4.5,0,0,0.554,0.2263` |
| Fort Marigot | 2 | 2969, 4621 | 475 m → ≤ 1 cm | none | `137,248,-430` |
| Gambia | 1 | 6894 | 160 m → ≤ 1 cm | none | `-63,176,185` |
| Gan 1970 | 1 | 4684 | 69 m → ≤ 1 cm | none | `-133,-321,50` |
| Garoua | 2 | 2312, 4197 | 150 m → ≤ 1 cm | none | `-56.1,-167.8,15,0,0,0.814,-0.38` |
| Geodezicheskaya Sistema Koordinat 2011 | 175 | 7683, 20904–20932, 21004–21032, 21207–21264, 21307–21364 | 6 cm → ≤ 1 cm | none | `0,0,0` |
| Georgia Geodetic Datum | 4 | 10831, 10833, 10836, 10837 | 44 cm → ≤ 1 cm | none | `-2.0796,-0.3484,1.7009,-0.05465,0.06718,-0.06143,0.0181` |
| Grand Cayman Geodetic Datum 1959 | 2 | 4723, 6128 | 84 m → ≤ 1 cm | none | `-179.483,-69.379,-27.584,-7.862,8.163,6.042,-13.925` |
| Grand Comoros | 2 | 2999, 4646 | 1,102 m → ≤ 1 cm | none | `-963,510,-359` |
| Greek Geodetic Reference System 1987 | 3 | 2100, 4121, 12193 | 325 m → ≤ 1 cm | none | `-199.87,74.79,246.62` |
| Grenada 1953 | 2 | 2003, 4603 | 166 m → ≤ 1 cm | none | `72,213.7,93` |
| Guadeloupe 1948 | 2 | 2970, 4622 | 503 m → ≤ 1 cm | none | `-472.29,-5.63,-304.12,0.4362,-0.8374,0.2563,1.8984` |
| Gulshan 303 | 3 | 3106, 4682, 9678 | 301 m → ≤ 1 cm | none | `283.729,735.942,261.143` |
| Gunung Segara | 2 | 3000, 4613 | 100 m → 7.1 m | none | `-403,684,41` |
| Gunung Segara | 1 | 2933 | 74 m → ≤ 1 cm | none | `-404.78,685.68,45.47` |
| Gunung Segara (Jakarta) | 2 | 4820, 5329 | 93 m → ≤ 1 cm | none | `-403,684,41` |
| Hanoi 1972 | 1 | 2093 | 64 m → ≤ 1 cm | none | `-17.51,-108.32,-62.39` |
| Helle 1954 | 2 | 3058, 4660 | 214 m → ≤ 1 cm | none | `982.6087,552.753,-540.873,6.681627,-31.61149,-19.84816,16.805` |
| Hong Kong 1963(67) | 1 | 4739 | 304 m → ≤ 1 cm | none | `-156,-271,-189` |
| Hong Kong 1980 | 2 | 2326, 4611 | 304 m → ≤ 1 cm | none | `-162.619,-276.959,-161.764,0.067753,-2.243648,-1.158828,-1.094246` |
| Hungarian Datum 1909 | 1 | 3819 | 167 m → ≤ 1 cm | none | `595.48,121.69,515.35,4.115,-2.9383,0.853,-3.408` |
| Hungarian Datum 1972 | 2 | 4237, 23700 | 90 m → 7 cm | none | `52.17,-71.82,-14.9` |
| IG05/12 Intermediate Datum | 2 | 6990, 6991 | 78 m → ≤ 1 cm | none | `23.77157,17.49013,17.85909,-0.3132,-1.85274,1.67299,-5.426171` |
| IGN 1962 Kerguelen | 2 | 3336, 4698 | 211 m → ≤ 1 cm | none | `145,-187,103` |
| IGN53 Mare | 3 | 2995, 3172, 4641 | 280 m → ≤ 1 cm | none | `287.58,177.78,-135.41` |
| IGN56 Lifou | 2 | 2981, 4633 | 387 m → ≤ 1 cm | none | `335.47,222.58,-230.94` |
| IGN63 Hiva Oa | 2 | 3302, 4689 | 231 m → ≤ 1 cm | none | `374.787,-58.914,-1.202,-16.1928,-11.4629,-5.5287,-0.5502` |
| IGN72 Grande Terre | 2 | 3060, 4662 | 457 m → ≤ 1 cm | none | `-11.64,-348.6,291.98` |
| IGN72 Nuku Hiva | 2 | 2978, 4630 | 191 m → 160 m | none | `84,274,65` |
| Institut Geographique du Congo Belge 1955 | 5 | 3339–3342, 4701 | 178 m → ≤ 1 cm | none | `-79.9,-158,-168.9` |
| International Terrestrial Reference Frame 1990 | 1 | 8990 | 42 cm → ≤ 1 cm | none | `0.06000002,-0.517,-0.223,0.0183,-0.0003,0.007,-0.011` |
| Israel 1993 | 2 | 2039, 4141 | 78 m → ≤ 1 cm | none | `23.772,17.49,17.859,-0.3132,-1.85274,1.67299,-5.4262` |
| Iwo Jima 1945 | 1 | 4709 | 324 m → ≤ 1 cm | none | `145,75,-272` |
| Jamaica 1969 | 2 | 4242, 24200 | 308 m → ≤ 1 cm | none | `-33.722,153.789,94.959,-8.581,-4.478,4.54,8.95` |
| Jouik 1961 | 1 | 4679 | 242 m → ≤ 1 cm | none | `-80.01,253.26,291.19` |
| Kalianpur 1937 | 3 | 24305, 24306, 24375 | 311 m → ≤ 1 cm | none | `282,726,254` |
| Kalianpur 1962 | 6 | 4145, 24311–24313, 24376, 24377 | 101 m → 5.0 m | none | `283,682,231` |
| Kalianpur 1975 | 12 | 4146, 24342–24347, 24378–24381, 24383 | 382 m → ≤ 1 cm | none | `295,736,257` |
| Karbala 1979 | 5 | 3391–3393, 4743, 6646 | 304 m → ≤ 1 cm | none | `70.995,-335.916,262.898` |
| Kartastokoordinaattijarjestelma (1966) | 7 | 2391–2394, 3386, 3387, 4123 | 191 m → ≤ 1 cm | none | `-96.062,-82.428,-121.753,4.801,0.345,-1.376,1.496` |
| Kertau (RSO) | 1 | 4751 | 170 m → ≤ 1 cm | none | `-11,851,5` |
| Kertau 1968 | 13 | 4245, 4390–4398, 24500, 24547, 24548 | 196 m → ≤ 1 cm | none | `-11,851,5` |
| Kingdom of Saudi Arabia Geodetic Reference Frame 2017 | 6 | 9333, 9356–9360 | 34 cm → ≤ 1 cm | none | `0,0,0,-0.008393,0.000749,-0.010276,0` |
| Korean Datum 1985 | 12 | 2096–2098, 4162, 5167, 5168, 5173–5178 | 408 m → ≤ 1 cm | none | `-114.62,475.963,675.0183,1.162,-2.347,-1.592,6.342` |
| Kousseri | 2 | 2313, 4198 | 118 m → ≤ 1 cm | none | `-104.4,-136.6,203.1,0,0,0.814,-0.38` |
| Kuwait Oil Company | 2 | 4246, 24600 | 341 m → ≤ 1 cm | none | `-294.7,-200.1,525.5` |
| Kuwait Utility | 2 | 4319, 31901 | 23 m → ≤ 1 cm | none | `226.702,-193.337,-35.371,-2.229,-4.391,9.238,0.9798` |
| La Canoa | 2 | 4247, 24720 | 416 m → 6.7 m | none | `-273.5,110.6,-357.9` |
| La Canoa | 2 | 24718, 24719 | 420 m → ≤ 1 cm | none | `-197.4328,139.3852,-192.8019,5.266,1.238,-2.381,-5.109` |
| Lao 1993 | 1 | 4677 | 16 m → ≤ 1 cm | none | `43.933,-129.593,-39.331` |
| Lao National Datum 1997 | 1 | 4678 | 16 m → ≤ 1 cm | none | `44.585,-131.212,-39.544` |
| Le Pouce 1934 | 2 | 3337, 4699 | 808 m → ≤ 1 cm | none | `-770.1,158.4,-498.2` |
| Libyan Geodetic Datum 2006 | 15 | 3177, 3190–3199, 3201–3203, 4754 | 78 m → ≤ 1 cm | none | `-208.4058,-109.8777,-2.5764` |
| Lisbon 1890 | 1 | 4666 | 212 m → ≤ 1 cm | none | `631.392,-66.551,481.442,1.09,-4.445,-4.487,-4.43` |
| Lisbon 1890 (Lisbon) | 1 | 4904 | 212 m → ≤ 1 cm | none | `631.392,-66.551,481.442,1.09,-4.445,-4.487,-4.43` |
| Lisbon 1937 | 2 | 4207, 5018 | 203 m → ≤ 1 cm | none | `-288.885,-91.744,126.244,-1.691,0.41,-0.211,-4.598` |
| Lisbon 1937 (Lisbon) | 3 | 4803, 20790, 20791 | 203 m → ≤ 1 cm | none | `-288.885,-91.744,126.244,-1.691,0.41,-0.211,-4.598` |
| Luxembourg Reference Frame | 2 | 2169, 4181 | 158 m → ≤ 1 cm | none | `-189.6797,18.34729,-42.76909,-0.33746,-3.09264,2.53861,0.4598` |
| Macao 1920 | 2 | 8428, 8433 | 335 m → ≤ 1 cm | none | `-163.6129,-315.8033,-193.9586,34.079,-76.126,-32.66,6.096` |
| Makassar | 2 | 3002, 4257 | 329 m → ≤ 1 cm | none | `-587.8,519.75,145.76` |
| Makassar (Jakarta) | 2 | 4804, 5331 | 329 m → ≤ 1 cm | none | `-587.8,519.75,145.76` |
| Malongo 1987 | 3 | 4259, 7992, 25932 | 117 m → ≤ 1 cm | none | `-254.1,-5.36,-100.29` |
| Manoca 1962 | 2 | 2215, 4193 | 159 m → ≤ 1 cm | none | `-70.9,-151.8,-41.4` |
| Marcus Island 1952 | 1 | 4711 | 156 m → ≤ 1 cm | none | `124,-234,-25` |
| Martinique 1938 | 2 | 2973, 4625 | 437 m → ≤ 1 cm | none | `126.93,547.94,130.41,-2.7867,5.1612,-0.8584,13.8227` |
| Maupiti 83 | 2 | 3306, 4692 | 25 m → ≤ 1 cm | none | `217.109,86.452,23.711,0.0183,-0.0003,0.007,-0.0093` |
| MGI 1901 | 2 | 3906, 8678 | 407 m → 1.1 m | none | `489.88,183.912,533.711,5.76545,4.69994,-12.58211,1.00646` |
| MGI 1901 | 2 | 3912, 8686 | 371 m → ≤ 1 cm | none | `476.08,125.947,417.81,4.610862,2.388137,-11.94233,9.896638` |
| MGI 1901 | 2 | 6204, 9945 | 452 m → ≤ 1 cm | none | `521.748,229.489,590.921,4.029,4.488,-15.521,-9.78` |
| MGI 1901 | 1 | 8677 | 372 m → ≤ 1 cm | none | `551.7,162.9,467.9,6.04,1.96,-11.38,-4.82` |
| MGI 1901 | 1 | 8679 | 460 m → 2.6 m | none | `577.8484,165.4502,390.4365,4.93131,-0.96052,-13.05072,7.86546` |
| Mhast (offshore) | 2 | 3354, 4705 | 120 m → ≤ 1 cm | none | `-255,-29,-103.1,0,0,0.814,-0.38` |
| Militar-Geographische Institut | 10 | 4312, 9271, 9272, 31254, 31255, 31257, 31258, 31284, 31285, 31287 | 82 m → ≤ 1 cm | none | `577.326,90.129,463.919,5.137,1.474,5.297,2.4232` |
| Militar-Geographische Institut | 4 | 9273, 31256, 31259, 31286 | 99 m → ≤ 1 cm | none | `601.705,84.263,485.227,4.7354,1.3145,5.393,-2.3887` |
| Militar-Geographische Institut (Ferro) | 9 | 31251–31253, 31281–31283, 31288–31290 | 98 m → ≤ 1 cm | none | `577.326,90.129,463.919,5.137,1.474,5.297,2.4232` |
| Ministerio de Marina Norte | 2 | 9251, 9252 | 85 m → ≤ 1 cm | none | `-9.5,122.9,138.2` |
| Ministerio de Marina Sur | 2 | 9253, 9254 | 72 m → ≤ 1 cm | none | `-78.1,101.6,133.3` |
| Monte Mario | 3 | 3003, 3004, 5659 | 77 m → 7.2 m | none | `-104.1,-49.1,-9.9,0.971,-2.917,0.714,-11.68` |
| Moorea 87 | 2 | 3305, 4691 | 142 m → ≤ 1 cm | none | `218.769,150.75,176.75,3.5231,2.0037,1.288,10.9817` |
| MOP78 | 2 | 2988, 4639 | 203 m → ≤ 1 cm | none | `253,-132,-127` |
| Nahrwan 1934 | 5 | 3394, 4744, 7005–7007 | 175 m → ≤ 1 cm | none | `-242.2,-144.9,370.3` |
| Nahrwan 1967 | 2 | 4270, 27040 | 231 m → ≤ 1 cm | none | `-253.4392,-148.452,386.5267,0.15605,0.43,-0.1013,-0.0424` |
| National Geodetic Network | 3 | 4318, 31838, 31839 | 5.7 m → ≤ 1 cm | none | `-3.2,-5.7,2.8` |
| NEA74 Noumea | 4 | 2998, 3165, 3166, 4644 | 459 m → ≤ 1 cm | none | `-10.18,-350.43,291.37` |
| Nepal 1981 | 1 | 6207 | 218 m → ≤ 1 cm | none | `293.17,726.18,245.36` |
| NGO 1948 | 1 | 4273 | 300 m → ≤ 1 cm | none | `278.3,93,474.5,7.889,0.05,-6.61,6.21` |
| NGO 1948 (Oslo) | 9 | 4817, 27391–27398 | 327 m → ≤ 1 cm | none | `278.3,93,474.5,7.889,0.05,-6.61,6.21` |
| North American Datum 1927 | 82 | 3069, 3080, 3309, 4410–4413, 5069, 26712–26715, 26741–26746, 26748–26755, 26768–26770, 26772, 26775–26778, 26781, 26782, 26791–26793, 26795–26799, 32001–32003, 32005–32009, 32012–32014, 32020, 32021, 32024–32027, 32034, 32035, 32037–32044, 32048, 32049, 32052, 32053, 32055–32058, 32064, 32065, 32099 | 97 m → ≤ 1 cm | none | `-8,159,175` |
| North American Datum 1927 | 49 | 2204, 4418, 4419, 4455, 4456, 5623–5625, 6201, 6202, 6966, 26716, 26717, 26729, 26730, 26756–26760, 26766, 26767, 26771, 26773, 26774, 26779, 26780, 26785–26787, 26794, 32011, 32015–32017, 32019, 32022, 32023, 32028, 32030, 32031, 32033, 32046, 32047, 32050, 32051, 32054, 32066, 32067 | 50 m → 1.4 m | none | `-8,160,176` |
| North American Datum 1927 | 17 | 3771–3773, 3797, 3800, 4408, 26708–26711, 26718–26720, 32084–32086, 32098 | 114 m → 26 m | none | `4,159,188` |
| North American Datum 1927 | 15 | 4403–4406, 26703–26706, 26732–26738 | 167 m → ≤ 1 cm | none | `-5,135,172` |
| North American Datum 1927 | 10 | 5588, 7991, 26721, 26783, 26784, 32010, 32045, 32081–32083 | 77 m → 19 m | none | `-22,160,190` |
| North American Datum 1927 | 2 | 3795, 3796 | 67 m → ≤ 1 cm | none | `2.478,149.752,197.726,0.526,0.498,-0.501,0.685` |
| North American Datum 1927 | 2 | 4407, 26707 | 123 m → 6.9 m | none | `-7,139,181` |
| North American Datum 1927 | 2 | 4409, 26722 | 112 m → 12 m | none | `-10,158,187` |
| North American Datum 1927 | 1 | 26740 | 265 m → 58 m | none | `-2,152,149` |
| North American Datum 1927 (its projection is off too) | 1 | 9311 | 12 km → 12 km | none | `-8,159,175` |
| North American Datum 1983 | 6 | 3759, 26961–26965 | 75 cm → ≤ 1 cm | none | `1,1,-1` |
| North American Datum 1983 | 1 | 26940 | 88 cm → ≤ 1 cm | none | `-2,0,4` |
| Nouvelle Triangulation Francaise | 1 | 4275 | 64 m → ≤ 1 cm | none | `-168,-60,320` |
| Nouvelle Triangulation Francaise (Paris) | 9 | 4807, 27561–27564, 27571–27574 | 65 m → ≤ 1 cm | none | `-168,-60,320` |
| Observatario | 1 | 4129 | 203 m → ≤ 1 cm | none | `-132,-110,-335` |
| Ocotepeque 1935 | 6 | 5451, 5459–5462, 5559 | 284 m → ≤ 1 cm | none | `205,96,-98` |
| Ocotepeque 1935 | 2 | 5456, 5457 | 266 m → ≤ 1 cm | none | `16.45177,35.39911,-9.626246,2.351419,-0.06146691,6.394209,5.22` |
| Oman National Geodetic Datum 2017 | 4 | 9294–9297 | 1.5 m → ≤ 1 cm | none | `1.16835,-1.42001,-2.24431,-0.00822,-0.05508,0.01818,0.23388` |
| Ordnance Survey of Great Britain 1936 | 2 | 4277, 27700 | 86 m → ≤ 1 cm | none | `446.448,-125.157,542.06,0.15,0.247,0.842,-20.489` |
| OSNI 1952 | 2 | 4188, 29901 | 59 m → ≤ 1 cm | none | `482.5,-130.6,564.6,-1.042,-0.214,-0.631,8.15` |
| Palestine 1923 | 1 | 28193 | 80 m → ≤ 1 cm | none | `-275.7224,94.7824,340.8944,-8.001,-4.42,-11.821,1` |
| Pampa del Castillo | 4 | 2082, 4161, 9284, 9285 | 266 m → ≤ 1 cm | none | `-233.43,6.65,173.64` |
| Parametry Zemli 1990 | 1 | 4740 | 2.8 m → ≤ 1 cm | none | `0,0,1.5,0,0,0.076,0` |
| Parametry Zemli 1990.11 | 1 | 9475 | 2.3 m → ≤ 1 cm | none | `1.443,-0.156001,1.278,-0.0023,0.00354,-0.05821,0.2280001` |
| PDO Survey Datum 1993 | 3 | 3439, 3440, 4134 | 294 m → ≤ 1 cm | none | `-180.624,-225.516,173.919,-0.81,-1.898,8.336,16.71006` |
| Petrels 1972 | 1 | 4636 | 382 m → ≤ 1 cm | none | `365,194,166` |
| Philippine Reference System 1992 | 6 | 3121–3125, 4683 | 222 m → ≤ 1 cm | none | `-127.62,-67.24,-47.04,-3.068,4.903,1.578,-1.06` |
| Phoenix Islands 1966 | 1 | 4716 | 509 m → ≤ 1 cm | none | `298,-304,-375` |
| Pico de las Nieves 1968 | 3 | 9403–9405 | 243 m → ≤ 1 cm | none | `-307,-92,127` |
| Pointe Geologie Perroud 1950 | 1 | 4637 | 332 m → ≤ 1 cm | none | `325,154,172` |
| Posiciones Geodesicas Argentinas 2007 | 10 | 5340, 5343–5349, 9265, 9498 | 70 cm → ≤ 1 cm | none | `-0.41,0.46,-0.35` |
| Potsdam Datum/83 | 5 | 3396, 3397, 4746, 5666, 5667 | 170 m → ≤ 1 cm | none | `599.4,72.4,419.2,-0.062,-0.022,-2.723,6.46` |
| Provisional South American Datum 1956 | 4 | 24877, 24891–24893 | 454 m → ≤ 1 cm | none | `-279,175,-379` |
| Provisional South American Datum 1956 | 3 | 2317, 24819, 24820 | 417 m → ≤ 1 cm | none | `-197.4328,139.3852,-192.8019,5.266,1.238,-2.381,-5.109` |
| Provisional South American Datum 1956 | 3 | 4248, 24880, 24881 | 435 m → 25 m | none | `-270,188,-388` |
| Provisional South American Datum 1956 | 1 | 24817 | 438 m → ≤ 1 cm | none | `-60.31,245.935,31.008,12.324,3.755,-7.37,0.447` |
| Provisional South American Datum 1956 | 1 | 24818 | 437 m → ≤ 1 cm | none | `-282,169,-371` |
| Provisional South American Datum 1956 | 1 | 24821 | 402 m → ≤ 1 cm | none | `-298,159,-369` |
| Provisional South American Datum 1956 | 1 | 24878 | 442 m → ≤ 1 cm | none | `-288,175,-376` |
| Provisional South American Datum 1956 | 1 | 24879 | 468 m → 14 m | none | `-302,272,-360` |
| Provisional South American Datum 1956 | 1 | 24882 | 397 m → ≤ 1 cm | none | `-291.87,106.37,-364.52` |
| Pulkovo 1942(58) | 6 | 2172–2175, 3120, 3328 | 132 m → ≤ 1 cm | none | `33.4,-146.6,-76.3,-0.359,-0.053,0.844,-0.84` |
| Pulkovo 1942(58) | 4 | 3332, 3335, 3840, 3844 | 127 m → ≤ 1 cm | none | `2.329,-147.042,-92.08,-0.309,0.325,0.497,5.69` |
| Pulkovo 1942(83) | 10 | 2397–2399, 3834, 3835, 5664, 5665, 5673–5675 | 137 m → 3.5 m | none | `24,-123,-94,0.02,-0.25,-0.13,1.1` |
| Pulkovo 1942(83) | 4 | 3836, 3841, 4417, 4434 | 131 m → ≤ 1 cm | none | `28,-121,-77` |
| Pulkovo 1995 | 175 | 2463–2491, 2641–2693, 2695–2735, 2738–2758, 3390, 4200, 20004–20032 | 138 m → ≤ 1 cm | none | `24.47,-130.89,-81.56,0,0,0.13,-0.22` |
| Qatar 1974 | 1 | 4285 | 110 m → 99 cm | none | `-128.16,-282.42,21.93` |
| Qatar 1974 | 1 | 28600 | 110 m → ≤ 1 cm | none | `-128.033,-283.697,21.052` |
| Rassadiran | 2 | 2057, 4153 | 120 m → ≤ 1 cm | none | `-133.63,-157.5,-158.62` |
| Rauenberg Datum/83 | 5 | 3398, 3399, 4745, 5668, 5669 | 188 m → ≤ 1 cm | none | `612.4,77,440.2,-0.054,0.057,-2.797,2.55` |
| Reseau Geodesique de la Polynesie Francaise | 5 | 3296–3299, 4687 | 75 cm → ≤ 1 cm | none | `0.072,-0.507,-0.245,0.0183,-0.0003,0.007,-0.0093` |
| Reseau National Belge 1972 | 3 | 4313, 31300, 31370 | 108 m → ≤ 1 cm | none | `-106.8686,52.2978,-103.7239,0.3366,-0.457,1.8422,-1.2747` |
| Reykjavik 1900 | 1 | 4657 | 258 m → ≤ 1 cm | none | `-28,199,5` |
| Saint Pierre et Miquelon 1950 | 2 | 2987, 4638 | 364 m → ≤ 1 cm | none | `11.363,424.148,373.13` |
| Scoresbysund 1952 | 1 | 4195 | 350 m → ≤ 1 cm | none | `105,326,-102.5,0,0,0.814,-0.6` |
| Sistem Referensi Geospasial Indonesia 2013 | 16 | 9470, 9476–9482, 9487–9494 | 30 cm → ≤ 1 cm | none | `0.2773,-0.05339995,-0.4819,0.01928576,-0.005899173,0.001998706,0.028` |
| Sister Islands Geodetic Datum 1961 | 2 | 4726, 6129 | 68 m → ≤ 1 cm | none | `8.853,-52.644,180.304,-0.393,-2.323,2.96,-24.081` |
| South American Datum 1969(96) | 10 | 5527, 5530, 5531, 5533–5535, 5858, 5875–5877 | 76 m → ≤ 1 cm | none | `-67.35,3.88,-38.22` |
| South East Island 1943 | 2 | 6892, 6915 | 238 m → ≤ 1 cm | none | `-76.269,-16.683,68.562,-6.275,10.536,-4.286,-13.686` |
| South Georgia 1968 | 1 | 4722 | 761 m → ≤ 1 cm | none | `-794,119,-298` |
| South Yemen | 3 | 2395, 2396, 4164 | 114 m → ≤ 1 cm | none | `-76,-138,67` |
| Sri Lanka Datum 1999 | 2 | 5233, 5235 | 234 m → ≤ 1 cm | none | `-0.293,766.95,87.713,0.195704,1.695068,3.473016,-0.039338` |
| St. Helena Tritan | 3 | 7881–7883 | 9 cm → ≤ 1 cm | none | `-0.077,0.079,0.086` |
| St. Kitts 1955 | 2 | 2005, 4605 | 119 m → ≤ 1 cm | none | `9,183,236` |
| St. Lucia 1955 | 2 | 2006, 4606 | 196 m → ≤ 1 cm | none | `-153,153,307` |
| St. Vincent 1945 | 2 | 2007, 4607 | 368 m → ≤ 1 cm | none | `195.671,332.517,274.607` |
| ST71 Belep | 2 | 2997, 4643 | 453 m → ≤ 1 cm | none | `-480.26,-438.32,-643.429,16.3119,20.1721,-4.0349,-111.7002` |
| ST84 Ile des Pins | 2 | 2996, 4642 | 462 m → ≤ 1 cm | none | `-13,-348,292` |
| ST87 Ouvea | 2 | 3164, 4750 | 2.8 m → ≤ 1 cm | none | `-56.263,16.136,-22.856` |
| System of the Unified Trigonometrical Cadastral Network | 3 | 4156, 5513, 5514 | 124 m → 10 m | none | `485,169.5,483.8,7.786,4.398,4.103,0` |
| System of the Unified Trigonometrical Cadastral Network (Ferro) | 2 | 2065, 5221 | 124 m → 1.9 m | none | `485,169.5,483.8,7.786,4.398,4.103,0` |
| System of the Unified Trigonometrical Cadastral Network [JTSK03] | 3 | 8351–8353 | 132 m → ≤ 1 cm | none | `485.021,169.465,483.839,7.786342,4.397554,4.102655,0` |
| System of the Unified Trigonometrical Cadastral Network/05 | 1 | 5228 | 118 m → ≤ 1 cm | none | `572.213,85.334,461.94,4.9732,1.529,5.2484,3.5378` |
| System of the Unified Trigonometrical Cadastral Network/05 (Ferro) | 1 | 5229 | 118 m → ≤ 1 cm | none | `572.213,85.334,461.94,4.9732,1.529,5.2484,3.5378` |
| Tahaa 54 | 2 | 2977, 4629 | 276 m → ≤ 1 cm | none | `72.51,345.411,79.241,-1.5862,-0.8826,-0.5495,1.3653` |
| Tahiti 52 | 2 | 2976, 4628 | 140 m → ≤ 1 cm | none | `162,117,154` |
| Tahiti 79 | 2 | 3304, 4690 | 140 m → ≤ 1 cm | none | `221.597,152.441,176.523,2.403,1.3893,0.884,11.4648` |
| Tapi Aike | 3 | 9248–9250 | 180 m → ≤ 1 cm | none | `-192.26,65.72,132.08` |
| Tern Island 1961 | 1 | 4707 | 366 m → ≤ 1 cm | none | `114,-116,-333` |
| Tete | 3 | 2736, 2737, 4127 | 114 m → 22 m | none | `-73.472,-51.66,-112.482,0.953,4.6,-2.368,0.586` |
| TM65 | 2 | 4299, 29902 | 55 m → ≤ 1 cm | none | `482.5,-130.6,564.6,-1.042,-0.214,-0.631,8.15` |
| Tokyo 1892 | 2 | 5169, 5170 | 346 m → ≤ 1 cm | none | `-114.62,475.963,675.0183,1.162,-2.347,-1.592,6.342` |
| Trinidad 1903 | 3 | 2314, 4302, 30200 | 420 m → ≤ 1 cm | none | `-61.702,284.488,472.052` |
| Ukraine 2000 | 43 | 5561–5569, 6381–6387, 9821, 9831–9841, 9851–9865 | 125 m → ≤ 1 cm | none | `24,-121,-76` |
| Vanua Levu 1915 | 2 | 3139, 4748 | 418 m → ≤ 1 cm | none | `51,391,-36` |
| Vientiane 1982 | 1 | 4676 | 16 m → ≤ 1 cm | none | `42.358,-124.688,-37.366` |
| Vietnam 2000 | 20 | 3405, 3406, 4756, 5896–5899, 9205, 9206, 9208–9218 | 226 m → ≤ 1 cm | none | `-191.9044,-39.30318,-111.4503,0.00928836,-0.01975479,0.00427372,0.2529063` |
| Vietnam 2000 | 1 | 9207 | 226 m → 83 cm | none | `-192.873,-39.382,-111.202,-0.00205,-0.0005,0.00335,0.0188` |
| Viti Levu 1912 | 2 | 3140, 4752 | 425 m → ≤ 1 cm | none | `98,390,-22` |
| Wake Island 1952 | 1 | 4733 | 177 m → ≤ 1 cm | none | `276,-57,149` |
| WGS 72 Transit Broadcast Ephemeris | 123 | 2094, 3415, 4324, 32401–32460, 32501–32560 | 25 m → ≤ 1 cm | none | `0,0,1.9,0,0,0.814,-0.38` |
| World Geodetic System 1972 | 121 | 4322, 32201–32260, 32301–32360 | 18 m → ≤ 1 cm | none | `0,0,4.5,0,0,0.554,0.219` |
| Xrail84 | 2 | 10993, 10995 | 40 m → ≤ 1 cm | none | `-19.01546,-115.1184,97.28751,-3.577824,3.484437,2.767646,-18.60813` |
| Yoff | 2 | 4310, 31028 | 183 m → ≤ 1 cm | none | `-30,190,89` |

</details>

<details>
<summary>856 get another shift (69 rows)</summary>

| Datum | CRSs | EPSG codes | Off by | Shift on master | Shift in this PR |
|---|--:|---|---|---|---|
| Adindan | 2 | 20137, 20138 | 2.8 m → ≤ 1 cm | `-162,-12,206` | `-165,-11,206` |
| Adindan | 1 | 20135 | 2.4 m → ≤ 1 cm | `-162,-12,206` | `-161,-14,205` |
| Antigua 1943 | 2 | 2001, 4601 | 73 cm → ≤ 1 cm | `-270,13,62` | `-255,-15,71` |
| Arc 1950 | 2 | 4209, 20935 | 16 m → 11 m | `-143,-90,-294` | `-145,-97,-292` |
| Arc 1950 | 1 | 20934 | 16 m → ≤ 1 cm | `-143,-90,-294` | `-138,-105,-289` |
| Arc 1960 | 3 | 21035–21037 | 7.8 m → ≤ 1 cm | `-160,-8,-300` | `-175,-23,-303` |
| Arc 1960 | 2 | 21095, 21096 | 2.7 m → ≤ 1 cm | `-160,-8,-300` | `-160,-6,-302` |
| Arc 1960 | 1 | 21097 | 3.1 m → ≤ 1 cm | `-160,-8,-300` | `-157,-2,-299` |
| Ascension Island 1958 | 1 | 4712 | 1.4 m → ≤ 1 cm | `-207,107,52` | `-205,107,53` |
| Astro DOS 71 | 3 | 4710, 7877, 7878 | 1.9 m → ≤ 1 cm | `-320,550,-494` | `-323.65,551.39,-491.22` |
| Australian Geodetic Datum 1966 | 7 | 20249–20251, 20254, 20256–20258 | 2.9 m → 46 cm | `-133,-48,148` | `-117.808,-51.536,137.784,0.303,0.446,0.234,-0.29` |
| Australian Geodetic Datum 1966 | 1 | 3110 | 80 cm → ≤ 1 cm | `-133,-48,148` | `-119.353,-48.301,139.484,0.415,0.26,0.437,-0.613` |
| Australian Geodetic Datum 1966 | 1 | 5825 | 24 cm → ≤ 1 cm | `-133,-48,148` | `-129.193,-41.212,130.73,0.246,0.374,0.329,-2.955` |
| Australian Geodetic Datum 1984 | 9 | 4203, 20349–20356 | 2.6 m → ≤ 1 cm | `-134,-48,149` | `-117.763,-51.51,139.061,0.292,0.443,0.277,-0.191` |
| Ayabelle Lighthouse | 1 | 4713 | 3.4 m → ≤ 1 cm | `-79,-129,145` | `-77,-128,142` |
| Azores Central Islands 1995 | 2 | 3063, 4665 | 2.1 m → 43 cm | `-104,167,-38` | `-100.306,161.246,-48.761,-0.192,-0.385,0.076,0.131` |
| Beijing 1954 | 10 | 2403–2405, 2424–2426, 21414, 21415, 21454, 21455 | 105 m → 47 m | `-31.4,144.3,81.2` | `15.8,-154.4,-82.3` |
| Bermuda 1957 | 2 | 3769, 4216 | 1.7 m → ≤ 1 cm | `-73,213,296` | `-292.295,248.758,429.447,4.9971,2.99,6.6906,1.0289` |
| Bogota 1975 | 4 | 4218, 21897–21899 | 9.3 m → 8.1 m | `307,304,-318` | `221.899,274.136,-397.554,-2.808446,0.4485086,2.810172,-2.199943` |
| Bogota 1975 | 1 | 21896 | 10 m → 9.5 m | `307,304,-318` | `-90.29,247.559,-21.989,8.696885,4.188034,12.80827,2.181658` |
| Cape Canaveral | 1 | 4717 | 48 cm → ≤ 1 cm | `-2,150,181` | `-2,151,181` |
| Carthage | 3 | 2088, 22332, 22391 | 1.2 m → ≤ 1 cm | `-263,6,431` | `-260.1,5.5,432.2` |
| Chua | 1 | 4071 | 8.9 m → ≤ 1 cm | `-134,229,-29` | `-144.35,242.88,-33.2` |
| Corrego Alegre 1970-72 | 6 | 4225, 22521–22525 | 4.0 m → ≤ 1 cm | `-206,172,-6` | `-206.05,168.28,-3.82` |
| European Datum 1950 | 15 | 2206–2212, 2319–2325, 23038 | 10 m → ≤ 1 cm | `-87,-98,-121` | `-84.1,-101.8,-129.7,0,0,0.468,1.05` |
| European Datum 1950 | 3 | 5627, 5643, 23029 | 174 m → 172 m | `-87,-98,-121` | `-84,-97,-117` |
| European Datum 1950 | 3 | 23028, 23090, 23095 | 1.8 m → ≤ 1 cm | `-87,-98,-121` | `-89.5,-93.8,-123.1,0,0,-0.156,1.2` |
| European Datum 1950 | 1 | 3066 | 5.7 m → ≤ 1 cm | `-87,-98,-121` | `-112,-110.3,-140.2` |
| European Datum 1950 | 1 | 3893 | 9.3 m → ≤ 1 cm | `-87,-98,-121` | `-103,-106,-141` |
| European Datum 1950 | 1 | 23030 | 2.1 m → 1.0 m | `-87,-98,-121` | `-86,-96,-120` |
| European Datum 1950 | 1 | 23033 | 2.9 m → 99 cm | `-87,-98,-121` | `-87,-95,-120` |
| European Datum 1987 | 1 | 4231 | 1.5 m → ≤ 1 cm | `-83,-96,-113` | `-83.11,-97.38,-117.22,0.005692909,-0.04469758,0.04428505,0.1218` |
| Geodetic Datum of 1965 | 2 | 4300, 29903 | 1.6 m → ≤ 1 cm | `506,-122,611` | `482.5,-130.6,564.6,-1.042,-0.214,-0.631,8.15` |
| Hito XVIII 1963 | 2 | 2083, 2084 | 5.8 m → ≤ 1 cm | `16,196,93` | `18.38,192.45,96.82,0.056,-0.142,-0.2,-0.0013` |
| Hjorsey 1955 | 4 | 3054–3056, 4658 | 1.9 m → ≤ 1 cm | `-73,46,-86` | `-73,47,-83` |
| Hu Tzu Shan 1950 | 2 | 3829, 4236 | 3.6 m → ≤ 1 cm | `-634,-549,-201` | `-637,-549,-203` |
| Indian 1960 | 1 | 3176 | 10 m → ≤ 1 cm | `198,881,317` | `199,931,318.9,0,0,0.814,-0.38` |
| Indian 1975 | 3 | 4240, 24047, 24048 | 188 m → ≤ 1 cm | `210,814,289` | `293,836,318,0.5,1.6,-2.8,2.1` |
| Indonesian Datum 1974 | 16 | 4238, 23846–23852, 23887–23894 | 6.0 m → ≤ 1 cm | `-24,-15,5` | `-1.977,-13.06,-9.993,0.364,0.254,0.689,-1.037` |
| Johnston Island 1961 | 1 | 4725 | 2.0 m → ≤ 1 cm | `191,-77,-204` | `189,-79,-202` |
| M'poraloko | 3 | 4266, 26632, 26692 | 2.1 m → ≤ 1 cm | `-74,-130,42` | `-80.7,-132.5,41.1` |
| Marshall Islands 1960 | 1 | 4732 | 1.2 m → ≤ 1 cm | `101,52,-39` | `102,52,-38` |
| Midway 1961 | 1 | 4727 | 1,076 m → ≤ 1 cm | `912,-58,1227` | `403,-81,277` |
| Minna | 2 | 26331, 26332 | 12 m → ≤ 1 cm | `-92,-93,122` | `-93.6,-83.7,113.8` |
| NAD83 (High Accuracy Reference Network) | 353 | 2759–2781, 2787–2865, 2867–2888, 2891–2930, 2967, 2968, 2993, 2994, 3071, 3075, 3077, 3084, 3085, 3087, 3090, 3091, 3311, 3358, 3360–3365, 3404, 3425–3432, 3441–3446, 3456–3459, 3464, 3568–3570, 3740–3749, 3753–3758, 3815, 3969, 5071, 5654, 8090–8093, 8095–8173, 8177, 8179–8182, 8184, 8185, 8187, 8189, 8191, 8193, 8196–8198, 8200–8210, 8212–8214, 8216, 8218, 8220, 8222, 8224–8226, 26855–26862 | 1.3 m → ≤ 1 cm | `0,0,0` | `-0.991,1.9072,0.5129,0.02578991,0.009650099,0.01165994,0` |
| NAD83 Canadian Spatial Reference System | 69 | 2945–2962, 3153–3160, 3162, 3348, 3402, 3403, 3579, 3581, 3761, 3779–3781, 3799, 3802, 3979, 4617, 5321, 6098–6114, 9709, 9713, 26891–26899 | 1.3 m → ≤ 1 cm | `0,0,0` | `-0.991,1.9072,0.5129,0.02578991,0.009650099,0.01165994,0` |
| Naparima 1955 | 2 | 2067, 4158 | 82 cm → ≤ 1 cm | `-2,374,172` | `-0.465,372.095,171.736` |
| New Zealand Geodetic Datum 1949 | 35 | 4272, 27200, 27205–27232, 27258–27260, 27291, 27292 | 34 m → ≤ 1 cm | `59.47,-5.04,187.44,-0.47,0.1,-1.024,-4.5993,0` | `59.47,-5.04,187.44,0.47,-0.1,1.024,-4.5993` |
| Nord Sahara 1959 | 7 | 4307, 30729–30732, 30791, 30792 | 22 m → ≤ 1 cm | `-186,-93,310` | `-267.407,-47.068,446.357,-0.179423,5.577661,-1.27762,1.204866` |
| Old Hawaiian | 1 | 3563 | 3.4 m → ≤ 1 cm | `61,-285,-181` | `58,-283,-182` |
| Old Hawaiian | 1 | 3564 | 2.3 m → ≤ 1 cm | `61,-285,-181` | `45,-290,-172` |
| Oman National Geodetic Datum 2014 | 4 | 7373–7376 | 405 m → ≤ 1 cm | `-346,-1,224` | `0,0,0` |
| Pulkovo 1942 | 188 | 2494–2549, 2551–2576, 2578–2599, 2601–2640, 2935, 2940, 2941, 3350–3352, 3389, 4284, 7825–7831, 28404–28432 | 33 m → 2.7 m | `24,-123,-94,-0.02,0.25,0.13,1.1` | `23.57,-140.95,-79.8,0,0.35,0.79,-0.22` |
| Pulkovo 1942 | 2 | 2936, 2937 | 18 m → ≤ 1 cm | `24,-123,-94,-0.02,0.25,0.13,1.1` | `25,-141,-78.5,0,0.35,0.736,0` |
| Pulkovo 1942 | 1 | 2938 | 22 m → ≤ 1 cm | `24,-123,-94,-0.02,0.25,0.13,1.1` | `926.4,-715.9,-186.4,-10.364,-20.78,26.452,-7.224` |
| Pulkovo 1942 | 1 | 2939 | 20 m → ≤ 1 cm | `24,-123,-94,-0.02,0.25,0.13,1.1` | `43.822,-108.842,-119.585,1.455,-0.761,0.737,0.549` |
| Qatar National Datum 1995 | 2 | 2932, 4614 | 97 cm → ≤ 1 cm | `-128,-283,22` | `-119.4248,-303.6587,-11.00061,1.164298,0.174458,1.096259,3.657065` |
| Qoornoq 1927 | 3 | 2216, 2217, 4194 | 9.5 m → ≤ 1 cm | `164,138,-189` | `163.511,127.533,-159.789,0,0,0.814,-0.6` |
| Rikets koordinatsystem 1990 | 7 | 3019–3024, 4124 | 339 m → ≤ 1 cm | `419.3836,99.3335,591.3451,-0.850389,-1.817277,7.862238,-0.99496` | `414.1,41.3,603.1,-0.855,2.141,-7.023,0` |
| Sapper Hill 1943 | 2 | 4292, 29221 | 301 m → 299 m | `-355,16,74` | `-355,21,72` |
| South American Datum 1969 | 11 | 29101, 29169–29172, 29190–29195 | 9.3 m → ≤ 1 cm | `-57,1,-41` | `-67.35,3.88,-38.22` |
| South American Datum 1969 | 1 | 5463 | 9.7 m → ≤ 1 cm | `-57,1,-41` | `-48,3,-44` |
| South American Datum 1969 | 1 | 29168 | 15 m → ≤ 1 cm | `-57,1,-41` | `-44,6,-36` |
| South American Datum 1969 | 1 | 29187 | 3.1 m → ≤ 1 cm | `-57,1,-41` | `-58,0,-44` |
| Tananarive 1925 | 3 | 4297, 29738, 29739 | 19 m → ≤ 1 cm | `-189,-242,-91` | `-198.383,-240.517,-107.909` |
| Tananarive 1925 (Paris) | 2 | 4810, 29702 | 19 m → ≤ 1 cm | `-189,-242,-91` | `-198.383,-240.517,-107.909` |
| Timbalai 1948 | 2 | 29849, 29850 | 1.9 m → ≤ 1 cm | `-689,691,-46` | `-679,669,-48` |
| Tokyo | 25 | 3092–3096, 4301, 30161–30179 | 16 m → ≤ 1 cm | `-128,481,664` | `-146.414,507.337,680.507` |
| Yacare | 1 | 4309 | 13 m → ≤ 1 cm | `-155,171,37` | `-124.45,183.74,44.64,-0.4384,0.5446,-0.9706,-2.1365` |

</details>

<details>
<summary>142 lose their shift, because PROJ uses none at the centre (15 rows)</summary>

Some of them had the right shift in part of their area, such as Guam (EPSG:4675) and central Vietnam (EPSG:3148). The README has the shifts to add there.

| Datum | CRSs | EPSG codes | Off by | Shift on master | Shift in this PR |
|---|--:|---|---|---|---|
| Beijing 1954 | 55 | 2401, 2402, 2406–2423, 2427–2442, 4214, 21413, 21416–21423, 21453, 21456–21463 | 124 m → 74 m | `-31.4,144.3,81.2` | none |
| Cape | 1 | 22275 | 107 m → ≤ 1 cm | `-136,-108,-292` | none |
| Chua | 1 | 4224 | 74 m → ≤ 1 cm | `-134,229,-29` | none |
| Corrego Alegre 1961 | 5 | 5524, 5536–5539 | 91 m → ≤ 1 cm | `-206,172,-6` | none |
| EWR2 Intermediate Reference Frame | 2 | 9763, 9766 | 125 m → ≤ 1 cm | `89.5,93.8,123.1,-1.2,0,0,0.156` | none |
| Guam 1963 | 2 | 3295, 4675 | 317 m → ≤ 1 cm | `-100,-248,259` | none |
| Hong Kong 1963 | 2 | 3407, 4738 | 399 m → ≤ 1 cm | `-156,-271,-189` | none |
| Indian 1954 | 1 | 23946 | 296 m → ≤ 1 cm | `217,823,299` | none |
| Indian 1960 | 1 | 3148 | 458 m → ≤ 1 cm | `198,881,317` | none |
| Merchich | 2 | 26194, 26195 | 276 m → ≤ 1 cm | `31,146,47` | none |
| Monte Mario (Rome) | 1 | 4806 | 71 m → ≤ 1 cm | `-225,-65,9` | none |
| MRH21 Intermediate Reference Frame | 2 | 9866, 9869 | 394 m → ≤ 1 cm | `-446.448,125.157,-542.06,20.4894,-0.1502,-0.247,-0.8421` | none |
| Point 58 | 1 | 4620 | 145 m → ≤ 1 cm | `-106,-129,165` | none |
| Sapper Hill 1943 | 1 | 29220 | 303 m → ≤ 1 cm | `-355,16,74` | none |
| Xian 1980 | 65 | 2327–2390, 4610 | 75 m → ≤ 1 cm | `24,-123,-94,-0.02,-0.25,0.13,1.1` | none |

</details>

## How it was measured

The library's strings went through proj4js. PROJ 9.9.0 had EPSG v13.111 and no grid files. I measured the 7,491 current projected and 2D geographic CRSs that PROJ can place, but not the deprecated, compound, 3D and geocentric ones. 19 of the 7,491 aren't supported by the library. The datum mapping, which is for user-defined CRSs, gets its shifts from PROJ too (432 of its 709 datums change, and 23 of those lose their shift); I didn't measure it. Shifts are `+towgs84` values, rounded here.
