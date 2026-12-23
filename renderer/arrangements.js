// Extra particle layouts. Every seat is an actual entry. Bins and category
// names retain their entry IDs, so a label is another way to open the source.
import { V, banded, bell, clamp, dates, groupBy, lerp, spanOf, speck, steps } from './dims.js';
import { random } from './brainlooks.js';

export const STRUCTURES = [
  { id: 'orbits', name: 'Spheres', text: 'A globe per group. Each band on a globe represents a subgroup.', by: 'topic', also: 'kind' },
  { id: 'branches', name: 'Branches', text: 'Follow the branches from each group to its subgroups. Click a branch name to see its entries.', by: 'topic', also: 'kind' },
  { id: 'chord', name: 'Chord', text: 'Arcs show the groups. Each crossing strand follows a link between two groups.', by: 'topic' },
  { id: 'field', name: 'Cloud', text: 'Entries spread out by date. Each group follows a curved path. Busy periods look denser.', by: 'topic' },
];
export const CHARTS = [
  { id: 'spikes', name: 'Spikes', text: 'The height of each spike is the number saved in that period. Click a peak to inspect it.', by: 'day' },
  { id: 'heat', name: 'Heatmap', text: 'Brighter cells contain more entries. Swap the axes to compare the same groups another way.', by: 'weekday', also: 'hour' },
  { id: 'sparks', name: 'Sparklines', text: 'One activity curve per group. Each row uses its own peak, shown at the right.', by: 'topic' },
  { id: 'returns', name: 'Returns', text: 'Lines connect consecutive visits to the same group. A higher arch means a longer gap.', by: 'topic' },
  { id: 'balance', name: 'Balance', text: 'Compare the two halves of the selected date range. Earlier entries grow left, later entries grow right.', by: 'topic' },
  { id: 'changes', name: 'Transitions', text: 'Each point records the next group you saved to, in time order. Columns show where you started and rows show where you went.', by: 'topic' },
];
const front = { theta: Math.PI / 2, phi: Math.PI / 2, target: [0, 0, 0] };
const chart = (w = 92, h = 57, extra = {}) => ({
  fit: { w, h }, cam: front, flat: true, size: 0.5, grainTone: 1.22, grainSize: 1.05, close: 25,
  links: { rest: 0.5, idle: 'share', share: 0, far: 0.3 }, ...extra,
});
const TAU = Math.PI * 2;
const order = (a, b) => a.t - b.t || a.id.localeCompare(b.id);
const groups = (S, max) => groupBy(S.ctx.list, S.ctx.by, S.ctx, { max, sort: S.ctx.opts.sort });
const axis = (S, t0, t1, x, base = -20) => {
  for (const d of dates(t0, t1, 8)) {
    S.line([x(d.t), base], [x(d.t), 21], 0.095);
    S.tick(d.text, [x(d.t), base - 1.8, 0]);
  }
};
const space = (deep = 28) => ({ flat: false, deep, spin: 0.035, cam: { ...front, theta: 1.37, phi: 1.42 } });

export const ARRANGEMENTS = {
  orbits(S) {
    const G = groups(S, 16), cols = Math.min(G.length, Math.ceil(Math.sqrt(G.length * 1.3))), rows = Math.ceil(G.length / cols);
    const size = Math.min(76 / cols, 48 / rows), peak = Math.max(...G.map(g => g.list.length));
    G.forEach((g, i) => {
      const x = ((i % cols) - (Math.min(cols, G.length - Math.floor(i / cols) * cols) - 1) / 2) * size;
      const y = ((rows - 1) / 2 - Math.floor(i / cols)) * size, z = Math.sin(i * 2.4) * size * 0.24;
      const radius = size * (0.13 + 0.24 * Math.cbrt(g.list.length / peak));
      const parts = groupBy(g.list, S.ctx.also, S.ctx, { max: 14 });
      let j = 0;
      for (const part of parts) for (const n of part.list) {
        const c = S.ctx.ink(n), lat = 1 - 2 * (j++ + 0.5) / g.list.length;
        const at = (a, v, d) => {
          const w = d * Math.sqrt(Math.max(0, 1 - v * v));
          return V(x + w * Math.cos(a), y + v * d, z + w * Math.sin(a));
        };
        const lon = j * 2.39996, p = at(lon, lat, radius);
        S.put(n, p.x, p.y, p.z, (k, per, r, o) => {
          const q = at(lon + bell(r) * 0.7, clamp(lat + bell(r) * 0.15, -1, 1), radius * (0.87 + 0.13 * r()));
          speck(o, q.x, q.y, q.z, c, 0.56 + r() * 0.39);
        });
      }
      S.name(g, [x, y - radius - 1.4, z]);
    });
    return chart(size * cols + 10, size * rows + 9, { ...space(), spin: 0, turn: 0.34,
      links: { rest: 0.46, idle: 'strong', each: 1, far: 0.3 } });
  },

  field(S, { list }) {
    const G = groups(S, 32), { t0, t1 } = spanOf(list);
    G.forEach((g, i) => {
      const angle = i * 2.39996, rad = 16 * Math.sqrt(i / G.length);
      const y = Math.cos(angle) * rad, z = Math.sin(angle) * rad;
      for (const n of g.list) {
        const c = S.ctx.ink(n), rnd = random(Math.floor(n.seed * 2147483647));
        const x = ((n.t - t0) / (t1 - t0) - 0.5) * 56;
        const v = y + 4 * Math.sin(x / 14 + i * 3.2) + bell(rnd) * 9, w = z + bell(rnd) * 12;
        S.put(n, x, v, w, (j, per, r, o) => {
          const s = 2 + 12 * r() ** 3;
          speck(o, x + bell(r) * s, v + bell(r) * s, w + bell(r) * s, c, 0.55 + 0.55 * r());
        });
      }
      S.name(g, [0, y, z]);
    });
    return chart(84, 62, { ...space(48), grainSize: 1.35, grainTone: 1.55, links: { rest: 0.45, idle: 'share', share: 0.08, far: 0.22 } });
  },

  branches(S) {
    const G = groups(S, 12), width = 76 / G.length;
    S.tick(`${S.ctx.list.length.toLocaleString()} entries`, [0, 22, 0], 'center', 'lane');
    const limb = (x, y, a, b, col) => {
      let prev = [x, y];
      for (let i = 1; i <= 18; i++) {
        const t = i / 18, next = [lerp(x, a, t * t * (3 - 2 * t)), lerp(y, b, t)];
        S.line(prev, next, 0.45, col); prev = next;
      }
    };
    G.forEach((g, i) => {
      const x = (i + 0.5) * width - 38, c = S.ctx.ink(g.list[0]);
      limb(0, 20, x, 11, c);
      S.name(g, [x, 10, 0]);
      const parts = groupBy(g.list, S.ctx.also, S.ctx, { max: 6 });
      parts.forEach((part, j) => {
        const a = x + ((j + 0.5) / parts.length - 0.5) * width * 0.92;
        const y = 1 - j * 1.4;
        limb(x, 9, a, y, c);
        S.name(part, [a, y - 0.9, 0], 'center', { dot: false });
        const w = width * 0.83 / parts.length;
        S.pack(banded(part.list, S.ctx), a - w / 2, -21, w, y + 18.6, 0.76);
      });
    });
    return chart(88, 54);
  },

  chord(S, { list, links, nodes }) {
    const G = groups(S, 24), gap = 0.045, angles = new Map();
    const pt = (a, r) => [Math.cos(a) * r, Math.sin(a) * r, 0];
    let start = Math.PI / 2;
    for (const g of G) {
      const length = (TAU - gap * G.length) * g.list.length / list.length;
      const mid = start + length / 2;
      S.name(g, pt(mid, 23.4), Math.cos(mid) < -0.25 ? 'right' : Math.cos(mid) > 0.25 ? 'left' : 'center');
      S.ring(19, 0.4, start, start + length, [0, 0], Math.max(2, Math.ceil(length * 22)));
      g.list.forEach((n, i) => {
        const a = start + length * (i + 0.5) / g.list.length;
        const c = S.ctx.ink(n), p = pt(a, 19.5 + n.seed * 2.1);
        angles.set(n, { a, g });
        S.put(n, ...p, (j, per, r, o) => {
          const q = pt(a + (r() - 0.5) * length / g.list.length, 19.35 + r() * 2.6);
          speck(o, ...q, c, 0.76 + r() * 0.24);
        });
      });
      start += gap + length;
    }
    // Only real, visible cross-group edges enter the bundle.
    let used = 0;
    for (const l of links) {
      const na = nodes[l.a], nb = nodes[l.b], a = angles.get(na), b = angles.get(nb);
      if (!a || !b || a.g === b.g || used++ >= 1100) continue;
      const p = pt(a.a, 19), q = pt(b.a, 19), col = S.ctx.ink(na);
      let prev = p;
      for (let k = 1; k <= 24; k++) {
        const t = k / 24, next = p.map((v, i) => v * (1 - t) ** 2 + q[i] * t * t);
        S.line(prev, next, 0.17, col); prev = next;
      }
    }
    S.lines = S.guides.splice(S.guides.length - Math.min(1100, used) * 24);
    return chart(73, 55, { linkLines: true, bend: (a, b, m) => m.multiplyScalar(0.08) });
  },

  spikes(S) {
    const G = groups(S, 210), peak = Math.max(...G.map(g => g.list.length)), dx = 74 / G.length;
    for (const t of steps(peak, 5)) {
      const y = -20 + 40 * t / peak;
      S.line([-37, y], [37, y], t ? 0.08 : 0.25); S.tick(String(t), [-38, y, 0], 'right');
    }
    G.forEach((g, i) => {
      const x = -37 + (i + 0.5) * dx, h = g.list.length * 40 / peak;
      const tone = S.ctx.ink(g.list[0]);
      S.line([x, -20], [x, h - 20], 0.72, tone, 0.35);
      const w = Math.min(0.8, dx * 0.62);
      S.pack(banded(g.list, S.ctx), x - w / 2, -20, w, h, 0.65);
      S.ticks.push({ text: String(g.list.length), cls: 'tick peak', at: [x, h - 19, 0], align: 'center', ids: g.list.map(n => n.id) });
      if (!(i % Math.ceil(G.length / 9))) S.name(g, [x, -22, 0], 'center', { sub: '', dot: false });
    });
    return chart(86, 51, { size: 0.38, grainTone: 0.96 });
  },

  sparks(S, { list }) {
    const G = groups(S, 12), { t0, t1 } = spanOf(list), dx = 64 / 74, dy = 40 / G.length;
    const x = t => -29 + (t - t0) * 64 / (t1 - t0);
    axis(S, t0, t1, x);
    G.forEach((g, i) => {
      const y = 20 - (i + 1) * dy, bins = Array.from({ length: 74 }, () => []);
      for (const n of g.list) bins[Math.min(73, Math.floor((x(n.t) + 29) / dx))].push(n);
      const peak = Math.max(1, ...bins.map(l => l.length)), c = S.ctx.ink(g.list[0]);
      S.name(g, [-30, y + dy * 0.43, 0], 'right');
      S.tick(String(peak), [36, y + dy * 0.43, 0], 'left');
      let prev = [-29, y];
      bins.forEach((bucket, k) => {
        const h = dy * 0.81 * bucket.length / peak, next = [-29 + (k + 0.5) * dx, y + h];
        S.line(prev, next, 0.78, c); prev = next;
        S.pack(bucket, next[0] - dx / 2, y, dx, h, 0.7);
      });
    });
    return chart(94, 50, { size: 0.32 });
  },

  returns(S, { list }) {
    const G = groups(S, 10), { t0, t1 } = spanOf(list), dy = 40 / G.length;
    const x = t => -29 + (t - t0) * 64 / (t1 - t0);
    axis(S, t0, t1, x);
    G.forEach((g, i) => {
      const y = 20 - (i + 1) * dy, sorted = g.list.slice().sort(order);
      S.name(g, [-30, y, 0], 'right');
      S.line([-29, y], [35, y], 0.17);
      sorted.forEach((n, j) => {
        const a = x(n.t), gap = j ? a - x(sorted[j - 1].t) : 0, c = S.ctx.ink(n);
        const h = dy * 0.86 * Math.sqrt(gap / (gap + 2));
        S.put(n, a, y, 0, (k, per, r, o) => {
          const u = r();
          speck(o, a - gap * u, y + 4 * h * u * (1 - u) + 0.1 * bell(r), 0, c, 0.77);
        });
      });
    });
    return chart(94, 50, { size: 0.36, grainTone: 0.82 });
  },

  balance(S, { list }) {
    const G = groups(S, 14), { t0, t1 } = spanOf(list), mid = (t0 + t1) / 2;
    const halves = G.map(g => [g.list.filter(n => n.t < mid), g.list.filter(n => n.t >= mid)]);
    const peak = Math.max(1, ...halves.flat().map(l => l.length)), step = 40 / G.length;
    S.line([0, -20], [0, 21], 0.55);
    S.tick('Before ' + new Date(mid).toLocaleDateString(), [-1, 22, 0], 'right');
    S.tick('From midpoint', [1, 22, 0], 'left');
    G.forEach((g, i) => {
      const y = 20 - (i + 0.5) * step;
      S.name(g, [-31, y, 0], 'right');
      halves[i].forEach((l, j) => {
        const w = 28 * l.length / peak;
        S.pack(banded(l, S.ctx), j ? 0.3 : -w - 0.3, y - step * 0.36, w, step * 0.72, 0.78);
        S.tick(String(l.length), [(w + 0.8) * (j ? 1 : -1), y, 0], j ? 'left' : 'right');
      });
    });
    return chart(96, 54);
  },

  heat(S, ctx) { return cross(S, ctx, false); },
  changes(S, ctx) { return cross(S, ctx, true); },
};

function cross(S, { list }, next) {
  const cols = groups(S, 18), rows = next ? [...cols, { name: 'Last', list: [] }] : groupBy(list, S.ctx.also, S.ctx, { max: 16 });
  const sorted = list.slice().sort(order), row = new Map(), col = new Map(), cells = new Map();
  rows.forEach((g, i) => g.list.forEach(n => row.set(n, i)));
  cols.forEach((g, i) => g.list.forEach(n => col.set(n, i)));
  sorted.forEach((n, i) => {
    const j = next ? row.get(sorted[i + 1]) ?? rows.length - 1 : row.get(n);
    const k = j * cols.length + col.get(n);
    if (!cells.has(k)) cells.set(k, []);
    cells.get(k).push(n);
  });
  const w = Math.min(9, 64 / cols.length), h = Math.min(w, 40 / rows.length);
  const x0 = -cols.length * w / 2, y0 = rows.length * h / 2, peak = Math.max(...[...cells.values()].map(l => l.length));
  cols.forEach((g, i) => S.name(g, [x0 + (i + 0.5) * w, -y0 - 1.6 - 1.8 * (i % 2), 0]));
  rows.forEach((g, j) => {
    const y = y0 - (j + 1) * h;
    const at = [x0 - 1, y + h / 2, 0];
    if (next) S.tick(g.name, at, 'right'); else S.name(g, at, 'right');
    cols.forEach((_, i) => {
      const x = x0 + i * w, bucket = cells.get(j * cols.length + i);
      S.box(x + 0.09, y + 0.09, w - 0.18, h - 0.18, 0.1);
      if (!bucket) return;
      const power = Math.sqrt(bucket.length / peak);
      S.pack(banded(bucket, S.ctx), x + 0.14, y + 0.14, w - 0.28, h - 0.28, 0.52 + 0.56 * power);
      S.ticks.push({ text: String(bucket.length), at: [x + w / 2, y + h / 2, 0], cls: 'tick peak', align: 'center', ids: bucket.map(n => n.id) });
    });
  });
  return chart(Math.max(47, 24 - 2 * x0), Math.max(34, 16 + 2 * y0), { cam: { ...front, target: [-4, -1, 0] }, size: 0.34 });
}
