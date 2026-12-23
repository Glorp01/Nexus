// Models the human figure of the Body view and writes it to renderer/body-mesh.js as a cloud of points.
//   node scripts/make-body.mjs
// Nothing is traced or downloaded: every bone is a shape described below by its size and place, in
// centimetres, for someone 175 cm tall. x is to the side, y up from the floor, z forward.
// Each shape is a distance function; points are spread evenly over the place where it is zero.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const OUT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'renderer', 'body-mesh.js');
let seed = 7;
const rnd = () => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const clamp = (x, a, b) => Math.min(b, Math.max(a, x)), lerp = (a, b, t) => a + (b - a) * t, ease = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]], dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2], len = (a) => Math.hypot(a[0], a[1], a[2]);
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

// ------------------------------------------------------------ shapes
const ball = (c, r) => (p) => len(sub(p, c)) - r;
const egg = (c, r) => (p) => { // an ellipsoid
  const x = (p[0] - c[0]) / r[0], y = (p[1] - c[1]) / r[1], z = (p[2] - c[2]) / r[2], k0 = Math.hypot(x, y, z), k1 = Math.hypot(x / r[0], y / r[1], z / r[2]);
  return k1 < 1e-9 ? -Math.min(...r) : (k0 * (k0 - 1)) / k1;
};
const rod = (a, b, ra, rb = ra) => { // thicker at one end than the other
  const ba = sub(b, a), l2 = dot(ba, ba);
  return (p) => { const pa = sub(p, a), t = clamp(dot(pa, ba) / l2, 0, 1); return Math.hypot(pa[0] - ba[0] * t, pa[1] - ba[1] * t, pa[2] - ba[2] * t) - lerp(ra, rb, t); };
};
/** A long bone: a narrow shaft that swells toward both ends. */
const bone = (a, b, ends, mid, ra = ends, sharp = 3.2) => {
  const ba = sub(b, a), l2 = dot(ba, ba);
  return (p) => { const pa = sub(p, a), t = clamp(dot(pa, ba) / l2, 0, 1), k = Math.abs(2 * t - 1) ** sharp, r = lerp(mid, t < 0.5 ? ra : ends, k); return Math.hypot(pa[0] - ba[0] * t, pa[1] - ba[1] * t, pa[2] - ba[2] * t) - r; };
};
const chain = (pts, r) => any(...pts.slice(1).map((b, i) => rod(pts[i], b, Array.isArray(r) ? r[i] : r, Array.isArray(r) ? r[i + 1] : r)));
const plate = (a, b, c, r) => { // a triangle with some thickness
  const ba = sub(b, a), cb = sub(c, b), ac = sub(a, c), n = cross(ba, ac), d2 = (v) => dot(v, v), n2 = d2(n), sba = cross(ba, n), scb = cross(cb, n), sac = cross(ac, n);
  const edge = (e, q) => { const t = clamp(dot(e, q) / d2(e), 0, 1); return d2([e[0] * t - q[0], e[1] * t - q[1], e[2] * t - q[2]]); };
  return (p) => { const pa = sub(p, a), pb = sub(p, b), pc = sub(p, c), inside = Math.sign(dot(sba, pa)) + Math.sign(dot(scb, pb)) + Math.sign(dot(sac, pc)) >= 2; return Math.sqrt(inside ? dot(n, pa) ** 2 / n2 : Math.min(edge(ba, pa), edge(cb, pb), edge(ac, pc))) - r; };
};
const smin = (a, b, k) => { const h = Math.max(k - Math.abs(a - b), 0) / k; return Math.min(a, b) - h * h * k * 0.25; };
const any = (...f) => (p) => { let d = Infinity; for (const g of f) d = Math.min(d, g(p)); return d; };
const melt = (k, ...f) => (p) => { let d = f[0](p); for (let i = 1; i < f.length; i++) d = smin(d, f[i](p), k); return d; };
const cut = (k, f, ...holes) => (p) => { let d = f(p); for (const h of holes) d = -smin(-d, h(p), k); return d; };
const both = (f) => (p) => f([Math.abs(p[0]), p[1], p[2]]); // the same on the left and the right

// ------------------------------------------------------------ spreading points over a shape
const points = []; // { p, n, tone, part }
/** Points about `gap` apart over the surface of f inside a box, darker where the surface is sunken. */
function spread(part, f, lo, hi, gap, { mirror = false, tone = 1, hollow = 1.6 } = {}) {
  const grad = (p, e = 0.02) => { const g = [f([p[0] + e, p[1], p[2]]) - f([p[0] - e, p[1], p[2]]), f([p[0], p[1] + e, p[2]]) - f([p[0], p[1] - e, p[2]]), f([p[0], p[1], p[2] + e]) - f([p[0], p[1], p[2] - e])], l = len(g) || 1; return [g[0] / l, g[1] / l, g[2] / l, l / (2 * e)]; };
  let made = 0;
  for (let x = lo[0]; x < hi[0]; x += gap) for (let y = lo[1]; y < hi[1]; y += gap) for (let z = lo[2]; z < hi[2]; z += gap) {
    const mid = [x + gap / 2, y + gap / 2, z + gap / 2];
    if (Math.abs(f(mid)) > gap * 1.1) continue;
    let p = [x + rnd() * gap, y + rnd() * gap, z + rnd() * gap], n;
    for (let i = 0; i < 5; i++) { const d = f(p); n = grad(p); const k = d / Math.max(n[3], 0.35); p = [p[0] - n[0] * k, p[1] - n[1] * k, p[2] - n[2] * k]; }
    if (Math.abs(f(p)) > 0.05 || p[0] < x - gap * 0.05 || p[0] > x + gap * 1.05 || p[1] < y - gap * 0.05 || p[1] > y + gap * 1.05 || p[2] < z - gap * 0.05 || p[2] > z + gap * 1.05) continue; // one point for each cell the surface crosses
    n = grad(p);
    let open = 0; for (const d of [0.5, 1, 1.9]) open += clamp(f([p[0] + n[0] * d * hollow / 1.6, p[1] + n[1] * d * hollow / 1.6, p[2] + n[2] * d * hollow / 1.6]) / (d * hollow / 1.6), 0, 1) / 3;
    const t = tone * (0.12 + 0.88 * open ** 1.7);
    points.push({ p, n, tone: t, part }); made++;
    if (mirror) { points.push({ p: [-p[0], p[1], p[2]], n: [-n[0], n[1], n[2]], tone: t, part }); made++; }
  }
  return made;
}
/** A flattened tube along a path, for the ribs: `flat` is its height against its thickness. */
function strap(part, at, out, thick, tall, gap, { mirror = false, tone = () => 1 } = {}) {
  let L = 0, q = at(0); for (let i = 1; i <= 60; i++) { const w = at(i / 60); L += len(sub(w, q)); q = w; }
  const round = Math.PI * (thick + tall) * 1.05, n = Math.round((L * round) / (gap * gap));
  for (let i = 0; i < n; i++) {
    const t = (i + rnd()) / n, a = rnd() * Math.PI * 2, c = at(t), d = sub(at(Math.min(1, t + 0.01)), at(Math.max(0, t - 0.01))), l = len(d), way = d.map((v) => v / l), o = out(t), up = cross(way, o);
    const ul = len(up), u = up.map((v) => v / ul), s = cross(u, way), x = Math.cos(a), y = Math.sin(a);
    const p = [0, 1, 2].map((k) => c[k] + s[k] * x * thick + u[k] * y * tall), nn = [0, 1, 2].map((k) => s[k] * x / thick + u[k] * y / tall), nl = len(nn), m = nn.map((v) => v / nl);
    for (const e of mirror ? [1, -1] : [1]) points.push({ p: [p[0] * e, p[1], p[2]], n: [m[0] * e, m[1], m[2]], tone: tone(t), part });
  }
}

// ------------------------------------------------------------ the skull
{
  const o = [0, 165, 0], at = (x, y, z) => [x + o[0], y + o[1], z + o[2]];
  const vault = melt(2.6, egg(at(0, 2.5, -1.7), [7.2, 7.2, 8.9]), egg(at(0, 2.2, 3.0), [5.9, 6.0, 5.4]));
  const face = melt(1.1, egg(at(0, -4.3, 4.6), [3.5, 3.0, 3.6]), rod(at(0, 0.2, 7.9), at(0, -1.7, 9.0), 0.62, 0.5),
    both(rod(at(1.0, 0.9, 7.9), at(4.7, 0.95, 6.5), 0.72, 0.62)), both(rod(at(4.7, 0.95, 6.5), at(5.7, -1.2, 5.0), 0.6, 0.55)),
    both(rod(at(3.4, -3.0, 6.9), at(5.6, -2.5, 5.0), 0.85, 0.85)));
  const arch = both(chain([at(5.6, -2.4, 5.0), at(6.75, -2.5, 3.0), at(7.0, -2.4, 0.9), at(6.6, -2.2, -0.6)], [0.75, 0.5, 0.45, 0.5]));
  const mastoid = both(egg(at(5.5, -4.2, -2.2), [1.15, 2.1, 1.3]));
  const solid = melt(0.9, vault, face, arch, mastoid);
  const skull = cut(0.45, solid,
    both(egg(at(3.15, -0.85, 7.5), [1.95, 1.72, 3.6])),                      // the eyes
    both(rod(at(0.55, -3.55, 8.8), at(0.32, -2.1, 8.9), 0.72, 0.42)),        // the nose
    both(egg(at(7.6, 0.4, 3.4), [1.5, 3.4, 2.6])),                           // the temples
    egg(at(0, -7.6, -0.6), [4.6, 3.4, 5.0]));                                // hollow behind the jaw
  spread('skull', skull, at(-8, -8, -11.5), at(8, 10.5, 10.5), 0.31, { hollow: 2.2 });
  const row = (y, w, z0, r, n, h) => any(...Array.from({ length: n }, (_, i) => { const a = ((i + 0.5) / n) * 2 - 1, x = Math.sin(a * 1.42) * w, z = z0 - (1 - Math.cos(a * 1.42)) * 4.3; return egg(at(x, y, z), [r * (Math.abs(a) > 0.5 ? 1.15 : 1), h, r]); }));
  spread('skull', row(-6.95, 2.95, 7.75, 0.3, 14, 0.62), at(-4, -8, 2.5), at(4, -6, 8.8), 0.2, { tone: 1.25, hollow: 0.5 });
  const jaw = melt(0.9, both(chain([at(0, -10.1, 7.3), at(2.5, -9.8, 6.5), at(4.4, -8.9, 3.4), at(5.3, -7.6, 0.7)], [0.95, 0.85, 0.8, 0.75])), egg(at(0, -10.3, 7.7), [1.7, 1.0, 0.95]),
    both(plate(at(5.3, -7.6, 0.7), at(5.75, -2.9, -0.5), at(5.45, -3.6, 2.3), 0.33)), both(plate(at(5.3, -7.6, 0.7), at(5.45, -3.6, 2.3), at(4.7, -8.0, 2.9), 0.36)), both(rod(at(5.75, -2.9, -0.6), at(5.75, -2.6, -0.5), 0.62)),
    both(chain([at(0, -9.0, 7.2), at(2.3, -8.8, 6.2), at(3.8, -8.3, 3.4)], [0.62, 0.55, 0.5])));
  spread('jaw', jaw, at(-7, -12, -1.8), at(7, -2, 9.2), 0.32, { hollow: 1.6 });
  spread('jaw', row(-8.15, 2.75, 7.5, 0.27, 14, 0.52), at(-4, -9, 2.5), at(4, -7.4, 8.4), 0.2, { tone: 1.2, hollow: 0.5 });
}

// ------------------------------------------------------------ the spine: 24 vertebrae, sacrum and tail
const spineAt = (y) => { // how far forward the front of the backbone sits at a height
  const pts = [[84, -6.5], [90, -6.2], [96, -3.6], [103, -1.7], [111, -3.2], [122, -6.6], [131, -7.3], [140, -5.0], [148, -2.2], [159, -2.3]];
  let i = 0; while (i < pts.length - 2 && y > pts[i + 1][0]) i++;
  const [a, b] = [pts[i], pts[i + 1]], [z0, z1] = [pts[Math.max(0, i - 1)], pts[Math.min(pts.length - 1, i + 2)]], h = b[0] - a[0], t = clamp((y - a[0]) / h, 0, 1), m0 = ((b[1] - z0[1]) / (b[0] - z0[0])) * h, m1 = ((z1[1] - a[1]) / (z1[0] - a[0])) * h;
  return (2 * t ** 3 - 3 * t ** 2 + 1) * a[1] + (t ** 3 - 2 * t ** 2 + t) * m0 + (3 * t ** 2 - 2 * t ** 3) * b[1] + (t ** 3 - t ** 2) * m1;
};
const discs = []; // [middle height, half height] from the neck down
{
  let y = 159.4;
  for (let i = 0; i < 24; i++) { const h = i < 7 ? 1.95 : i < 19 ? lerp(2.05, 2.85, (i - 7) / 11) : lerp(3.55, 3.8, (i - 19) / 4); discs.push([y - h / 2, h / 2]); y -= h; }
}
const back = (i) => { const y = discs[i][0]; return [0, y, spineAt(y)]; };
discs.forEach(([y, h], i) => {
  const c = back(i), C = i < 7, T = i >= 7 && i < 19, k = C ? i / 6 : T ? (i - 7) / 11 : (i - 19) / 4;
  const rx = C ? lerp(1.15, 1.45, k) : T ? lerp(1.4, 2.0, k) : lerp(2.25, 2.55, k), rz = C ? 0.85 : T ? lerp(1.15, 1.6, k) : 1.75, tall = h * 0.76;
  const body = (p) => { const x = (p[0] - c[0]) / rx, z = (p[2] - c[2]) / rz, w = 1 - 0.1 * (1 - ((p[1] - y) / tall) ** 2), r = (Math.hypot(x, z) / Math.max(w, 0.5) - 1) * Math.min(rx, rz), v = Math.abs(p[1] - y) - tall; return Math.min(Math.max(r, v), 0) + Math.hypot(Math.max(r, 0), Math.max(v, 0)) - 0.08; };
  const wide = C ? lerp(2.4, 2.9, k) : T ? lerp(3.4, 2.5, k) : 4.0, b = rz + (C ? 1.0 : 1.15), r = C ? 0.36 : T ? 0.46 : 0.5;
  const side = both(rod([0.9, y + 0.1, c[2] - b * 0.72], [wide, y + (T ? 0.35 : 0), c[2] - b - (T ? 1.5 : 0.25)], r, r * 1.05));
  const long = C ? lerp(2.0, 3.6, k ** 2) : T ? lerp(3.4, 2.9, k) : 3.2, drop = C ? 0.7 : T ? 3.1 * Math.sin(Math.PI * (0.18 + 0.7 * k)) : 0.35;
  const tail = plate([0, y + 0.45, c[2] - b - 0.7], [0, y - 0.75, c[2] - b - 0.6], [0, y - drop - 0.25, c[2] - b - long], C ? 0.26 : T ? 0.3 : 0.38), knob = ball([0, y - drop - 0.2, c[2] - b - long], C ? 0.36 : 0.44);
  const lamina = both(chain([[0.95, y, c[2] - rz * 0.6], [1.15, y, c[2] - b * 0.75], [0, y - 0.1, c[2] - b - 0.85]], [0.45, 0.5, 0.4]));
  spread('spine', melt(0.5, body, side, tail, knob, lamina), [-4.8, y - 4.4, c[2] - 7.5], [4.8, y + 2.4, c[2] + 2.6], C ? 0.36 : 0.45, { hollow: 1.1 });
});
{
  const rows = [[95.2, -3.9, 5.0, 1.7], [92.9, -5.2, 4.3, 1.45], [90.7, -6.6, 3.4, 1.2], [88.7, -7.5, 2.6, 1.0], [86.9, -7.7, 1.9, 0.85]];
  const sacrum = cut(0.3, melt(1.7, ...rows.map(([y, z, w, t]) => egg([0, y, z], [w, 1.55, t])), rod([0, 94, -6.4], [0, 87.5, -8.8], 0.4, 0.3)), ...rows.slice(0, 4).map(([y, z, w], i) => both(rod([w * 0.42, y - 1.15, z - 3], [w * 0.42, y - 1.15, z + 3], 0.42 - i * 0.05))));
  spread('spine', sacrum, [-6, 84.5, -10.5], [6, 97.5, -1.5], 0.45);
  spread('spine', chain([[0, 85.3, -7.6], [0, 84.0, -7.2], [0, 82.9, -6.5], [0, 82.2, -5.8]], [0.7, 0.55, 0.42, 0.3]), [-1, 81.5, -9], [1, 86.2, -5], 0.36);
}

// ------------------------------------------------------------ the ribs and breastbone
const RIB = (i) => { // rib 1 to 12 on the figure's left: where it runs, from the backbone round to the front
  const W = [5.6, 8.3, 10.3, 11.7, 12.6, 13.2, 13.5, 13.5, 13.1, 12.3, 11.4, 8.4][i], F = [3.2, 4.4, 5.6, 6.6, 7.3, 7.6, 7.4, 6.4, 4.7, 2.6, -1.5, -6.2][i], [y0] = discs[7 + i], z0 = spineAt(y0) - 1.3, B = [2.4, 3.2, 3.6, 3.6, 3.6, 3.6, 3.5, 3.4, 3.2, 3.0, 2.6, 2.2][i];
  const drop = [3.0, 5.6, 7.6, 9.2, 10.4, 11.2, 11.7, 11.9, 11.6, 10.4, 7.6, 4.2][i], end = [0.93, 0.92, 0.9, 0.88, 0.86, 0.84, 0.81, 0.78, 0.74, 0.69, 0.52, 0.36][i];
  const zb = z0 - B, zm = (zb + F) / 2, dz = (F - zb) / 2;
  return { end, at: (t) => { const a = Math.PI * t * end, s = Math.sin(a), head = 1 - ease(0, 0.16, t); return [Math.max(1.1, W * Math.sign(s) * Math.abs(s) ** 0.82) * (1 - 0.25 * head) + 0.4 * head, y0 + 0.5 - drop * ease(-0.12, 1.02, t) + 0.6 * head, zm - dz * Math.cos(a) + head * (B * 0.72)]; }, mid: [0, 0, zm] };
};
for (let i = 0; i < 12; i++) {
  const r = RIB(i), c = (t) => { const p = r.at(t); return [p[0], 0, p[2] - r.mid[2]]; };
  strap('ribs', r.at, c, 0.36, i ? 0.72 : 0.62, 0.43, { mirror: true, tone: (t) => 0.8 + 0.2 * Math.sin(Math.PI * t) });
}
const sternum = [[0, 141.6, 2.6], [0, 137, 4.6], [0, 131, 6.4], [0, 125.4, 7.2], [0, 122.4, 7.0]];
{
  spread('ribs', melt(0.9, egg([0, 139.6, 3.6], [2.7, 2.6, 0.8]), rod([0, 136, 5.0], [0, 131, 6.4], 0.9, 1.0), both(rod([0.7, 136, 5.0], [0.95, 127, 7.0], 0.65, 0.75)), rod([0, 131, 6.4], [0, 125.6, 7.2], 1.1, 0.9), rod([0, 125, 7.2], [0, 122.2, 7.0], 0.55, 0.3)), [-4, 121, 1], [4, 143, 9], 0.42);
  for (let i = 0; i < 10; i++) { // the soft ends, up to the breastbone; the lower three join the one above
    const a = RIB(i).at(1), y = [140.2, 137.2, 134.4, 131.6, 129.2, 127.2, 126.0][Math.min(i, 6)], z = [3.4, 4.7, 5.6, 6.3, 6.8, 7.1, 7.1][Math.min(i, 6)];
    const b = i < 7 ? [1.5, y, z] : RIB(i - 1).at(1).map((v, k) => v + [-1.6, 0.4, 0.9][k]), m = [lerp(a[0], b[0], 0.45), lerp(a[1], b[1], 0.18) - (i > 3 ? 0.7 : 0), Math.max(a[2], b[2]) + 0.35];
    const at = (t) => [0, 1, 2].map((k) => (1 - t) ** 2 * a[k] + 2 * t * (1 - t) * m[k] + t * t * b[k]);
    strap('ribs', at, (t) => { const p = at(t); return [p[0] * 0.4, 0, 6]; }, 0.32, 0.55, 0.5, { mirror: true, tone: () => 0.42 });
  }
}

// ------------------------------------------------------------ shoulders, arms and hands
const S = [17.6, 142.6, -3.4], E = [22.6, 111.6, -4.2], W = [28.2, 87.6, -0.6];
spread('arms', melt(0.8, chain([[1.7, 141.4, 2.7], [6, 142.6, 3.9], [11, 144.4, 1.2], [15.2, 146.0, -2.6], [17.6, 146.2, -3.6]], [1.15, 0.7, 0.6, 0.65, 0.85])), [0, 139, -6], [20, 148.5, 6.5], 0.42, { mirror: true });
{ // the shoulder blade
  const A = [6.6, 143.2, -9.6], B = [8.0, 127.4, -11.4], C = [15.4, 141.2, -5.6], M = [10.2, 137.5, -10.4];
  const blade = melt(0.8, plate(A, B, M, 0.26), plate(B, C, M, 0.26), plate(C, A, M, 0.26), rod(A, B, 0.45, 0.6), rod(B, C, 0.6, 0.6), chain([[6.9, 139.6, -10.9], [11, 142.6, -11.0], [15, 145.2, -8.2], [18.2, 145.8, -4.4]], [0.35, 0.65, 0.7, 0.85]), egg([15.6, 141.6, -4.6], [0.9, 2.0, 1.4]), chain([[14.6, 143.4, -5.0], [14.4, 144.2, -2.6], [15.4, 143.2, -0.6]], [0.7, 0.6, 0.6]));
  spread('arms', blade, [5, 125, -13.5], [20, 148, 1], 0.45, { mirror: true });
}
spread('arms', melt(1.1, bone([18.3, 140.8, -3.6], E, 1.55, 1.05, 1.5), ball([17.4, 142.3, -3.4], 2.35), egg([19.5, 141.6, -2.9], [1.3, 1.9, 1.5]), rod([20.3, 111.8, -4.2], [24.9, 111.8, -4.0], 1.25, 1.1), ball([20.1, 112.4, -4.4], 1.0)), [14.5, 109, -7.5], [27, 145.5, 0], 0.46, { mirror: true });
spread('arms', melt(0.7, bone([21.4, 111.2, -5.4], [25.9, 88.4, -1.6], 0.8, 0.68, 1.15), egg([21.2, 112.6, -6.0], [1.1, 1.9, 1.1]), ball([25.7, 87.6, -1.7], 0.7)), [18.5, 85.5, -8], [28, 116, 1], 0.42, { mirror: true });
spread('arms', melt(0.7, bone([24.2, 109.6, -3.6], [28.6, 88.6, -0.3], 1.4, 0.72, 0.95), rod([24.2, 110.3, -3.7], [24.3, 109.5, -3.6], 1.15)), [21.5, 86, -6], [31.5, 113, 2.5], 0.42, { mirror: true });
const FINGERS = [ // the knuckle, then the length of each piece, from the thumb to the little finger
  { from: [29.6, 85.0, 1.2], way: [0.52, -0.82, 0.3], bones: [4.4, 3.2, 2.5], r: 0.62 },
  { from: [29.2, 83.6, 0.6], way: [0.2, -0.975, 0.1], bones: [6.7, 4.2, 2.5, 1.9], r: 0.55 },
  { from: [28.3, 83.4, 0.5], way: [0.09, -0.99, 0.1], bones: [6.5, 4.6, 2.9, 2.0], r: 0.56 },
  { from: [27.4, 83.5, 0.2], way: [-0.02, -0.995, 0.1], bones: [6.0, 4.3, 2.8, 2.0], r: 0.52 },
  { from: [26.6, 83.9, -0.2], way: [-0.14, -0.985, 0.1], bones: [5.6, 3.4, 2.0, 1.8], r: 0.47 },
];
const digits = (list, gap, curl) => list.forEach(({ from, way, bones, r }) => {
  let a = from, w = way;
  bones.forEach((l, i) => { const b = a.map((v, k) => v + w[k] * l), R = r * (1 - 0.13 * i), f = bone(a.map((v, k) => v + w[k] * 0.32), b, R, R * 0.6, R * 1.08, 2.4); const lo = [0, 1, 2].map((k) => Math.min(a[k], b[k]) - 1), hi = [0, 1, 2].map((k) => Math.max(a[k], b[k]) + 1); spread(curl.part, f, lo, hi, gap, { mirror: true, hollow: 0.8 }); a = b.map((v, k) => v + w[k] * 0.18); const c = [w[0] + curl.by[0], w[1] + curl.by[1], w[2] + curl.by[2]], n = len(c); w = c.map((v) => v / n); });
});
digits(FINGERS, 0.32, { part: 'arms', by: [0, 0, 0.05] });
for (const [c, r] of [[[29.0, 86.6, 0.3], [0.95, 0.8, 0.8]], [[27.7, 86.8, -0.2], [0.8, 0.75, 0.85]], [[26.6, 86.4, -0.7], [0.75, 0.75, 0.75]], [[29.5, 85.2, 0.9], [0.75, 0.7, 0.7]], [[28.8, 84.8, 0.5], [0.6, 0.7, 0.7]], [[27.9, 85.1, 0.1], [0.65, 1.0, 0.8]], [[26.8, 84.9, -0.4], [0.75, 0.75, 0.8]]]) spread('arms', egg(c, r), c.map((v, k) => v - r[k] - 0.3), c.map((v, k) => v + r[k] + 0.3), 0.36, { mirror: true, hollow: 0.8 });

// ------------------------------------------------------------ hips, legs and feet
{
  const A = [12.0, 101.2, 5.2], B = [13.9, 105.0, 1.6], C = [13.4, 106.0, -2.6], D = [9.4, 105.0, -7.2], F = [4.7, 100.4, -8.6], G = [4.4, 95.0, -7.0], H = [9.2, 94.0, -0.6], I = [7.0, 92.6, -5.0];
  const wing = [[H, A, B], [H, B, C], [H, C, D], [H, D, F], [H, F, G], [H, G, I]].map((t) => plate(...t, 0.42));
  const hip = cut(0.5, melt(1.3, ...wing, chain([A, B, C, D, F], [0.75, 0.8, 0.85, 0.85, 0.9]), egg([9.4, 92.4, 0.2], [2.9, 3.3, 3.2]), rod([8.4, 92.2, 2.2], [1.5, 88.4, 5.0], 1.25, 1.0), rod([1.35, 88.8, 4.9], [1.3, 85.2, 4.1], 0.95, 0.8), rod([1.4, 85.4, 4.1], [5.8, 81.4, -0.6], 0.72, 0.95), rod([8.6, 90.0, -2.0], [6.4, 82.0, -2.0], 1.7, 1.65)), ball([11.0, 91.8, 0.8], 2.75));
  spread('hips', hip, [0.2, 79, -10.5], [16.5, 108.5, 7.8], 0.45, { mirror: true, hollow: 2.0 });
  spread('hips', egg([0, 87.4, 4.7], [0.55, 1.7, 0.95]), [-1, 85, 3.4], [1, 89.5, 6], 0.4, { tone: 0.7 });
}
spread('legs', melt(1.3, ball([10.2, 91.9, 0.6], 2.4), rod([10.4, 91.6, 0.4], [14.3, 88.4, -0.8], 1.45, 1.6), egg([15.4, 89.6, -1.2], [1.4, 2.4, 1.8]), bone([14.7, 86.6, -0.9], [9.6, 51.5, 0.4], 1.9, 1.4, 1.65), egg([11.0, 49.6, -0.6], [1.9, 2.3, 3.0]), egg([7.0, 49.4, -0.6], [1.9, 2.4, 3.0])), [4.5, 46, -5.5], [18, 95, 4.5], 0.5, { mirror: true });
spread('legs', egg([9.1, 50.6, 4.1], [2.1, 2.3, 0.95]), [6.6, 48, 2.8], [11.6, 53.3, 5.4], 0.42, { mirror: true });
spread('legs', melt(1.2, bone([8.9, 44.4, -0.3], [8.0, 9.8, -1.8], 1.65, 1.2, 1.9), egg([10.6, 45.4, -0.6], [2.2, 1.5, 2.2]), egg([7.3, 45.4, -0.6], [2.2, 1.5, 2.2]), rod([8.8, 43.2, 1.3], [8.5, 38, 0.6], 0.9, 0.6), egg([6.5, 8.2, -1.6], [0.95, 1.9, 1.3])), [4.6, 5.6, -4.8], [13.6, 47.6, 3.4], 0.5, { mirror: true });
spread('legs', melt(0.7, bone([12.7, 43.0, -2.4], [10.9, 8.6, -2.6], 0.9, 0.58, 1.05), egg([11.0, 7.4, -2.6], [0.8, 1.9, 1.1])), [9, 5, -4.8], [14.6, 45.2, 0], 0.42, { mirror: true });
{
  const tarsal = [[egg([8.6, 6.8, -1.0], [2.2, 1.9, 2.9]), [6, 4.4, -4.4], [11.3, 9, 2.4]], [melt(1.2, egg([9.0, 3.2, -4.0], [1.9, 2.4, 3.6]), egg([9.0, 2.6, -6.6], [1.8, 2.2, 1.6])), [6.6, 0, -9], [11.4, 6.4, 0.6]], [egg([7.6, 5.4, 2.9], [1.7, 1.5, 1.0]), [5.6, 3.6, 1.4], [9.8, 7.4, 4.4]], [egg([10.8, 3.4, 1.9], [1.35, 1.2, 1.7]), [9, 1.8, -0.4], [12.6, 5, 4.2]], [egg([6.7, 4.9, 4.7], [0.95, 1.2, 1.2]), [5.4, 3.3, 3.2], [8, 6.5, 6.4]], [egg([8.2, 5.1, 4.6], [0.7, 1.1, 1.0]), [7.2, 3.6, 3.2], [9.3, 6.6, 6]], [egg([9.5, 4.6, 4.5], [0.7, 1.05, 1.1]), [8.5, 3.2, 3], [10.6, 6, 6]]];
  for (const [f, lo, hi] of tarsal) spread('legs', f, lo, hi, 0.42, { mirror: true, hollow: 1 });
  digits([
    { from: [6.9, 4.5, 5.9], way: [0.02, -0.3, 0.95], bones: [6.2, 3.3, 2.4], r: 0.85 }, { from: [8.2, 4.7, 5.7], way: [0.08, -0.31, 0.945], bones: [7.0, 2.6, 1.5, 1.1], r: 0.55 },
    { from: [9.4, 4.4, 5.6], way: [0.14, -0.29, 0.945], bones: [6.6, 2.4, 1.3, 1.1], r: 0.53 }, { from: [10.5, 3.7, 4.2], way: [0.2, -0.22, 0.955], bones: [6.5, 2.2, 1.1, 1.0], r: 0.52 }, { from: [11.7, 3.0, 3.4], way: [0.25, -0.17, 0.953], bones: [6.2, 2.0, 1.0, 1.0], r: 0.53 },
  ], 0.34, { part: 'legs', by: [0, 0.03, 0.02] });
}

// ------------------------------------------------------------ the outline of the body around it all
{
  const arm = [[17.6, 142.4, -3.2], [22.8, 112, -4.2], [28.2, 87.6, -0.4]], leg = [[9.6, 90, 0], [9.2, 50, 0.2], [8.6, 9, -1.8]];
  const skin = melt(5.5,
    melt(3.5, egg([0, 167.2, -0.8], [7.9, 8.6, 9.9]), egg([0, 159.6, 3.0], [5.9, 7.0, 6.2]), rod([0, 157, -1.2], [0, 146, -2.0], 5.4, 6.0)),
    both(rod([3, 143.6, -2.6], [16.4, 141.6, -3.0], 5.2, 5.6)), egg([0, 132, -1.2], [16.6, 15, 11.2]), egg([0, 114, -0.6], [13.4, 14, 9.6]), egg([0, 98, -1.0], [16.8, 12.5, 11.4]),
    both(egg([7.4, 94, -5], [8.0, 8.5, 7.6])), both(rod(arm[0], arm[1], 5.0, 3.9)), both(rod(arm[1], arm[2], 4.2, 2.7)), both(egg([28.9, 80.5, 0.6], [4.0, 6.2, 1.8])), both(rod([28.8, 78, 0.8], [29.2, 69.5, 2.0], 2.2, 1.3)), both(rod([31, 84, 1.6], [33.6, 77, 3.0], 1.2, 1.0)),
    both(rod(leg[0], leg[1], 8.6, 5.4)), both(egg([9.0, 35, -2.4], [5.4, 12, 6.0])), both(rod(leg[1], leg[2], 5.2, 3.4)), both(rod([8.8, 4.2, -5], [9.0, 2.8, 14.5], 3.6, 2.5)));
  spread('skin', skin, [-36, -1, -14], [36, 177.5, 19], 1.25, { tone: 1, hollow: 0.01 });
}

// ------------------------------------------------------------ written out, 9 bytes a point
const PARTS = ['skull', 'jaw', 'spine', 'ribs', 'arms', 'hips', 'legs', 'skin'];
for (let i = points.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [points[i], points[j]] = [points[j], points[i]]; } // any first few are spread over the whole figure
const out = {}, tally = {};
for (const name of PARTS) {
  const mine = points.filter((q) => q.part === name), b = Buffer.alloc(mine.length * 10);
  mine.forEach((q, i) => { for (let k = 0; k < 3; k++) { b.writeInt16LE(Math.round(q.p[k] * 180), i * 10 + k * 2); b.writeInt8(Math.round(clamp(q.n[k], -1, 1) * 127), i * 10 + 6 + k); } b.writeUInt8(Math.round(clamp(q.tone / 1.25, 0, 1) * 255), i * 10 + 9); });
  out[name] = b.toString('base64'); tally[name] = mine.length;
}
fs.writeFileSync(OUT, `// Made by scripts/make-body.mjs: the figure of the Body view, in centimetres. Don't edit by hand.
// Ten bytes a point: x, y, z (* 180), the way the surface faces (* 127), and how open the place is (0 deep in a hollow).
export const DISCS = ${JSON.stringify(discs.map((d) => d.map((v) => +v.toFixed(3))))}; // each vertebra from the neck down: its middle, half its height
export const SPINE = ${JSON.stringify(Array.from({ length: 81 }, (_, i) => +spineAt(80 + i).toFixed(2)))}; // how far forward the backbone sits, for every centimetre from 80 up
export const RIBS = ${JSON.stringify(Array.from({ length: 12 }, (_, i) => Array.from({ length: 15 }, (_, k) => RIB(i).at(k / 14).map((v) => +v.toFixed(2)))))}; // each rib's path on one side, from the backbone to the front
export const BONES = {
${PARTS.map((n) => `  ${n}: '${out[n]}',`).join('\n')}
};
`);
console.log(tally, points.length, `${Math.round(fs.statSync(OUT).size / 1024)} KB`);
