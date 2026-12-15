// Sculpts the see-through brain of the Nerves look and writes renderer/brain-mesh.js.
// Run by hand (node scripts/make-brain.mjs) only when the shape itself should change.
//   --preview <file.ppm>   also draws the result from four sides, as plain clay
//   --icon                 sculpts the app icon's brain instead (fewer, bolder folds) into scripts/icon-brain.js
//
// Each half is modelled from a few blended ellipsoids and covered with an even mesh. The main grooves are
// laid where anatomy puts them; a small pattern-forming simulation then grows the smaller folds between
// them, differently on each side. Units are the map's own: x sideways (> 0 right), y up, z to the front.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ICON = process.argv.includes('--icon'), PREVIEW = process.argv.indexOf('--preview');
const OUT = path.join(path.dirname(fileURLToPath(import.meta.url)), ...(ICON ? ['icon-brain.js'] : ['..', 'renderer', 'brain-mesh.js']));
const WAVE = ICON ? 3.7 : 2.2, WIDE = ICON ? 1.6 : 1; // how wide a fold is, and how much wider its grooves are cut
const t0 = Date.now(), log = (...a) => console.log(((Date.now() - t0) / 1000).toFixed(1) + 's', ...a);
const random = (seed) => () => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const smin = (a, b, k) => { const h = Math.max(k - Math.abs(a - b), 0) / k; return Math.min(a, b) - h * h * k * 0.25; };
const smax = (a, b, k) => -smin(-a, -b, k);
const step = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
/** Distance to an ellipsoid, tipped by `tilt` about the sideways axis (> 0 lifts the back). */
function egg(x, y, z, cx, cy, cz, rx, ry, rz, tilt = 0) {
  x -= cx; y -= cy; z -= cz;
  if (tilt) { const c = Math.cos(tilt), s = Math.sin(tilt), v = y * c + z * s; z = -y * s + z * c; y = v; }
  const k0 = Math.hypot(x / rx, y / ry, z / rz), k1 = Math.hypot(x / (rx * rx), y / (ry * ry), z / (rz * rz));
  return k1 < 1e-6 ? -Math.min(rx, ry, rz) : (k0 * (k0 - 1)) / k1;
}

// ------------------------------------------------------------ the shapes
const upper = (x, y, z) => {
  let d = egg(x, y, z, 3.9, 2.4, -2.8, 8.2, 10.5, 12.2);             // the crown of the head
  d = smin(d, egg(x, y, z, 3.1, 3.3, 5.4, 7.5, 8.9, 9.9), 3);        // forehead
  d = smin(d, egg(x, y, z, 3.0, 0.6, -10.4, 6.4, 6.8, 5.7), 3);      // back of the head
  return smax(d, -3.2 + 0.09 * Math.max(0, z) - y, 2.6);                          // a flatter underside
};
const temporal = (x, y, z) => smin(egg(x, y, z, 7.0, -4.3, 2.7, 4.3, 3.7, 6.6, 0.13), egg(x, y, z, 6.8, -2.7, -5.2, 5.1, 4.7, 7.6, 0.16), 3.4);
// the two meet in a crease that is sharp at the front and closes up towards the back
const whole = (x, y, z) => smin(upper(x, y, z), temporal(x, y, z), 0.5 + 5 * step(0, -9, z));
const cortex = (x, y, z) => smax(whole(x, y, z), 0.2 - x, 1.1);
const small = (x, y, z) => { // the cerebellum: both sides at once
  const a = Math.sqrt(x * x + 0.5);
  return smin(egg(a, y, z, 4.6, -8.1, -9.6, 5.7, 4.1, 5.2, -0.2), egg(x, y, z, 0, -8.0, -9.2, 2.6, 3.9, 4.7, -0.2), 1.1);
};

const grad = (f, p, e = 0.02) => {
  const x = f(p[0] + e, p[1], p[2]) - f(p[0] - e, p[1], p[2]), y = f(p[0], p[1] + e, p[2]) - f(p[0], p[1] - e, p[2]), z = f(p[0], p[1], p[2] + e) - f(p[0], p[1], p[2] - e);
  const l = Math.hypot(x, y, z) || 1; return [x / l, y / l, z / l, l / (2 * e)];
};
const settle = (f, p, n = 4) => { for (let i = 0; i < n; i++) { const g = grad(f, p), d = f(p[0], p[1], p[2]) / Math.max(g[3], 0.25); p = [p[0] - g[0] * d, p[1] - g[1] * d, p[2] - g[2] * d]; } return p; };

// ------------------------------------------------------------ an even mesh over any rounded shape
/** A sphere's mesh from an octahedron, n steps to an edge. The app rebuilds the same corners and faces from n alone. */
function octa(n) {
  const at = new Map(), points = [], faces = [], key = (a, b, c) => (a + n) * 1048576 + (b + n) * 1024 + (c + n);
  for (let a = -n; a <= n; a++) for (let b = -(n - Math.abs(a)); b <= n - Math.abs(a); b++) { const c = n - Math.abs(a) - Math.abs(b); for (const s of c ? [c, -c] : [0]) { at.set(key(a, b, s), points.length); points.push([a, b, s]); } }
  for (const x of [1, -1]) for (const y of [1, -1]) for (const z of [1, -1]) {
    const id = (i, j) => at.get(key(x * i, y * j, z * (n - i - j))), out = x * y * z > 0;
    for (let i = 0; i < n; i++) for (let j = 0; i + j < n; j++) {
      faces.push(id(i, j), out ? id(i + 1, j) : id(i, j + 1), out ? id(i, j + 1) : id(i + 1, j));
      if (i + j < n - 1) faces.push(id(i + 1, j), out ? id(i + 1, j + 1) : id(i, j + 1), out ? id(i, j + 1) : id(i + 1, j + 1));
    }
  }
  return { points, faces, at, key };
}

function cover(f, centre, n0, doublings) {
  let mesh = octa(n0), n = n0, pos = mesh.points.map((q) => {
    const l = Math.hypot(...q), d = q.map((v) => v / l); let t = 24;
    while (t > 0 && f(centre[0] + d[0] * t, centre[1] + d[1] * t, centre[2] + d[2] * t) > 0) t -= 0.05;
    return settle(f, centre.map((c, i) => c + d[i] * t));
  });
  for (let level = 0; ; level++) {
    const rounds = [260, 160, 70, 26][level] ?? 20;
    for (let it = 0; it < rounds; it++) { // pull every corner towards the bigger faces around it, until all are alike
      const sum = new Float64Array(pos.length * 4);
      for (let i = 0; i < mesh.faces.length; i += 3) {
        const [a, b, c] = [mesh.faces[i], mesh.faces[i + 1], mesh.faces[i + 2]], A = pos[a], B = pos[b], C = pos[c];
        const ux = B[0] - A[0], uy = B[1] - A[1], uz = B[2] - A[2], vx = C[0] - A[0], vy = C[1] - A[1], vz = C[2] - A[2];
        const w = Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) + 1e-9, x = (A[0] + B[0] + C[0]) / 3, y = (A[1] + B[1] + C[1]) / 3, z = (A[2] + B[2] + C[2]) / 3;
        for (const k of [a, b, c]) { sum[k * 4] += x * w; sum[k * 4 + 1] += y * w; sum[k * 4 + 2] += z * w; sum[k * 4 + 3] += w; }
      }
      pos = pos.map((p, i) => { const w = sum[i * 4 + 3]; return settle(f, [p[0] + (sum[i * 4] / w - p[0]) * 0.8, p[1] + (sum[i * 4 + 1] / w - p[1]) * 0.8, p[2] + (sum[i * 4 + 2] / w - p[2]) * 0.8], 1); });
    }
    if (level === doublings) return { n, pos: pos.map((p) => settle(f, p, 3)), faces: mesh.faces };
    const next = octa(n * 2), old = pos, from = mesh;
    pos = next.points.map((q) => {
      const odd = [0, 1, 2].filter((i) => q[i] % 2), get = (r) => old[from.at.get(from.key(r[0] / 2, r[1] / 2, r[2] / 2))];
      if (!odd.length) return get(q).slice();
      const [u, v] = odd, r = q.slice(), s = q.slice(); // halfway between two of the old corners
      r[u] += Math.sign(q[u]); r[v] -= Math.sign(q[v]); s[u] -= Math.sign(q[u]); s[v] += Math.sign(q[v]);
      const a = get(r), b = get(s); return a.map((x, i) => (x + b[i]) / 2);
    });
    mesh = next; n *= 2;
  }
}

// ------------------------------------------------------------ folds
class Grid {
  constructor(cell) { this.c = cell; this.m = new Map(); }
  key(a, b, c) { return (a + 512) * 1048576 + (b + 512) * 1024 + (c + 512); }
  add(p, i) { const k = this.key(Math.floor(p[0] / this.c), Math.floor(p[1] / this.c), Math.floor(p[2] / this.c)), l = this.m.get(k); if (l) l.push(i); else this.m.set(k, [i]); }
  near(p, r, f) { const n = Math.ceil(r / this.c), a = Math.floor(p[0] / this.c), b = Math.floor(p[1] / this.c), c = Math.floor(p[2] / this.c); for (let i = -n; i <= n; i++) for (let j = -n; j <= n; j++) for (let k = -n; k <= n; k++) { const l = this.m.get(this.key(a + i, b + j, c + k)); if (l) for (const q of l) f(q); } }
}
const d2 = (a, b) => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2;

// The grooves every brain has, as [sideways, up, front] along the outside of one half.
const CENTRAL = [[1.0, 13.2, -4.0], [4.0, 12.3, -3.0], [7.2, 9.9, -2.2], [9.4, 7.2, -0.6], [10.8, 4.6, 0.1], [11.4, 1.9, 1.7]];
const ahead = (dz, cut = 0) => CENTRAL.slice(0, CENTRAL.length - cut).map(([x, y, z], i) => [x, y - 0.12 * Math.abs(dz), z + dz * (1 + 0.04 * i)]);
const MAIN = [
  { deep: 1.9, at: [[5.2, -3.8, 8.6], [8.6, -2.6, 6.8], [10.8, -1.2, 3.6], [11.9, -0.3, -0.6], [12.0, 0.9, -4.8], [11.5, 2.4, -7.2], [10.8, 4.3, -8.3]] }, // the great cleft above the temple
  { deep: 1.4, at: CENTRAL }, { deep: 1.1, at: ahead(2.75) }, { deep: 1.1, at: ahead(-2.75) },
  { deep: 1.1, at: [[4.1, 11.9, 0.6], [4.4, 11.0, 4.6], [4.2, 9.2, 8.6], [3.8, 6.2, 12.2], [3.2, 3.0, 14.4]] },                      // forehead, upper
  { deep: 1.1, at: [[9.4, 5.9, 3.0], [8.8, 5.6, 6.4], [7.6, 4.3, 10.0], [6.0, 1.8, 12.8]] },                                          // forehead, lower
  { deep: 1.0, at: [[9.6, -1.9, 6.1], [9.2, 0.8, 7.6], [8.8, 2.4, 8.2]] }, { deep: 1.0, at: [[8.4, -2.4, 7.6], [7.4, -1.2, 10.8]] },
  { deep: 1.3, at: [[9.0, -5.6, 8.6], [10.9, -4.4, 4.8], [11.7, -3.1, 0.2], [11.9, -1.7, -4.6], [11.2, 0.3, -8.4], [10.2, 2.8, -10.4], [9.4, 5.2, -10.6]] }, // temple, upper
  { deep: 1.0, at: [[9.4, -7.5, 6.4], [10.7, -6.7, 2.2], [11.0, -5.4, -2.4], [10.5, -3.9, -7.0], [9.2, -2.4, -10.8]] },                // temple, lower
  { deep: 1.2, at: [[10.0, 6.6, -5.0], [9.0, 7.9, -7.8], [7.6, 7.3, -10.8], [6.0, 5.2, -13.2]] },                                      // between crown and side
  { deep: 1.1, at: [[0.9, 8.6, -11.8], [3.4, 8.0, -12.0], [5.2, 7.4, -11.4]] },
  { deep: 0.9, at: [[9.0, 1.0, -11.4], [7.0, 0.2, -13.8], [4.6, -0.2, -15.2]] },
];

function folds(pos, nor, area, wave, seed) {
  const rnd = random(seed), N = pos.length, s1 = wave * 0.153, s2 = s1 * 2, R = s2 * 2.6, grid = new Grid(R / 2);
  pos.forEach((p, i) => grid.add(p, i));
  // who is near whom, and how strongly it counts at the two ranges
  const start = new Uint32Array(N + 1); let ids = new Uint32Array(N * (ICON ? 1600 : 560)), w1 = new Float32Array(ids.length), w2 = new Float32Array(ids.length), n = 0;
  for (let i = 0; i < N; i++) {
    const from = n; let a = 0, b = 0;
    grid.near(pos[i], R, (j) => {
      const q = d2(pos[i], pos[j]); if (q > R * R || nor[i][0] * nor[j][0] + nor[i][1] * nor[j][1] + nor[i][2] * nor[j][2] < 0.1 || n >= ids.length) return;
      const g1 = Math.exp(-q / (2 * s1 * s1)) * area[j], g2 = Math.exp(-q / (2 * s2 * s2)) * area[j]; ids[n] = j; w1[n] = g1; w2[n] = g2; a += g1; b += g2; n++;
    });
    for (let k = from; k < n; k++) { w1[k] /= a; w2[k] /= b; }
    start[i + 1] = n;
  }
  if (n >= ids.length) throw new Error('raise the neighbour limit');
  // the main grooves, each a little different on this side
  const pin = new Float32Array(N), deep = new Float32Array(N);
  for (const [i, g] of MAIN.entries()) {
    if (ICON && ![0, 1, 4, 5, 8, 10].includes(i)) continue; // only the grooves you would draw by hand
    const ph = rnd() * 6.3, off = [0, 0, 0].map(() => (rnd() - 0.5) * 0.7), pts = [];
    for (let i = 0; i + 1 < g.at.length; i++) for (let t = 0; t < 1; t += 0.05) {
      const p0 = g.at[Math.max(0, i - 1)], p1 = g.at[i], p2 = g.at[i + 1], p3 = g.at[Math.min(g.at.length - 1, i + 2)];
      const c = [0, 1, 2].map((k) => 0.5 * (2 * p1[k] + (p2[k] - p0[k]) * t + (2 * p0[k] - 5 * p1[k] + 4 * p2[k] - p3[k]) * t * t + (3 * p1[k] - p0[k] - 3 * p2[k] + p3[k]) * t * t * t));
      const wob = 0.34 * Math.sin((i + t) * 2.6 + ph); pts.push(settle(cortex, [c[0] + off[0] * 0.3, c[1] + off[1] + wob * 0.6, c[2] + off[2] + wob], 5));
    }
    for (const q of pts) grid.near(q, 1.3 * WIDE, (i) => { const d = Math.sqrt(d2(pos[i], q)); pin[i] = Math.max(pin[i], 1 - d / (0.5 * WIDE)); deep[i] = Math.max(deep[i], g.deep * (1 - step(0.3 * WIDE, 1.3 * WIDE, d))); });
  }
  let u = Float32Array.from({ length: N }, () => (rnd() - 0.5) * 0.2);
  const waves = Array.from({ length: 14 }, () => { const d = unit([rnd() - 0.5, rnd() - 0.5, rnd() - 0.5]), f = 1.0 + rnd() * 0.9; return [...d.map((x) => x * f), rnd() * 6.3]; });
  const mood = pos.map((p) => waves.reduce((t, w) => t + Math.sin(p[0] * w[0] + p[1] * w[1] + p[2] * w[2] + w[3]), 0) / 3.2); // nudges the folds off straight lines
  const blur = (v, w) => { const o = new Float32Array(N); for (let i = 0; i < N; i++) { let a = 0; for (let k = start[i]; k < start[i + 1]; k++) a += w[k] * v[ids[k]]; o[i] = a; } return o; };
  for (let it = 0; it < 60; it++) { const a = blur(u, w1), b = blur(u, w2); for (let i = 0; i < N; i++) u[i] = Math.tanh(5.2 * (a[i] - b[i]) + 0.35 * a[i] + 0.17 + 0.36 * mood[i] - 3.4 * Math.max(0, pin[i])); }
  const f = blur(u, w1); let lo = 0, hi = 0; // crowns towards 1, the floor of a groove towards 0
  { const s = Float32Array.from(f).sort(); lo = s[Math.floor(N * 0.015)]; hi = s[Math.floor(N * 0.86)]; }
  const h = f.map((v) => Math.min(1, Math.max(0, (v - lo) / (hi - lo))));
  // fill in pits: a low spot that is not part of a real groove looks like a hole once the shell is see-through
  const seen = new Uint8Array(N), low = 0.6; let pits = 0;
  for (let i = 0; i < N; i++) {
    if (seen[i] || h[i] >= low) continue;
    const set = [i]; let size = 0; seen[i] = 1;
    for (let q = 0; q < set.length; q++) { size += area[set[q]]; grid.near(pos[set[q]], 0.34, (j) => { if (!seen[j] && h[j] < low && d2(pos[j], pos[set[q]]) < 0.1156) { seen[j] = 1; set.push(j); } }); }
    if (size > 2.2 * WIDE ** 2) continue;
    pits++; for (const j of set) seen[j] = 2;
  }
  const fill = new Float32Array(N); for (let i = 0; i < N; i++) if (seen[i] === 2) grid.near(pos[i], 0.95, (j) => { if (seen[j] !== 1) fill[j] = Math.max(fill[j], 1 - step(0.3, 0.95, Math.sqrt(d2(pos[i], pos[j])))); });
  for (let i = 0; i < N; i++) h[i] += (0.96 - Math.min(0.96, h[i])) * fill[i];
  log('pits filled', pits);
  return { h, deep };
}

// ------------------------------------------------------------ build
const unit = (v) => { const l = Math.hypot(...v) || 1; return v.map((x) => x / l); };
function normals(pos, faces) {
  const n = pos.map(() => [0, 0, 0]), area = new Float32Array(pos.length);
  for (let i = 0; i < faces.length; i += 3) {
    const a = pos[faces[i]], b = pos[faces[i + 1]], c = pos[faces[i + 2]], u = b.map((v, k) => v - a[k]), v = c.map((w, k) => w - a[k]);
    const x = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]], l = Math.hypot(...x) / 6;
    for (const k of [faces[i], faces[i + 1], faces[i + 2]]) { area[k] += l; for (let j = 0; j < 3; j++) n[k][j] += x[j]; }
  }
  return { n: n.map(unit), area };
}
/** Evens out small steps without shrinking the shape. */
function smooth(v, faces, rounds) {
  const links = v.map(() => new Set()); for (let i = 0; i < faces.length; i += 3) for (let k = 0; k < 3; k++) { links[faces[i + k]].add(faces[i + (k + 1) % 3]); links[faces[i + (k + 1) % 3]].add(faces[i + k]); }
  for (let r = 0; r < rounds; r++) for (const w of [0.5, -0.52]) v = v.map((p, i) => { const m = p.map(() => 0); for (const j of links[i]) for (let k = 0; k < p.length; k++) m[k] += v[j][k]; return p.map((x, k) => x + (m[k] / links[i].size - x) * w); });
  return v;
}
const parts = [];
const base = cover(cortex, [5.4, 0.4, -0.8], 13, 3); log('cortex mesh', base.pos.length);
{
  const { n, area } = normals(base.pos, base.faces);
  const e = []; for (let i = 0; i < base.faces.length; i += 3) e.push(Math.sqrt(d2(base.pos[base.faces[i]], base.pos[base.faces[i + 1]]))); e.sort((a, b) => a - b);
  log('edges', e[0].toFixed(3), e[e.length >> 1].toFixed(3), e[e.length - 1].toFixed(3));
  for (const [side, seed] of [[1, 4242], [-1, 977]]) {
    const { h, deep } = folds(base.pos, n, area, WAVE, seed); log('folds', side);
    const round = h.map((v) => Math.sqrt(1 - (1 - v) ** 2)); // plump tops that drop steeply into narrow grooves
    const pos = base.pos.map((p, i) => {
      const inner = step(0.5, 2.2, p[0]), d = (1.05 * WIDE + 0.75 * deep[i]) * (0.25 + 0.75 * inner) * (1 - round[i]) - 0.28 * round[i];
      return p.map((x, k) => (x - n[i][k] * d) * (k ? 1 : side));
    });
    parts.push({ n: base.n, pos: smooth(pos, base.faces, 2), h: smooth(Array.from(round, (v) => [v]), base.faces, 1).map((v) => v[0]), flip: side < 0 });
  }
}
{
  const m = cover(small, [0, -8.2, -9.4], 13, 2), { n } = normals(m.pos, m.faces); log('cerebellum mesh', m.pos.length);
  const h = m.pos.map((p) => { // shallow ridges that fan out from the front; the app draws the finest leaves itself
    const a = Math.atan2(p[1] + 7.2 + 0.05 * Math.abs(p[0]), -(p[2] + 4.2)) * (17 - 0.3 * Math.abs(p[0])), w = Math.abs(Math.sin(a)); return 1 - (1 - Math.sqrt(1 - (1 - w) ** 2.2)) * step(-5.4, -8, p[2]);
  });
  parts.push({ n: m.n, pos: m.pos.map((p, i) => p.map((x, k) => x - n[i][k] * 0.14 * (1 - h[i]))), h, flip: false });
}

const pack = ({ n, pos, h, flip }) => {
  const b = Buffer.alloc(pos.length * 7);
  pos.forEach((p, i) => { for (let k = 0; k < 3; k++) b.writeInt16LE(Math.round(p[k] * 1500), i * 7 + k * 2); b[i * 7 + 6] = Math.min(255, Math.max(0, Math.round(h[i] * 255))); });
  return { n, flip, v: b.toString('base64') };
};
fs.writeFileSync(OUT, `// Made by scripts/make-brain.mjs: the see-through brain's surface. Don't edit by hand.\n// Each part is an octahedron's mesh, n steps to an edge, with every corner's place (x, y, z / 1500) and how high it sits (0 in a groove, 255 on top).\nexport ${octa.toString()}\nexport const PARTS = ${JSON.stringify(parts.map(pack))};\n`);
log('wrote', path.basename(OUT), Math.round(fs.statSync(OUT).size / 1024) + ' KB');

// ------------------------------------------------------------ a quick look, as plain clay
if (PREVIEW > 0) {
  const W = 760, H = 560, all = Buffer.alloc(W * 2 * H * 2 * 3, 18);
  const tris = parts.map((p) => { const f = octa(p.n).faces; return { ...p, f, nor: normals(p.pos, f).n.map((v) => (p.flip ? v.map((x) => -x) : v)) }; });
  [[Math.PI / 2, 0], [0.75, 0.12], [0, 0.02], [0.0001, 1.35]].forEach(([yaw, pitch], view) => {
    const z = new Float32Array(W * H).fill(-1e9), cy = Math.cos(yaw), sy = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch);
    const turn = ([x, y, q]) => { const a = x * cy - q * sy, b = x * sy + q * cy; return [a, y * cp - b * sp, y * sp + b * cp]; };
    for (const t of tris) {
      const P = t.pos.map(turn), M = t.nor.map(turn);
      for (let i = 0; i < t.f.length; i += 3) {
        const [a, b, c] = [t.f[i], t.f[i + 1], t.f[i + 2]], S = [a, b, c].map((k) => [W / 2 + P[k][0] * 20, H / 2 + 20 - P[k][1] * 20]);
        const D = (S[1][0] - S[0][0]) * (S[2][1] - S[0][1]) - (S[2][0] - S[0][0]) * (S[1][1] - S[0][1]); if (Math.abs(D) < 1e-9) continue;
        const x0 = Math.max(0, Math.floor(Math.min(S[0][0], S[1][0], S[2][0]))), x1 = Math.min(W - 1, Math.ceil(Math.max(S[0][0], S[1][0], S[2][0]))), y0 = Math.max(0, Math.floor(Math.min(S[0][1], S[1][1], S[2][1]))), y1 = Math.min(H - 1, Math.ceil(Math.max(S[0][1], S[1][1], S[2][1])));
        for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
          const u = ((x - S[0][0]) * (S[2][1] - S[0][1]) - (S[2][0] - S[0][0]) * (y - S[0][1])) / D, v = ((S[1][0] - S[0][0]) * (y - S[0][1]) - (x - S[0][0]) * (S[1][1] - S[0][1])) / D, w = 1 - u - v;
          if (u < 0 || v < 0 || w < 0) continue;
          const q = P[a][2] * w + P[b][2] * u + P[c][2] * v; if (q < z[y * W + x]) continue; z[y * W + x] = q;
          const nx = M[a][0] * w + M[b][0] * u + M[c][0] * v, ny = M[a][1] * w + M[b][1] * u + M[c][1] * v, nz = M[a][2] * w + M[b][2] * u + M[c][2] * v, hh = t.h[a] * w + t.h[b] * u + t.h[c] * v;
          const l = 30 + 205 * Math.max(0, -0.42 * nx + 0.6 * ny + 0.62 * nz) * (0.35 + 0.65 * hh), o = ((y + (view >> 1) * H) * W * 2 + x + (view & 1) * W) * 3;
          all[o] = Math.min(255, l); all[o + 1] = Math.min(255, l * 0.95); all[o + 2] = Math.min(255, l * 0.9);
        }
      }
    }
  });
  fs.writeFileSync(process.argv[PREVIEW + 1], Buffer.concat([Buffer.from(`P6 ${W * 2} ${H * 2} 255\n`), all])); log('preview');
}
