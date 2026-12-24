// The black hole at the middle of Galaxy: how big it is for a brain of a given size, how it is drawn,
// and the entries' light that falls into it.
import * as THREE from '../node_modules/three/build/three.module.js';

/** Its stages, by the number of entries that reach them. */
export const HOLE_STAGES = [[0, 'Spark'], [60, 'Ember'], [250, 'Whirlpool'], [900, 'Tempest'], [2500, 'Quasar'], [10000, 'Giant'], [40000, 'Titan']];

/** How big a black hole this many entries make. It never stops growing, but ever more slowly, so it always fits. */
export function holeOf(entries) {
  const n = Math.max(0, Number(entries) || 0), level = 1 - Math.exp(-((Math.log(1 + n / 8) / 5) ** 1.5));
  const at = HOLE_STAGES.findLastIndex(([from]) => n >= from);
  const rs = 0.9 + 2.5 * level, out = 5 + 8 * level; // horizon radius in world units; the disk's edge in those radii
  // topics move out as far as the disk needs
  return { level, rs, out, room: Math.max(1, (rs * out + 7) / 30), stage: at + 1, name: HOLE_STAGES[at][1], next: HOLE_STAGES[at + 1] || null };
}

export const QUAD_VERT = /* glsl */`
varying vec2 vUv;
void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;

// The black hole, ray traced per pixel. Light paths follow the exact Schwarzschild photon orbit
// equation u'' + u = 1.5 u^2 (u = 1/r, r in horizon radii), integrated with RK4 in the ray's own
// orbital plane, so the shadow, the lensed far side of the disk and the thin photon ring are all
// where they really are. The disk is crossed where the orbit plane meets it (up to 4 images); its
// texture is shaded afterwards with the pixel's true footprint, so fine detail never shimmers.
// Everything is linear light; post.js does bloom and tone mapping.
export const HOLE_FRAG = /* glsl */`
precision highp float;
varying vec2 vUv;
uniform vec3 uCamPos;
uniform mat4 uInvProj;
uniform mat4 uCamWorld;
uniform float uTime;
uniform float uCenterDepth;
uniform float uHole;
uniform float uBg;
uniform float uPix;
uniform float uScale;

#define PI 3.14159265359
uniform float uRs;      // horizon radius, in world units
uniform float uOut;     // outer edge of the disk, in horizon radii
uniform float uLevel;   // 0..1, how much it has grown: brings in heat, arms, flares and jets
const float R_IN = 2.6; // inner edge of the disk, in horizon radii
const int MAX_STEPS = 260;
const int MAX_HITS = 4;

// ---------------------------------------------------------------- noise
float hash13(vec3 p) { p = fract(p * .1031); p += dot(p, p.zyx + 31.32); return fract((p.x + p.y) * p.z); }
vec3 hash33(vec3 p) { p = fract(p * vec3(.1031, .1030, .0973)); p += dot(p, p.yxz + 33.33); return fract((p.xxy + p.yxx) * p.zyx); }

// 3D simplex noise, after Ashima Arts / Stefan Gustavson (MIT licence)
vec4 perm4(vec4 x) { return mod(((x * 34.) + 1.) * x, 289.); }
float snoise(vec3 v) {
  const vec2 C = vec2(1. / 6., 1. / 3.);
  vec3 i = floor(v + dot(v, C.yyy));
  vec3 x0 = v - i + dot(i, C.xxx);
  vec3 g = step(x0.yzx, x0.xyz);
  vec3 l = 1. - g;
  vec3 i1 = min(g.xyz, l.zxy);
  vec3 i2 = max(g.xyz, l.zxy);
  vec3 x1 = x0 - i1 + C.xxx;
  vec3 x2 = x0 - i2 + C.yyy;
  vec3 x3 = x0 - .5;
  i = mod(i, 289.);
  vec4 p = perm4(perm4(perm4(i.z + vec4(0., i1.z, i2.z, 1.)) + i.y + vec4(0., i1.y, i2.y, 1.)) + i.x + vec4(0., i1.x, i2.x, 1.));
  vec4 j = p - 49. * floor(p / 49.);
  vec4 xq = floor(j / 7.);
  vec4 yq = floor(j - 7. * xq);
  vec4 x = (xq * 2. + .5) / 7. - 1.;
  vec4 y = (yq * 2. + .5) / 7. - 1.;
  vec4 h = 1. - abs(x) - abs(y);
  vec4 b0 = vec4(x.xy, y.xy);
  vec4 b1 = vec4(x.zw, y.zw);
  vec4 s0 = floor(b0) * 2. + 1.;
  vec4 s1 = floor(b1) * 2. + 1.;
  vec4 sh = -step(h, vec4(0.));
  vec4 a0 = b0.xzyw + s0.xzyw * sh.xxyy;
  vec4 a1 = b1.xzyw + s1.xzyw * sh.zzww;
  vec3 g0 = vec3(a0.xy, h.x), g1 = vec3(a0.zw, h.y), g2 = vec3(a1.xy, h.z), g3 = vec3(a1.zw, h.w);
  vec4 nr = 1.79284291400159 - .85373472095314 * vec4(dot(g0, g0), dot(g1, g1), dot(g2, g2), dot(g3, g3));
  g0 *= nr.x; g1 *= nr.y; g2 *= nr.z; g3 *= nr.w;
  vec4 m = max(.6 - vec4(dot(x0, x0), dot(x1, x1), dot(x2, x2), dot(x3, x3)), 0.);
  m = m * m;
  return 42. * dot(m * m, vec4(dot(g0, x0), dot(g1, x1), dot(g2, x2), dot(g3, x3)));
}

// fbm whose octaves fade out once they're finer than the pixel (lod = octaves still resolved)
float fbm(vec3 p, int oct, float lod) {
  float s = 0., a = .5, norm = 0.;
  for (int i = 0; i < 6; i++) {
    if (i >= oct) break;
    float w = clamp(lod - float(i), 0., 1.);
    if (w > 0.) s += a * w * snoise(p);
    norm += a;
    p = p * 2.03 + vec3(11.3, 7.7, 5.1);
    a *= .5;
  }
  return s / norm;
}

// ---------------------------------------------------------------- sky
const vec3 MW_N = vec3(.5547, .7428, -.3753); // Milky Way plane normal, tilted across the disk

vec3 starTint(float h) {
  vec3 c = mix(vec3(1., .58, .32), vec3(1., .9, .78), smoothstep(0., .3, h));
  c = mix(c, vec3(.95, .97, 1.), smoothstep(.3, .7, h));
  return mix(c, vec3(.68, .78, 1.), smoothstep(.72, 1., h));
}

// One layer of point stars. Stars are unresolved, so each is drawn as a point in *screen* space: the
// offset to the star is mapped back through this pixel's lensing Jacobian (jx, jy = change of the
// sky direction per pixel; Gi = inverse of its Gram matrix), and the star brightens by the lensing
// magnification mu. Where a pixel covers a large part of a cell, the layer melts into its average glow.
vec3 starLayer(vec3 d, vec3 jx, vec3 jy, mat2 Gi, float mu, float fpA, float ring, float scale, float density, float flux) {
  float lod = max(smoothstep(.25, .6, fpA * scale), ring);
  float opx = uPix * uScale * scale;                       // one screen pixel, in cells
  float avg = density * flux * (.12 + 2.4 / 8.) * opx * opx;
  vec3 p = d * scale;
  vec3 id = floor(p);
  if (hash13(id + scale * .37) > density) return vec3(avg * lod);
  vec3 h = hash33(id + 11.7);
  vec3 sd = normalize(id + .15 + .7 * h);
  if (any(notEqual(floor(sd * scale), id))) return vec3(avg * lod);
  vec3 dl = sd - d;
  vec2 px = Gi * vec2(dot(jx, dl), dot(jy, dl));          // offset to the star, in render pixels
  float sp = .55 * uScale;                                  // star spread: ~half a screen pixel
  float m = hash13(id * 1.73 + 3.1);
  float bright = flux * (.12 + 2.4 * pow(m, 7.));
  vec3 star = starTint(fract(m * 13.37 + h.x)) * bright * mu * uScale * uScale
            * exp(-.5 * dot(px, px) / (sp * sp)) / (6.2832 * sp * sp);
  return mix(star, vec3(avg), lod);
}

vec3 sky(vec3 d, vec3 jx, vec3 jy) {
  float g00 = dot(jx, jx), g01 = dot(jx, jy), g11 = dot(jy, jy);
  float det = max(g00 * g11 - g01 * g01, 1e-24);
  mat2 Gi = mat2(g11, -g01, -g01, g00) / det;
  float area = sqrt(det);                                   // solid angle of this pixel on the sky
  float muRaw = uPix * uPix / area;                         // lensing magnification
  float mu = min(muRaw, 12.);
  float fpA = sqrt(area);
  float fp = max(sqrt(max(g00, g11)), uPix * .5);           // widest extent, for the clouds' detail
  float lat = dot(d, MW_N);
  float band = exp(-lat * lat * 40.);
  float halo = exp(-lat * lat * 7.);
  float lodN = log2(.16 / max(fp, 1e-6));
  vec3 col = vec3(0.);
  if (halo > .01) { // the band's clouds and dust lanes, only where the band is
    float n = fbm(d * 3.1 + vec3(3.7, 1.3, 8.1), 5, lodN) * 2.;
    float clouds = smoothstep(-.6, .8, n);
    col = vec3(1., .8, .6) * band * (.15 + clouds) * .0085
        + vec3(.75, .8, 1.) * halo * (.3 + .7 * clouds) * .0018;
    if (band > .02) {
      float lane = fbm(d * 7.3 + vec3(n * .4, 0., 0.), 4, lodN - 1.) * 2.;
      col *= 1. - .8 * smoothstep(-.1, .5, lane) * band;
    }
  }
  float w = fbm(d * 1.6 + vec3(9.2, 4.1, 2.7), 3, lodN + 1.) * 2.;
  col += vec3(.5, .52, .62) * pow(max(w, 0.), 2.5) * .0012;
  // past ~6x magnification, star images crowd onto the Einstein ring and blend into its glow
  float ring = smoothstep(5., 16., muRaw);
  col += starLayer(d, jx, jy, Gi, mu, fpA, ring, 36., .2, 2.2);
  col += starLayer(d, jx, jy, Gi, mu, fpA, ring, 88., .16, .42);
  col += starLayer(d, jx, jy, Gi, mu, fpA, ring, 205., .1, .13);
  col += starLayer(d, jx, jy, Gi, mu, fpA, ring, 470., .5 * (.1 + band), .06);
  return col;
}

// ---------------------------------------------------------------- accretion disk
// observed temperature (1 = inner edge, at rest) to colour, linear
vec3 diskColor(float T) {
  vec3 c = vec3(.2, .04, .008);
  c = mix(c, vec3(.92, .25, .05), smoothstep(.16, .4, T));
  c = mix(c, vec3(1., .56, .22), smoothstep(.36, .66, T));
  c = mix(c, vec3(1., .82, .58), smoothstep(.62, 1.02, T));
  return mix(c, vec3(.88, .93, 1.), smoothstep(1.15, 1.9, T));
}

// clumps, orbit-long streaks and fine filaments, each faded by the pixel footprint fp (in Rs)
float diskPattern(float ang, float r, float fp, float seed) {
  vec2 cs = vec2(cos(ang), sin(ang));
  float big = fbm(vec3(cs * 1.5, r * .7) + seed, 4, log2(.9 / fp)) * 2.;
  float str = fbm(vec3(cs * 2.4, r * 6.2) + vec3(seed * 1.31) + big * .45, 5, log2(.15 / fp)) * 2.;
  float lodF = log2(.05 / fp);
  float fil = fbm(vec3(cs * 3.6, r * 18.) + vec3(seed * .77) + str * .3, 3, lodF) * 2.;
  float ridge = 1. - abs(fil);
  ridge = mix(.4, ridge * ridge * ridge, clamp(lodF, 0., 1.));
  float b = clamp(.5 + .5 * big, 0., 1.);
  float s = clamp(.5 + .5 * str, 0., 1.);
  return (.3 + 1.6 * b * b) * (.3 + 1.4 * s * s) + .55 * ridge * s;
}

// The disk turns differentially (inner gas faster). Two pattern layers each wind up for one period
// and cross-fade, so the texture flows forever without winding into ever-finer grooves.
float diskDensity(vec2 xz, float r, float fp) {
  float phi = atan(xz.y, xz.x);
  float om = 1.7 / (r * sqrt(r));
  const float P = 14.;
  float t = uTime / P;
  float c0 = floor(t), c1 = floor(t + .5);
  float f0 = t - c0, f1 = t + .5 - c1;
  float w0 = 1. - abs(2. * f0 - 1.);
  float w1 = 1. - w0;
  float d0 = 0., d1 = 0.;
  if (w0 > .002) d0 = diskPattern(phi - om * f0 * P - c0 * 2.39996, r, fp, fract(c0 * .61803) * 89.);
  if (w1 > .002) d1 = diskPattern(phi - om * f1 * P - c1 * 2.39996, r, fp, fract(c1 * .61803 + .5) * 89.);
  const float mean = .95;
  return max(mean + ((d0 - mean) * w0 + (d1 - mean) * w1) / sqrt(w0 * w0 + w1 * w1), 0.);
}

// emitted light (premultiplied) and opacity where a ray crosses the disk.
// g = observed / emitted frequency: gravitational redshift and Doppler shift of the orbiting gas.
vec4 shadeDisk(vec2 xz, float r, float cosT, float fp, float ell) {
  float x = r / R_IN;
  float prof = smoothstep(1., 1.04, x) * (1. - smoothstep(uOut * .34, uOut * .95, r));
  if (prof <= 0.) return vec4(0.);
  float dens = diskDensity(xz, r, fp);
  float phi = atan(xz.y, xz.x);
  // two arms wound into the gas
  float arm = .5 + .5 * cos(2. * phi - uTime * .11 + 6.5 * log(r));
  dens *= mix(1., .4 + 1.35 * arm * arm, .75 * smoothstep(.24, .5, uLevel));
  // flares: knots of hot gas carried round with the disk, each smearing out into a tail
  float hot = 0.;
  for (int i = 0; i < 6; i++) {
    float k = float(i), on = clamp((uLevel - .42) * 16. - k, 0., 1.);
    if (on <= 0.) break;
    float rh = R_IN * (1.2 + .34 * k + .1 * sin(k * 3.7));
    float da = phi - k * 2.4 - uTime * 1.7 / (rh * sqrt(rh));
    da = atan(sin(da), cos(da));
    float along = da / (da < 0. ? .85 : .14), across = (r - rh) / (.05 * rh);
    hot += on * (.55 + .45 * sin(uTime * .8 + k * 2.3)) * exp(-along * along - across * across);
  }
  float om = sqrt(.5 / (r * r * r));
  float g = clamp(sqrt(max(1. - 1.5 / r, .02)) / max(1. - om * ell, .05), .25, 3.);
  // a small one glows like embers, a big one runs white hot
  vec3 col = diskColor(mix(.74, 1.46, uLevel) * pow(x, mix(-.62, -.86, uLevel)) * pow(g, .6) + .35 * hot);
  float I = mix(1.5, 3.3, uLevel) * pow(x, mix(-2.2, -2.7, uLevel)) * pow(g, 1.7) * (1. + 1.3 * exp(-(x - 1.) * 26.)) * (1. + 5. * hot);
  float tau = (.4 + 1.1 * dens) * prof / max(cosT, .07);
  float a = 1. - exp(-tau);
  return vec4(col * I * (.2 + .8 * dens) * a, a);
}

// ---------------------------------------------------------------- jets
// Light thrown out along the axis. Away from the hole a ray is nearly straight, so what it meets is
// worked out where it passes closest to the axis: a hot core with knots racing up it, and three
// field lines twisted around it. reach / through: the disk may stand in front of the far one.
vec3 jets(vec3 ro, vec3 rd, float reach, float through) {
  float on = smoothstep(.56, .72, uLevel), k = dot(rd.xz, rd.xz);
  if (on <= 0. || k < 1e-4) return vec3(0.);
  float s = -dot(ro.xz, rd.xz) / k;
  if (s <= 0.) return vec3(0.);
  float y = ro.y + s * rd.y, ay = abs(y), side = sign(y);
  float w = .2 + .23 * sqrt(ay);
  float q = (ro.x * rd.z - ro.z * rd.x) / (sqrt(k) * w);
  if (abs(q) > 2.6) return vec3(0.);
  float len = uOut * mix(.7, 1.7, uLevel);
  float fall = smoothstep(2.4, 7., ay) * exp(-ay / len * 2.6);
  float flow = uTime * 1.5;
  float knots = pow(.5 + .5 * sin(ay * .95 - flow * 1.4 + 1.3 * sin(ay * .31 + side)), 5.);
  float n = .5 + .5 * snoise(vec3(q * 1.1, ay * .55 - flow * .8, side * 7.));
  float lines = 0.;
  for (int i = 0; i < 3; i++) {
    float a = 4.6 * sqrt(ay) - flow * .7 + float(i) * 2.0944;
    float d = (q - .8 * sin(a)) * 6.5;
    lines += (.55 + .45 * cos(a)) * exp(-d * d);
  }
  float I = exp(-q * q * 9.) * (.2 + 1.3 * knots) + exp(-q * q * 1.6) * .07 * (.25 + n) + lines * .42 * (.3 + n);
  I *= pow(1. / (1. + .5 * side * rd.y), 2.4) * fall * on; // the one coming towards you is brighter
  return mix(vec3(.26, .42, 1.), vec3(.7, .82, 1.), exp(-q * q * 9.) * (.3 + .7 * knots)) * I * (s > reach ? through : 1.);
}

// one step of h radians along a light path: (u, du) by RK4
vec2 bend(vec2 st, float h) {
  vec2 k1 = vec2(st.y, 1.5 * st.x * st.x - st.x);
  vec2 q = st + .5 * h * k1;
  vec2 k2 = vec2(q.y, 1.5 * q.x * q.x - q.x);
  q = st + .5 * h * k2;
  vec2 k3 = vec2(q.y, 1.5 * q.x * q.x - q.x);
  q = st + h * k3;
  vec2 k4 = vec2(q.y, 1.5 * q.x * q.x - q.x);
  return st + h / 6. * (k1 + 2. * k2 + 2. * k3 + k4);
}

void main() {
  vec2 ndc = vUv * 2. - 1.;
  vec4 v = uInvProj * vec4(ndc, 1., 1.);
  vec3 rd = normalize((uCamWorld * vec4(normalize(v.xyz / v.w), 0.)).xyz);

  vec4 hA[MAX_HITS];   // disk crossings: x, z, r, |cos| to the disk normal
  float hD[MAX_HITS];  // path length from the camera to each crossing
  for (int k = 0; k < MAX_HITS; k++) { hA[k] = vec4(0.); hD[k] = 1.; }
  int nh = 0;
  bool captured = false;
  float glow = 0.;
  float ell = 0.;
  float impact = 0.;     // how far from the middle the ray was aimed, in horizon radii
  vec3 dir = rd;

  if (uHole > .01) {
    vec3 ro = uCamPos / uRs;
    float r0 = max(length(ro), 1.6);
    vec3 e1 = ro / length(ro);
    float c = dot(rd, e1);
    vec3 nv = cross(e1, rd);
    float s = length(nv);
    if (s < 1e-5) {
      captured = c < 0.;
    } else {
      // orbital plane basis: e1 toward the camera, e2 along the ray's sense of motion
      vec3 n = nv / s;
      vec3 e2 = cross(n, e1);
      float u = 1. / r0;
      float lapse = sqrt(max(1. - u, 1e-4));
      float b = s / (u * lapse);            // impact parameter
      impact = b;
      ell = b * n.y;                        // photon angular momentum about the disk axis
      float du = -u * lapse * c / s;
      float phi = 0.;
      float phiN = atan(-e1.y, e2.y);       // where the orbit plane crosses the disk plane
      if (phiN < 1e-4) phiN += PI;
      if (phiN < 1e-4) phiN += PI;
      float uEsc = 1. / max(r0 * 1.05, 45.);
      float path = 0.;
      bool done = false;
      for (int i = 0; i < MAX_STEPS; i++) {
        float h = mix(.2, .05, smoothstep(.04, .5, u));
        vec2 st = vec2(u, du);
        vec2 sn = bend(st, h);
        float rr = 1. / max(u, 1e-3);
        float seg = h * rr * sqrt(1. + du * du / max(u * u, 1e-6));
        if (phiN <= phi + h) {
          float t = (phiN - phi) / h;
          float t2 = t * t, t3 = t2 * t;
          float uc = (2. * t3 - 3. * t2 + 1.) * st.x + (t3 - 2. * t2 + t) * h * st.y
                   + (3. * t2 - 2. * t3) * sn.x + (t3 - t2) * h * sn.y;
          if (uc > 0. && nh < MAX_HITS) {
            float rc = 1. / uc;
            if (rc > R_IN * .98 && rc < uOut) {
              float duc = mix(st.y, sn.y, t);
              vec3 er = cos(phiN) * e1 + sin(phiN) * e2;
              vec3 dl = normalize(-duc * er + uc * cross(n, er));
              vec3 P = rc * er;
              hA[nh] = vec4(P.x, P.z, rc, abs(dl.y));
              hD[nh] = path + seg * t;
              nh++;
            }
          }
          phiN += PI;
        }
        float dr = rr - 1.5;
        glow += h * rr * exp(-dr * dr * 60.);   // light trapped near the photon sphere
        path += seg;
        bool out_ = sn.x < uEsc && sn.y < 0.;
        if (out_) { h *= clamp((st.x - uEsc) / max(st.x - sn.x, 1e-6), 0., 1.); sn = bend(st, h); } // stop right at the edge, or neighbouring rays end apart
        phi += h;
        u = sn.x;
        du = sn.y;
        if (u >= 1.) { captured = true; done = true; break; }
        if (out_) { done = true; break; }
      }
      if (!done) captured = true;             // still circling the photon sphere
      // keep the shadow truly black: only rays that skim the photon sphere keep their glow
      if (captured) glow *= exp(-pow((b - 2.5981) / .045, 2.));
      if (!captured) {
        vec3 er = cos(phi) * e1 + sin(phi) * e2;
        dir = normalize(-du * er + max(u, 0.) * cross(n, er));
        // the small remaining bend out to infinity (weak field)
        float sA = dot(er, dir) / max(u, 1e-4);
        float al = (1. - sA / sqrt(sA * sA + b * b)) / max(b, 1e-3);
        dir = normalize(dir * cos(al) + cross(n, dir) * sin(al));
      }
    }
  }

  // pixel footprints, taken in uniform control flow
  float fp0 = max(length(dFdx(hA[0].xy)), length(dFdy(hA[0].xy)));
  float fp1 = max(length(dFdx(hA[1].xy)), length(dFdy(hA[1].xy)));
  float fp2 = max(length(dFdx(hA[2].xy)), length(dFdy(hA[2].xy)));
  float fp3 = max(length(dFdx(hA[3].xy)), length(dFdy(hA[3].xy)));
  vec3 jx = dFdx(dir), jy = dFdy(dir);       // how the (lensed) sky direction changes per pixel

  vec3 col = vec3(0.);
  float T = 1.;
  if (uHole > .01) {
    vec3 acc = vec3(0.);
    float past = 1.;          // light left after the first crossing
    for (int k = 0; k < MAX_HITS; k++) {
      if (k >= nh) break;
      float fd = k == 0 ? fp0 : k == 1 ? fp1 : k == 2 ? fp2 : fp3;
      float fb = uPix * hD[k] / max(hA[k].w, .12);
      vec4 dsk = shadeDisk(hA[k].xy, hA[k].z, hA[k].w, clamp(fd, fb * .5, fb * 30.), ell);
      acc += T * dsk.rgb;
      T *= 1. - dsk.a;
      if (k == 0) past = T;
      if (T < .002) break;
    }
    acc += T * vec3(1., .8, .58) * glow * .07;
    acc += jets(uCamPos / uRs, rd, nh > 0 ? hD[0] : 1e9, past);
    col = acc * uHole;
  }
  if (uBg > .003 && !captured) col += T * sky(dir, jx, jy) * uBg; // dir is the ray itself while there is no hole
  // how much of the glow around it may reach the middle: its shadow stays black
  gl_FragColor = vec4(col, captured ? 1. - T * uHole * (1. - smoothstep(1.6, 2.58, impact)) : 1.);
  gl_FragDepth = (uHole > .05 && (captured || T < .55)) ? uCenterDepth : 1.;
}`;

/** What passes in front of its shadow fades there. at: a place seen from the camera. */
export const SHADOW_GLSL = /* glsl */`
float clearOf(vec3 at, vec3 hole, float rs) {
  float far = length(hole);
  vec3 h = hole / far;
  float ds = dot(at, h);
  return smoothstep(2.3, 3.6, length(at - h * ds) / max(ds, .01) * far / rs);
}`;

// Grains of the entries' own light, drawn out of every topic and wound down into the disk. Behind the
// hole they are seen where its gravity bends their light to (the first image of a thin lens).
const FEED_VERT = /* glsl */`${SHADOW_GLSL}
attribute vec3 aHome;     // the topic it leaves
attribute vec3 aCol;
attribute vec3 aOff;
attribute vec3 aRnd;
uniform float uTime;
uniform float uRs;
uniform float uOut;
uniform float uAlpha;
uniform float uPR;
uniform float uScale;
uniform float uSize;
varying vec3 vCol;
varying float vA;
void main() {
  float u = fract(aRnd.x + uTime * (.009 + .007 * aRnd.y));
  float from = length(aHome.xz), to = uRs * mix(2.8, uOut * .8, aRnd.z * aRnd.z);
  float e = pow(u, 1.5), r = mix(from, to, e);
  float th = atan(aHome.z, aHome.x) + 2.7 * log(max(from, to) / r);
  vec3 p = vec3(cos(th) * r, aHome.y * pow(1. - e, 2.4), sin(th) * r) + aOff * mix(4.6, .16 * uRs, pow(e, .6));
  vec4 mv = modelViewMatrix * vec4(p, 1.);
  vec3 hole = (modelViewMatrix * vec4(0., 0., 0., 1.)).xyz;
  float dl = length(hole);
  vec3 h = hole / dl;
  float ds = dot(mv.xyz, h);
  if (ds > dl) {
    vec3 off = mv.xyz - h * ds;
    float b = length(off) / ds, ring = 2. * uRs * (ds - dl) / (dl * ds);
    mv.xyz = h * ds + off * (.5 * (b + sqrt(b * b + 4. * ring)) / max(b, 1e-5));
  }
  gl_Position = projectionMatrix * mv;
  float ps = uSize * (.7 + .6 * aRnd.y) * uPR * 300. / -mv.z, least = 1.5 * uScale;
  gl_PointSize = clamp(max(ps, least), 0., 60. * uPR);
  vCol = mix(aCol, vec3(1., .72, .42), .75 * smoothstep(.55, 1., e));
  vA = uAlpha * smoothstep(0., .14, u) * (1. - smoothstep(.93, 1., u)) * (.45 + .9 * e) * (.35 + .65 * aRnd.z) * clearOf(mv.xyz, hole, uRs);
  if (vA < .004) gl_Position = vec4(2., 2., 2., 1.);
}`;
const FEED_FRAG = /* glsl */`
varying vec3 vCol;
varying float vA;
void main() {
  float d = length(gl_PointCoord - .5) * 2.;
  if (d > 1.) discard;
  gl_FragColor = vec4(pow(vCol, vec3(2.2)) * 2.1 * exp(-d * d * 5.) * vA, 1.);
}`;

export function holeFeed() {
  const feed = new THREE.Points(new THREE.BufferGeometry(), new THREE.ShaderMaterial({
    vertexShader: FEED_VERT, fragmentShader: FEED_FRAG,
    uniforms: Object.fromEntries(['uTime', 'uRs', 'uOut', 'uAlpha', 'uPR', 'uScale', 'uSize'].map((k) => [k, { value: 1 }])),
    blending: THREE.AdditiveBlending, transparent: true, depthWrite: false,
  }));
  feed.frustumCulled = false;
  feed.visible = false;
  return feed;
}

/** What falls in: a few grains of every entry, in its colour, from where its topic sits. */
export function fillFeed(feed, entries, random) {
  const n = entries.length ? Math.min(26000, Math.max(300, entries.length * 6)) : 0;
  const home = new Float32Array(n * 3), col = new Float32Array(n * 3), off = new Float32Array(n * 3), rnd = new Float32Array(n * 3);
  const bell = () => random() + random() + random() - 1.5;
  for (let i = 0; i < n; i++) {
    const e = entries[i % entries.length];
    home.set(e.home, i * 3); col.set(e.colour, i * 3);
    off.set([bell(), bell(), bell()], i * 3); rnd.set([random(), random(), random()], i * 3);
  }
  feed.geometry.dispose();
  feed.geometry = new THREE.BufferGeometry();
  for (const [name, list] of [['position', home], ['aHome', home], ['aCol', col], ['aOff', off], ['aRnd', rnd]]) feed.geometry.setAttribute(name, new THREE.BufferAttribute(list, 3));
}
