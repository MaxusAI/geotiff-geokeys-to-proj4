/*
 * Prototype: ask PROJ which operation it uses from a CRS to WGS 84 at a point, and turn it into "+towgs84".
 * Input (stdin), one request per line, tab-separated:  key  crs_code  target_code  lon  lat
 *   key          an opaque label echoed back (e.g. crs:27700 or datum:6277)
 *   crs_code     EPSG code of the source CRS
 *   target_code  EPSG code of WGS 84 in the same dimension (4326, 4979 or 4978)
 *   lon, lat     the point, in degrees east of Greenwich, on the source CRS's datum; "-" or left out: the centre of
 *                the bounding box of the CRS's largest area of use
 * Output (stdout), one JSON object per line:
 *   {"key":..,"status":..,"op":..,"v":[dX,dY,dZ,rX,rY,rZ,dS] or null,"pm":deg or null,"lon":..,"lat":..}
 *   status: ok (Helmert steps summed), ballpark (PROJ shifts nothing), nostep (no shift: same datum),
 *           unexpressible (a step +towgs84 can't express exactly: only geocentric translations, Position Vector and
 *           Coordinate Frame Helmerts and longitude rotations can), inexact-inverse (a reversed rotation or scale,
 *           which isn't written either), fail (no area of use, or PROJ can't transform the CRS)
 * It does what cs2cs EPSG:<code> EPSG:<target> does: proj_create_crs_to_crs, proj_trans of the point, then
 * proj_trans_get_last_used_operation.
 */
#include <proj.h>
#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#ifndef M_PI
#define M_PI 3.14159265358979323846
#endif

static void json_str(const char *s) {
    putchar('"');
    for (; s && *s; s++) {
        if (*s == '"' || *s == '\\') printf("\\%c", *s);
        else if ((unsigned char)*s < 0x20) printf("\\u%04x", (unsigned char)*s);
        else putchar(*s);
    }
    putchar('"');
}

typedef struct {
    double v[7];
    int helmert, rotation, ballpark, other, inexact;
    double pm;
} Acc;

static int starts(const char *s, const char *p) { return s && strncmp(s, p, strlen(p)) == 0; }

/* The methods a "+towgs84" expresses exactly: translations, Position Vector, Coordinate Frame (2D, geocentric, 3D) */
static int helmert_method(int code) {
    static const int codes[] = {9603, 1031, 1035, 9606, 1033, 1037, 9607, 1032, 1038};
    for (unsigned i = 0; i < sizeof codes / sizeof *codes; i++)
        if (codes[i] == code) return 1;
    return 0;
}

static void add_step(PJ_CONTEXT *ctx, PJ *op, Acc *a) {
    PJ_TYPE t = proj_get_type(op);
    if (t == PJ_TYPE_CONCATENATED_OPERATION) {
        int n = proj_concatoperation_get_step_count(ctx, op);
        for (int i = 0; i < n; i++) {
            PJ *s = proj_concatoperation_get_step(ctx, op, i);
            add_step(ctx, s, a);
            proj_destroy(s);
        }
        return;
    }
    if (t == PJ_TYPE_CONVERSION) return;
    /* A transformation (or another operation) */
    const char *name = proj_get_name(op);
    const char *method = NULL, *method_auth = NULL, *method_code = NULL;
    proj_coordoperation_get_method_info(ctx, op, &method, &method_auth, &method_code);
    /* PROJ reverses a translation or a longitude rotation exactly, as a new operation with negated values; a Helmert
       with rotations it wraps, keeping the forward values, with the method's authority "INVERSE(EPSG)" */
    int wrapped = starts(method_auth, "INVERSE(");
    int code = method_code ? atoi(method_code) : 0;
    if (starts(name, "Ballpark") || (method && strstr(method, "Ballpark"))) {
        a->ballpark++;
        return;
    }
    if (code == 9601) {
        double value = 0, factor = 1;
        proj_coordoperation_get_param(ctx, op, 0, NULL, NULL, NULL, &value, NULL, &factor, NULL, NULL, NULL, NULL);
        double deg = value * factor * 180.0 / M_PI;
        a->pm += wrapped ? -deg : deg;
        a->rotation++;
        return;
    }
    /* PROJ's own null offset between the same datum: no shift */
    if (starts(name, "Null geographic offset") || starts(name, "Null geocentric translation")) {
        return;
    }
    double v[7];
    if (helmert_method(code) && proj_coordoperation_get_towgs84_values(ctx, op, v, 7, 0)) {
        if (wrapped) {
            /* A transformation is reversed only where that's exact (translations only) */
            if (v[3] != 0 || v[4] != 0 || v[5] != 0 || v[6] != 0) {
                a->inexact++;
                return;
            }
            for (int i = 0; i < 3; i++) v[i] = -v[i];
        }
        for (int i = 0; i < 7; i++) a->v[i] += v[i];
        a->helmert++;
        return;
    }
    a->other++;
}

int main(void) {
    PJ_CONTEXT *ctx = proj_context_create();
    PJ *deg_cs = proj_create_ellipsoidal_2D_cs(ctx, PJ_ELLPS2D_LONGITUDE_LATITUDE, "degree", 0.0174532925199433);
    char line[1024];
    while (fgets(line, sizeof line, stdin)) {
        char key[256], code[64], target[64], slon[64] = "-", slat[64] = "-";
        double lon = 0, lat = 0;
        if (sscanf(line, "%255s %63s %63s %63s %63s", key, code, target, slon, slat) < 3) {
            fprintf(stderr, "skipped, fewer than 3 fields: %s", line);
            continue;
        }
        int given = strcmp(slon, "-") != 0 && strcmp(slat, "-") != 0;
        if (!given && strcmp(slon, "-") != 0)
            fprintf(stderr, "%s: a longitude but no latitude, taking the centre\n", key);
        if (given) {
            lon = atof(slon);
            lat = atof(slat);
        }
        char src_id[80], tgt_id[80];
        snprintf(src_id, sizeof src_id, "EPSG:%s", code);
        snprintf(tgt_id, sizeof tgt_id, "EPSG:%s", target);
        const char *status = "fail", *opname = "";
        Acc a;
        memset(&a, 0, sizeof a);
        PJ *src = proj_create(ctx, src_id), *tgt = proj_create(ctx, tgt_id), *P = NULL, *op = NULL;
        PJ *datum = NULL, *lonlat = NULL, *to_src = NULL, *pmo = NULL;
        if (!src || !tgt) goto out;
        if (!given) {
            /* The centre of the bounding box of the largest area of use */
            int n = proj_get_domain_count(src), found = 0;
            double best = -1;
            for (int i = 0; i < n; i++) {
                double w, s, e, nn;
                if (!proj_get_area_of_use_ex(ctx, src, i, &w, &s, &e, &nn, NULL)) continue;
                if (w == -1000) continue;
                if (e < w) e += 360;
                double size = (e - w) * (nn - s);
                if (size > best) {
                    best = size;
                    lon = (w + e) / 2;
                    lat = round((s + nn) / 2 * 1e6) / 1e6;
                    found = 1;
                }
            }
            if (!found) goto out;
            while (lon >= 180) lon -= 360;
            while (lon < -180) lon += 360;
        }
        /* The point in the source CRS's coordinates: from a lon/lat CRS in degrees on the same datum */
        datum = proj_crs_get_datum_forced(ctx, src);
        if (!datum) datum = proj_crs_get_datum_ensemble(ctx, src);
        if (!datum) goto out;
        pmo = proj_get_prime_meridian(ctx, src);
        double pm_lon = 0, pm_factor = 1;
        if (pmo) proj_prime_meridian_get_parameters(ctx, pmo, &pm_lon, &pm_factor, NULL);
        double pm_deg = pm_lon * pm_factor * 180.0 / M_PI;
        lonlat = proj_create_geographic_crs_from_datum(ctx, "lonlat", datum, deg_cs);
        to_src = proj_create_crs_to_crs_from_pj(ctx, lonlat, src, NULL, NULL);
        if (!to_src) goto out;
        /* As cs2cs: no time */
        PJ_COORD c = proj_coord(lon - pm_deg, lat, 0, HUGE_VAL);
        PJ_COORD s = proj_trans(to_src, PJ_FWD, c);
        if (isinf(s.v[0]) || isnan(s.v[0])) goto out;
        P = proj_create_crs_to_crs_from_pj(ctx, src, tgt, NULL, NULL);
        if (!P) goto out;
        PJ_COORD r = proj_trans(P, PJ_FWD, s);
        if (isinf(r.v[0]) || isnan(r.v[0])) goto out;
        op = proj_trans_get_last_used_operation(P);
        if (!op) goto out;
        opname = proj_get_name(op);
        add_step(ctx, op, &a);
        if (a.other) status = "unexpressible";
        else if (a.inexact) status = "inexact-inverse";
        else if (a.ballpark) status = "ballpark";
        else if (!a.helmert) status = "nostep";
        else status = "ok";
    out:
        printf("{\"key\":");
        json_str(key);
        printf(",\"status\":\"%s\",\"op\":", status);
        json_str(opname);
        if (!strcmp(status, "ok") && a.helmert) {
            printf(",\"v\":[%.17g,%.17g,%.17g,%.17g,%.17g,%.17g,%.17g]", a.v[0], a.v[1], a.v[2], a.v[3], a.v[4],
                   a.v[5], a.v[6]);
        } else {
            printf(",\"v\":null");
        }
        if (a.rotation) printf(",\"pm\":%.17g", a.pm);
        else printf(",\"pm\":null");
        printf(",\"lon\":%.10g,\"lat\":%.10g", lon, lat);
        printf("}\n");
        fflush(stdout);
        proj_destroy(op);
        proj_destroy(P);
        proj_destroy(to_src);
        proj_destroy(lonlat);
        proj_destroy(pmo);
        proj_destroy(datum);
        proj_destroy(src);
        proj_destroy(tgt);
    }
    proj_destroy(deg_cs);
    proj_context_destroy(ctx);
    return 0;
}
