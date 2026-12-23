// The Shapes view: the same entries as a network, clouds, a sphere, shells, a wheel, ribbons, a grid, a tree,
// a treemap or a timeline. Each one says where entries sit and where their grain goes. Desktop only.
import { ARRANGEMENTS, STRUCTURES } from './arrangements.js';
import { random } from './brainlooks.js';
import { tiles } from './think.js';
import { Sheet, V, banded, bell, clamp, dates, groupBy, lerp, smooth, spanOf, speck } from './dims.js';

export const SHAPE_LOOKS = [
  ...STRUCTURES,
  { id: 'network', name: 'Network', text: 'Every entry is a nerve cell. Its fine branches reach for the entries it is linked to, and linked ones pull each other close.', by: null },
  { id: 'clusters', name: 'Clusters', text: 'One cloud for each group. The bigger the cloud, the more it holds.', by: 'topic' },
  { id: 'sphere', name: 'Sphere', text: 'All of it on the surface of one globe, with a region for each group and links running through the middle.', by: 'topic' },
  { id: 'shells', name: 'Shells', text: 'Layers around a centre, cut open so you can look in. The first group is the innermost.', by: 'month' },
  { id: 'wheel', name: 'Wheel', text: 'Each arc is a group. Its bands show the subgroups, with linked entries connected across the centre.', by: 'topic', also: 'kind' },
  { id: 'ribbons', name: 'Ribbons', text: 'One ribbon for each group, running through time. It rises where you saved more.', by: 'topic' },
  { id: 'grid', name: 'Grid', text: 'Groups side by side in equal squares per entry, so sizes can be compared.', by: 'topic' },
  { id: 'tree', name: 'Tree', text: 'From the centre out: groups, then what they are made of, then every entry. Click a name to open that branch.', by: 'topic' },
  { id: 'treemap', name: 'Treemap', also: 'kind', text: 'The area of each block is how much it holds. Inside each group, blocks for its parts.', by: 'topic' },
  { id: 'timeline', name: 'Timeline', text: 'One lane for each group, oldest on the left. The threads join entries in the order you saved them.', by: 'topic' },
];

const GOLD = Math.PI * (3 - Math.sqrt(5));
const onBall = (i, n, r = 1) => { const y = 1 - ((i + 0.5) / n) * 2, q = Math.sqrt(Math.max(0, 1 - y * y)), a = i * GOLD; return V(Math.cos(a) * q * r, y * r, Math.sin(a) * q * r); };
const FRONT = { theta: Math.PI / 2, phi: Math.PI / 2 - 0.004 };
const curve = (a, m, b, t) => V((1 - t) ** 2 * a.x + 2 * t * (1 - t) * m.x + t * t * b.x, (1 - t) ** 2 * a.y + 2 * t * (1 - t) * m.y + t * t * b.y, (1 - t) ** 2 * a.z + 2 * t * (1 - t) * m.z + t * t * b.z);
/** The entries one is linked to, among those shown. */
const nearOf = (S, n) => (S.ctx.of.get(n.idx) || []).map((l) => S.ctx.nodes[l.a === n.idx ? l.b : l.a]).filter((m) => S.seat.has(m));

/** Linked entries pull together, all others push apart. Each round pushes against a handful picked at random, so big brains stay quick. */
export function organic(list, links, groups, rounds = 110) {
  const N = list.length, at = new Map(list.map((n, i) => [n.idx, i])), P = new Float32Array(N * 3), D = new Float32Array(N * 3), rnd = random(41);
  list.forEach((n, i) => { const c = onBall(n.group, Math.max(1, groups), 15); P.set([c.x + bell(rnd) * 9, c.y + bell(rnd) * 9, c.z + bell(rnd) * 9], i * 3); });
  const pairs = links.map((l) => [at.get(l.a), at.get(l.b), l.s ?? 0.5]).filter(([a, b]) => a != null && b != null);
  for (let k = 0; k < rounds; k++) {
    const heat = 1 - k / rounds;
    D.fill(0);
    for (const [a, b, s] of pairs) for (let c = 0, d = Math.hypot(P[a * 3] - P[b * 3], P[a * 3 + 1] - P[b * 3 + 1], P[a * 3 + 2] - P[b * 3 + 2]) || 1, f = 0.09 * (0.4 + s) * (d - 2.2) / d; c < 3; c++) { const v = (P[b * 3 + c] - P[a * 3 + c]) * f; D[a * 3 + c] += v; D[b * 3 + c] -= v; }
    for (let i = 0; i < N; i++) for (let q = 0; q < Math.min(14, N - 1); q++) { const j = Math.floor(rnd() * N); if (j === i) continue; const x = P[i * 3] - P[j * 3], y = P[i * 3 + 1] - P[j * 3 + 1], z = P[i * 3 + 2] - P[j * 3 + 2], f = 3.2 / (x * x + y * y + z * z + 1.5); D[i * 3] += x * f; D[i * 3 + 1] += y * f; D[i * 3 + 2] += z * f; }
    for (let i = 0; i < N; i++) { const l = Math.hypot(D[i * 3], D[i * 3 + 1], D[i * 3 + 2]) || 1, m = Math.min(l, 0.4 + 2.2 * heat) / l; for (let c = 0; c < 3; c++) P[i * 3 + c] = (P[i * 3 + c] + D[i * 3 + c] * m) * 0.992; }
  }
  // the middle at zero, and most of it within the same size whatever the count
  const mid = [0, 1, 2].map((c) => { let s = 0; for (let i = 0; i < N; i++) s += P[i * 3 + c]; return s / N; });
  let r = 0; for (let i = 0; i < N; i++) r += Math.hypot(P[i * 3] - mid[0], P[i * 3 + 1] - mid[1], P[i * 3 + 2] - mid[2]); r = r / N || 1;
  return list.map((_, i) => V((P[i * 3] - mid[0]) * 19 / r, (P[i * 3 + 1] - mid[1]) * 15 / r, (P[i * 3 + 2] - mid[2]) * 19 / r));
}

/** Balls that don't touch, close to the middle and wider than tall. */
function settle(radii, gap = 2.4) {
  const C = radii.map((r, i) => onBall(i, radii.length, 14 + r));
  for (let k = 0; k < 160; k++) {
    for (const c of C) { c.x *= 0.986; c.y *= 0.97; c.z *= 0.97; }
    for (let i = 0; i < C.length; i++) for (let j = i + 1; j < C.length; j++) { const d = C[i].distanceTo(C[j]) || 0.01, want = radii[i] + radii[j] + gap; if (d < want) { const p = C[j].clone().sub(C[i]).multiplyScalar((want - d) / d / 2); C[i].sub(p); C[j].add(p); } }
  }
  return C;
}

/** Bars of time, smoothed: how much of a list falls near each moment. */
export function waveOf(list, t0, t1, n = 72, soft = 2.2) {
  const raw = new Float32Array(n), out = new Float32Array(n), w = Math.ceil(soft * 3);
  for (const e of list) raw[clamp(Math.floor(((e.t - t0) / (t1 - t0)) * n), 0, n - 1)]++;
  for (let i = 0; i < n; i++) { let s = 0, q = 0; for (let k = -w; k <= w; k++) { const g = Math.exp(-(k * k) / (2 * soft * soft)); q += g; if (raw[i + k]) s += raw[i + k] * g; } out[i] = s / q; }
  return out;
}
export const sample = (a, u) => { const x = clamp(u, 0, 1) * a.length - 0.5, i = Math.floor(x), f = x - i; return lerp(a[clamp(i, 0, a.length - 1)], a[clamp(i + 1, 0, a.length - 1)], f); };

const DRAW = {
  ...ARRANGEMENTS,
  network(S, { list, links, groups }) {
    const at = organic(list, links, groups.length);
    list.forEach((n, i) => S.seat.set(n, at[i]));
    list.forEach((n, i) => {
      const near = nearOf(S, n).slice(0, 9), c = S.ctx.ink(n), p = at[i], own = random(n.idx + 3), arms = Array.from({ length: 5 }, () => [V(bell(own), bell(own), bell(own)).multiplyScalar(2.6), V(bell(own), bell(own), bell(own)).multiplyScalar(1.4)]);
      const ways = near.map((m) => { const b = S.seat.get(m), d = p.distanceTo(b); return [b, p.clone().lerp(b, 0.5).add(V(bell(own), bell(own), bell(own)).multiplyScalar(d * 0.16))]; });
      S.cell.set(n, (j, per, r, o) => {
        const u = r();
        if (u < 0.2) { const s = 0.2 + 0.25 * r(); speck(o, p.x + bell(r) * s, p.y + bell(r) * s, p.z + bell(r) * s, c, 1); return; } // the cell body
        if (ways.length && u < 0.8) { const [b, m] = ways[Math.floor(r() * ways.length)], t = r() ** 1.3 * 0.62, q = curve(p, m, b, t); speck(o, q.x + bell(r) * 0.05, q.y + bell(r) * 0.05, q.z + bell(r) * 0.05, c, 0.95 - t * 0.9); return; }
        const [e, m] = arms[Math.floor(r() * 5)], t = r(), q = curve(p, p.clone().add(m), p.clone().add(e), t); speck(o, q.x + bell(r) * 0.04, q.y + bell(r) * 0.04, q.z + bell(r) * 0.04, c, 0.7 * (1 - 0.7 * t));
      });
    });
    const big = groupBy(list, 'topic', S.ctx, { max: 40 });
    S.ctx.by = 'topic';
    for (const g of big) { const m = V(); for (const n of g.list) m.add(S.seat.get(n)); m.multiplyScalar(1 / g.list.length); if (g.key !== 'rest') S.name(g, [m.x * 1.25, m.y * 1.25 + 1.5, m.z * 1.25]); }
    return { fit: { w: 72, h: 50 }, cam: { theta: 1.1, phi: 1.32, target: [0, 0, 0] }, spin: 0.03, size: 0.7, grainSize: 1.05, grainTone: 1.4, deep: 24, close: 26, links: { rest: 0.22, idle: 'share', share: 0.2, far: 0.3 } };
  },
  clusters(S, { list }) {
    const G = groupBy(list, S.ctx.by, S.ctx, { max: 24, sort: S.ctx.opts.sort }), R = G.map((g) => 1.4 + 0.98 * Math.cbrt(g.list.length)), C = settle(R);
    G.forEach((g, k) => {
      const c = C[k], rnd = random(k + 11);
      for (const n of g.list) {
        const d = V(bell(rnd), bell(rnd), bell(rnd)), p = d.multiplyScalar(R[k] * 0.62 / Math.max(1, d.length() * 0.9)).add(c), ink = S.ctx.ink(n);
        S.put(n, p.x, p.y, p.z, (j, per, r, o) => { const own = r() < 0.4, s = own ? 0.45 : R[k] * 0.52, q = own ? p : c; speck(o, q.x + bell(r) * s, q.y + bell(r) * s, q.z + bell(r) * s, ink, own ? 0.9 : 0.45); });
      }
      S.name(g, [c.x, c.y + R[k] * 0.74 + 1, c.z]);
    });
    const w = Math.max(...C.map((c, i) => Math.abs(c.x) + R[i] * 0.8)) * 2 + 6, h = Math.max(...C.map((c, i) => Math.abs(c.y) + R[i] * 0.8)) * 2 + 8;
    return { fit: { w, h }, cam: { theta: 1.35, phi: 1.38, target: [0, 0.8, 0] }, spin: 0.028, size: 0.72 * clamp(w / 56, 0.42, 1), grainSize: 1.15, grainTone: 1.4, deep: 22, close: 22, links: { rest: 0.4, idle: 'strong', each: 1, far: 0.3 } };
  },
  sphere(S, { list }) {
    const G = groupBy(list, S.ctx.by, S.ctx, { max: 24, sort: S.ctx.opts.sort }), N = list.length, R = 21, spots = Array.from({ length: N }, (_, i) => onBall(i, N, R)), free = new Set(spots.keys());
    G.forEach((g, k) => { // each group takes the free places nearest its own point
      const c = onBall(k, G.length, R), mine = [...free].map((i) => [spots[i].distanceToSquared(c), i]).sort((a, b) => a[0] - b[0]).slice(0, g.list.length), mid = V();
      g.list.slice().sort((a, b) => b.t - a.t).forEach((n, i) => {
        const p = spots[mine[i][1]], up = p.clone().normalize(), ink = S.ctx.ink(n), side = V(-up.z, 0, up.x).normalize(), fore = up.clone().cross(side), s = 0.8 * Math.sqrt((4 * Math.PI * R * R) / N) * 0.62;
        free.delete(mine[i][1]); mid.add(p);
        S.put(n, p.x, p.y, p.z, (j, per, r, o) => { const a = bell(r) * s, b = bell(r) * s, q = p.clone().addScaledVector(side, a).addScaledVector(fore, b).setLength(R * (r() < 0.9 ? 1 + 0.012 * bell(r) : 1 + 0.16 * r())); speck(o, q.x, q.y, q.z, ink, 0.75); });
      });
      mid.setLength(R + 3.4);
      S.name(g, mid.toArray());
    });
    return { fit: { w: 58, h: 52 }, cam: { theta: 1.2, phi: 1.3, target: [0, 0, 0] }, spin: 0.05, size: 0.78, grainSize: 1.25, grainTone: 1.5, deep: 26, close: 26, heart: V(), links: { rest: 0.3, idle: 'share', share: 0.16, far: 0.3 }, facing: (p) => p.clone().normalize(), bend: (a, b, m) => m.multiplyScalar(0.45) };
  },
  shells(S, { list }) {
    const G = groupBy(list, S.ctx.by, S.ctx, { max: 6, sort: S.ctx.opts.sort }), open = 1.9; // how wide the cut is
    G.forEach((g, k) => {
      const R = G.length > 1 ? lerp(5.5, 22, k / (G.length - 1)) : 16, N = g.list.length, dense = N;
      const place = (i, n, r) => { const y = 1 - ((i + 0.5) / n) * 2, q = Math.sqrt(Math.max(0, 1 - y * y)), a = Math.PI / 2 + open / 2 + ((i * GOLD) % (Math.PI * 2)) / (Math.PI * 2) * (Math.PI * 2 - open); return [Math.cos(a) * q * r, y * r, Math.sin(a) * q * r]; };
      banded(g.list, S.ctx).forEach((n, i) => { const [x, y, z] = place(i, N, R), ink = S.ctx.ink(n); S.put(n, x, y, z, (j, per, r, o) => { const own = r() < 0.2, [a, b, c] = own ? place(i, N, R) : place((i + r()) % N, dense, R * (1 + 0.012 * bell(r))), s = own ? 0.35 : 0.5; speck(o, a + bell(r) * s, b + bell(r) * s, c + bell(r) * s, ink, own ? 0.8 : 0.5); }); });
      // the cut edges of the shell, seen as two arcs
      for (const a of [Math.PI / 2 + open / 2, Math.PI / 2 - open / 2]) for (let i = 0; i < 40; i++) { const p = (i / 40) * Math.PI, q = ((i + 1) / 40) * Math.PI, at = (t) => [Math.cos(a) * Math.sin(t) * R, Math.cos(t) * R, Math.sin(a) * Math.sin(t) * R]; S.line(at(p), at(q), 0.16); }
      S.name(g, [Math.cos(Math.PI / 2 - open / 2) * R * 0.99, 0.6, Math.sin(Math.PI / 2 - open / 2) * R], 'left');
    });
    return { fit: { w: 60, h: 50 }, cam: { theta: Math.PI / 2 - 0.12, phi: 1.36, target: [0, 0, 0] }, turn: 0.3, size: 0.66, grainSize: 1.15, grainTone: 1.6, deep: 24, close: 24, links: { rest: 0.14, idle: 'share', share: 0.05, far: 0.3 }, bend: (a, b, m) => m.multiplyScalar(0.7) };
  },
  wheel(S, { list, links, nodes }) {
    // Encode quantity by sector area. The square root keeps equally populated
    // bands equal in area, including the narrow ones at the rim.
    const G = groupBy(list, S.ctx.by, S.ctx, { max: 22, sort: S.ctx.opts.sort });
    const gap = Math.min(0.049, 0.78 / G.length), room = 2 * Math.PI - gap * G.length;
    const pt = (a, r) => [Math.cos(a) * r, Math.sin(a) * r, 0];
    const R = 21.3, core = 5.8, area = R * R - core * core;
    const angles = new Map();
    let start = Math.PI / 2;
    for (const g of G) {
      const length = room * g.list.length / list.length, end = start - length, mid = (start + end) * 0.5;
      const steps = Math.max(4, Math.ceil(length * 31));
      const parts = groupBy(g.list, S.ctx.also, S.ctx, { max: 10 });
      let count = 0;
      for (const part of parts) {
        const low = Math.sqrt(core * core + area * count / g.list.length);
        count += part.list.length;
        const high = Math.sqrt(core * core + area * count / g.list.length);
        const pad = Math.min((high - low) * 0.21, 0.29);
        const width = length / part.list.length;
        banded(part.list, S.ctx).forEach((n, i) => {
          const a = start - width * (i + 0.5), col = S.ctx.ink(n);
          const radius = u => Math.sqrt(lerp((low + pad) ** 2, (high - pad) ** 2, u));
          const p = pt(a, radius(n.seed));
          angles.set(n, { p, g });
          S.put(n, ...p, (j, per, r, o) => {
            const theta = a + width * (r() - 0.5);
            speck(o, ...pt(theta, radius(r())), col, 0.69 + r() * 0.5);
          });
        });
        S.ring(high, 0.16, start, end, [0, 0], steps);
      }
      S.ring(core, 0.21, start, end, [0, 0], steps);
      S.ring(R + 0.4, 0.28, start, end, [0, 0], steps);
      for (const a of [start, end]) S.line(pt(a, core), pt(a, R + 0.4), 0.19);
      S.name(g, pt(mid, R + 1.65), Math.abs(Math.cos(mid)) < 0.27 ? 'center' : Math.cos(mid) > 0 ? 'left' : 'right');
      start = end - gap;
    }
    // A bounded selection of real cross-group links keeps the centre legible.
    const boundary = S.guides.length;
    let shown = 0;
    for (const edge of links) {
      const a = angles.get(nodes[edge.a]), b = angles.get(nodes[edge.b]);
      if (!a || !b || a.g === b.g) continue;
      const col = S.ctx.ink(nodes[edge.a]);
      let prev = a.p;
      for (let i = 1; i <= 24; i++) {
        const t = i / 24, q = a.p.map((v, j) => v * (1 - t) ** 2 + b.p[j] * t ** 2);
        S.line(prev, q, 0.19, col);
        prev = q;
      }
      if (++shown === 150) break;
    }
    S.lines = S.guides.splice(boundary);
    return { flat: true, fit: { w: 70, h: 53 }, cam: { ...FRONT, target: [0, 0, 0] }, size: 0.49, grainSize: 1.11, grainTone: 1.4, close: 25, linkLines: true, links: { rest: 0.28, idle: 'share', share: 0, far: 0.3 }, bend: (p, q, m) => m.multiplyScalar(0.13) };
  },
  ribbons(S, { list }) {
    const G = groupBy(list, S.ctx.by, S.ctx, { max: 10, sort: S.ctx.opts.sort }), { t0, t1 } = spanOf(list), W = 64, K = G.length, waves = G.map((g) => waveOf(g.list, t0, t1)), most = Math.max(...waves.flatMap((w) => [...w])) || 1, X = (t) => -W / 2 + ((t - t0) / (t1 - t0)) * W;
    G.forEach((g, k) => {
      const z = (K / 2 - k - 0.5) * 5, high = (u) => 0.25 + (sample(waves[k], u) / most) * 11;
      for (const n of g.list) {
        const x = X(n.t), u = (x + W / 2) / W, y = high(u) * (0.12 + 0.8 * n.seed), c = S.ctx.ink(n);
        S.put(n, x, y, z, (j, per, r, o) => { const q = clamp(x + bell(r) * 1.7, -W / 2, W / 2), h = high((q + W / 2) / W), crest = r() < 0.3; speck(o, q, crest ? h : r() * h, z + bell(r) * 0.12, c, crest ? 1 : 0.42); });
      }
      for (let i = 0; i < 60; i++) S.line([-W / 2 + (i / 60) * W, 0, z], [-W / 2 + ((i + 1) / 60) * W, 0, z], 0.12);
      S.name(g, [-W / 2 - 1.2, 0.4, z], 'right');
    });
    for (const d of dates(t0, t1, 7)) { S.tick(d.text, [X(d.t), -1.4, (K / 2) * 5 + 0.5]); S.line([X(d.t), 0, (K / 2) * 5 - 1], [X(d.t), 0, -(K / 2) * 5 + 1], 0.07); }
    return { fit: { w: 98, h: 56 }, cam: { theta: Math.PI / 2 - 0.42, phi: 1.12, target: [-1, 1.2, 0] }, turn: 0.12, size: 0.6, grainSize: 1.05, grainTone: 1.35, deep: 34, close: 30, links: { rest: 0.3, idle: 'share', share: 0, far: 0.3 }, bend: (a, b, m) => m.add(V(0, 7, 0)) };
  },
  grid(S, { list }) {
    const G = groupBy(list, S.ctx.by, S.ctx, { max: 30, sort: S.ctx.opts.sort }), cols = Math.ceil(Math.sqrt(G.length * 1.5)), rows = Math.ceil(G.length / cols), most = Math.max(...G.map((g) => g.list.length)), s = Math.min(76 / cols, 42 / rows), side = s * 0.72, unit = side / Math.ceil(Math.sqrt(most));
    G.forEach((g, k) => {
      const x = ((k % cols) - (Math.min(cols, G.length) - 1) / 2) * s - side / 2, y = ((rows - 1) / 2 - Math.floor(k / cols)) * s - side / 2 - s * 0.05, per = Math.floor(side / unit + 1e-6);
      banded(g.list, S.ctx).forEach((n, i) => S.tile(n, x + ((i % per) + 0.5) * unit, y + side - (Math.floor(i / per) + 0.5) * unit, unit, unit));
      S.box(x - 0.3, y - 0.3, side + 0.6, side + 0.6, 0.1);
      S.name(g, [x, y + side + s * 0.09, 0], 'left');
    });
    return { flat: true, fit: { w: cols * s + 6, h: rows * s + 17 }, cam: { ...FRONT, target: [0, 5, 0] }, size: clamp(unit * 0.8, 0.3, 1), grainSize: 1, grainTone: 1.35, close: 26, links: { rest: 0.3, idle: 'share', share: 0, far: 0.3 } };
  },
  tree(S, { list, opts }) {
    const inner = opts.open != null ? groupBy(list, S.ctx.by, S.ctx, { max: 26 }).find((g) => g.key === opts.open) : null; // one branch, opened up
    const by = inner ? 'month' : S.ctx.by, then = inner ? 'kind' : S.ctx.by === 'kind' ? 'topic' : 'kind', all = inner ? inner.list : list;
    const G = groupBy(all, by, S.ctx, { max: 26, sort: opts.sort }), share = (n) => n ** 0.8 + 1, total = G.reduce((s, g) => s + share(g.list.length), 0);
    let a = Math.PI * 0.75;
    const way = (n, stops, c) => { // out along the branch: the angle eases from one fork to the next
      const last = stops[stops.length - 1], leaf = V(Math.cos(last[1]) * last[0], Math.sin(last[1]) * last[0]);
      const at = (r) => { let i = 0; while (i < stops.length - 2 && r > stops[i + 1][0]) i++; const [r0, a0] = stops[i], [r1, a1] = stops[i + 1]; return lerp(a0, a1, smooth(clamp((r - r0) / (r1 - r0), 0, 1))); };
      S.put(n, leaf.x, leaf.y, 0, (j, per, r, o) => { if (r() < 0.22) { speck(o, leaf.x + bell(r) * 0.22, leaf.y + bell(r) * 0.22, 0, c, 0.95); return; } const q = last[0] * Math.sqrt(0.02 + 0.98 * r()), t = at(q), s = 0.03 + 0.1 * (1 - q / last[0]); speck(o, Math.cos(t) * q + bell(r) * s, Math.sin(t) * q + bell(r) * s, 0, c, 0.3 + 0.4 * (q / last[0])); });
    };
    for (const g of G) {
      const wide = (share(g.list.length) / total) * Math.PI * 2, mid = a - wide / 2, parts = groupBy(g.list, then, S.ctx, { max: 9 }), size = parts.reduce((s, p) => s + share(p.list.length), 0);
      let b = a - wide * 0.04;
      for (const p of parts) {
        const w = (share(p.list.length) / size) * wide * 0.92, m = b - w / 2, rows = Math.max(1, Math.ceil((p.list.length * 0.5) / (w * 23)));
        p.list.slice().sort((x, y) => x.t - y.t).forEach((n, i) => { const row = i % rows, cols = Math.ceil(p.list.length / rows), t = b - ((Math.floor(i / rows) + 0.5) / cols) * w; way(n, [[0, mid], [8.5, mid], [15.5, m], [21 + row * 0.62, t]], S.ctx.ink(n)); });
        if (parts.length > 1 && w > 0.13) S.ticks.push({ text: p.name, at: [Math.cos(m) * 15.5, Math.sin(m) * 15.5, 0], align: 'center', cls: 'tick', ids: p.list.map((n) => n.id) });
        b -= w;
      }
      const x = Math.cos(mid), y = Math.sin(mid);
      S.name(g, [x * 8.5, y * 8.5, 0], 'center', inner ? {} : { open: g.key });
      a -= wide;
    }
    S.ticks.unshift({ text: inner ? `Back from ${inner.name}` : 'Everything', at: [0, 0, 0], align: 'center', cls: 'lane', ...(inner ? { open: null, ids: [] } : {}) });
    return { flat: true, fit: { w: 62, h: 56 }, cam: { ...FRONT, target: [0, 0, 0] }, size: 0.5, grainSize: 0.95, grainTone: 1.3, close: 26, links: { rest: 0.3, idle: 'share', share: 0, far: 0.3 }, bend: (p, q, m) => m.multiplyScalar(0.5) };
  },
  treemap(S, { list }) {
    const G = groupBy(list, S.ctx.by, S.ctx, { max: 24 }), then = S.ctx.also, W = 74, H = 42;
    for (const t of tiles(G.map((g) => ({ ...g, n: g.list.length })), -W / 2, -H / 2, W, H)) {
      const pad = Math.min(0.35, 0.08 * t.h, 0.08 * t.w), head = t.h > 3 ? Math.min(2.2, t.h * 0.22) : 0;
      const x = t.x + pad, y = t.y + pad, w = t.w - 2 * pad, h = t.h - 2 * pad - head;
      for (const p of tiles(groupBy(t.list, then, S.ctx, { max: 12 }).map(g => ({ ...g, n: g.list.length })), x, y, w, h)) {
        const edge = Math.min(0.12, p.w / 8, p.h / 8);
        S.pack(banded(p.list, S.ctx), p.x + edge, p.y + edge, p.w - 2 * edge, p.h - 2 * edge, 0.81);
        if (p.w > 4 && p.h > 3) S.box(p.x, p.y, p.w, p.h, 0.1);
      }
      S.box(t.x + pad / 2, t.y + pad / 2, t.w - pad, t.h - pad, 0.25);
      if (head && t.w > 4) S.name(t, [t.x + 0.7, t.y + t.h - pad - head / 2, 0], 'left');
    }
    const cell = Math.sqrt((W * H) / list.length);
    return { flat: true, fit: { w: W + 5, h: H + 15 }, cam: { ...FRONT, target: [0, 3.4, 0] }, size: clamp(cell * 0.55, 0.3, 1), grainSize: 1.1, grainTone: 1.4, close: 26, links: { rest: 0.3, idle: 'share', share: 0, far: 0.3 } };
  },
  timeline(S, { list }) {
    const G = groupBy(list, S.ctx.by, S.ctx, { max: 14, sort: S.ctx.opts.sort }), { t0, t1 } = spanOf(list), W = 70, H = Math.min(44, G.length * 5.4), lane = H / G.length, X = (t) => -W / 2 + ((t - t0) / (t1 - t0)) * W, step = 0.42;
    G.forEach((g, k) => {
      const y0 = H / 2 - (k + 0.5) * lane, pile = new Map(), L = g.list.slice().sort((a, b) => a.t - b.t), most = Math.max(1, ...L.map((n) => { const b = Math.round(X(n.t) / step), c = (pile.get(b) || 0) + 1; pile.set(b, c); return c; })), dy = Math.min(step, (lane * 0.84) / most);
      pile.clear();
      const spots = L.map((n) => { const b = Math.round(X(n.t) / step), i = pile.get(b) || 0; pile.set(b, i + 1); return [b * step, y0 + (i % 2 ? 1 : -1) * Math.ceil(i / 2) * dy]; });
      L.forEach((n, i) => {
        const [x, y] = spots[i], next = spots[i + 1], c = S.ctx.ink(n), up = (n.seed - 0.5) * lane * 0.7;
        S.put(n, x, y, 0, (j, per, r, o) => { if (next && r() < 0.6) { const t = r(), e = t * t * (3 - 2 * t); speck(o, lerp(x, next[0], t), lerp(y, next[1], e) + Math.sin(Math.PI * t) * up * Math.min(1, (next[0] - x) / 3) + bell(r) * 0.03, 0, c, 0.5); } else speck(o, x + bell(r) * 0.22, y + bell(r) * 0.22, 0, c, 0.85); });
      });
      S.line([-W / 2, y0 - lane / 2], [W / 2, y0 - lane / 2], 0.07);
      S.name(g, [-W / 2 - 1.2, y0, 0], 'right');
    });
    for (const d of dates(t0, t1, 9)) { S.tick(d.text, [X(d.t), -H / 2 - 1.4, 0]); S.line([X(d.t), -H / 2], [X(d.t), H / 2], 0.07); }
    return { flat: true, fit: { w: W + 24, h: H + 15 }, cam: { ...FRONT, target: [-5, 3, 0] }, size: 0.52, grainSize: 1, grainTone: 1.35, close: 30, links: { rest: 0.3, idle: 'share', share: 0, far: 0.3 } };
  },
};

export const drawShape = (id, ctx) => { const S = new Sheet(ctx); return Object.assign(S, DRAW[id](S, ctx)); };
