// The Data view: charts whose bars, bands and cells are made of the entries themselves. Every entry gets the
// same amount of grain, so what looks fuller is fuller. Desktop only.
import { ARRANGEMENTS, CHARTS } from './arrangements.js';
import { sample, waveOf } from './shapes.js';
import { MEASURES, Sheet, banded, bell, clamp, dates, groupBy, hourName, lastTouch, lerp, smooth, spanOf, speck, steps } from './dims.js';

export const DATA_LOOKS = [
  ...CHARTS,
  { id: 'columns', name: 'Columns', text: 'One column for each group, one block for each entry.', by: 'week' },
  { id: 'ranking', name: 'Ranking', text: 'Groups ranked from largest to smallest. The percentage shows each group’s share of the selection.', by: 'topic' },
  { id: 'growth', name: 'Growth', text: 'Every entry is a thread that starts on the day you saved it, so the pile only grows.', by: 'topic' },
  { id: 'stream', name: 'Stream', text: 'How much of each group you saved over time. A wide band is a busy time for it.', by: 'topic' },
  { id: 'wave', name: 'Wave', text: 'Your pace: the taller the wave, the more you saved around then.', by: null },
  { id: 'clock', name: 'Clock', text: 'The 24 hours of a day. Each entry sits at the time you saved it, stacked outward.', by: null },
  { id: 'calendar', name: 'Calendar', text: 'Every day as a square. The fuller it is, the more you saved that day.', by: null },
  { id: 'rhythm', name: 'Rhythm', text: 'Which hours of which weekdays you save things in.', by: null },
  { id: 'matrix', name: 'Matrix', text: 'Two groupings crossed. A bigger block means more entries that are both.', by: 'topic', also: 'kind' },
  { id: 'ties', name: 'Ties', text: 'Which groups are linked. Each entry sits in the square of the group it has most links to, its grain spread over all of them.', by: 'topic' },
  { id: 'scatter', name: 'Scatter', text: 'Every entry as a point between two measures you choose.', by: null, axes: ['time', 'length'] },
  { id: 'lifelines', name: 'Lifelines', text: 'Each group from its first entry to its last. The line swells when it was busy.', by: 'topic' },
  { id: 'fading', name: 'Fading', text: 'What you used or changed lately is in the middle. What you haven’t touched drifts outward.', by: 'topic' },
  { id: 'flow', name: 'Flow', text: 'Every entry as a thread from where it came from, through its topic, to what it became.', by: null },
];

const FRONT = { theta: Math.PI / 2, phi: Math.PI / 2 - 0.004 };
const flat = (w, h, more = {}) => ({ flat: true, fit: { w: w + 16, h: h + 17 }, cam: { ...FRONT, target: [-2.5, 3.6, 0] }, size: 0.55, grainSize: 1.05, grainTone: 1.4, close: 30, links: { rest: 0.3, idle: 'share', share: 0, far: 0.3 }, ...more });
const W = 70, H = 40, X0 = -W / 2, Y0 = -H / 2;
/** Dates along the bottom, with faint lines up. */
const timeAxis = (S, t0, t1, X, y0 = Y0, y1 = Y0 + H, want = 9) => { for (const d of dates(t0, t1, want)) { S.tick(d.text, [X(d.t), y0 - 1.5, 0]); S.line([X(d.t), y0], [X(d.t), y1], 0.06); } };
const cellSize = (area, n) => clamp(Math.sqrt(area / Math.max(1, n)) * 0.62, 0.3, 1.1);

const DRAW = {
  ...ARRANGEMENTS,
  columns(S, { list, opts }) {
    const G = groupBy(list, S.ctx.by, S.ctx, { max: 32, sort: opts.sort }), most = Math.max(...G.map((g) => g.list.length)), step = Math.min(W / G.length, 9), w = step * 0.7, top = steps(most, 4), high = Math.max(most, top[top.length - 1]), every = Math.ceil(G.length / 11);
    for (const v of top) { const y = Y0 + (v / high) * H; S.line([X0 - 0.5, y], [X0 + G.length * step, y], v ? 0.08 : 0.24); S.tick(v.toLocaleString(), [X0 - 1.2, y, 0], 'right'); }
    G.forEach((g, i) => {
      const x = X0 + (i + 0.5) * step;
      S.pack(banded(g.list, S.ctx), x - w / 2, Y0 + 0.15, w, (g.list.length / high) * H);
      if (i % every === 0) S.name(g, [x, Y0 - 1.6, 0]);
    });
    return flat(W, H, { size: cellSize(w * H, high) });
  },
  ranking(S, { list }) {
    const G = groupBy(list, S.ctx.by, S.ctx, { max: 18, sort: 'size' }), most = G[0].list.length, step = Math.min(H / G.length, 5), h = step * 0.66;
    G.forEach((g, i) => {
      const y = Y0 + H - (i + 0.5) * step;
      S.pack(banded(g.list, S.ctx), X0 + 0.15, y - h / 2, (g.list.length / most) * W * 0.94, h);
      S.name(g, [X0 - 1, y, 0], 'right');
      S.tick(`${Math.round((g.list.length / list.length) * 100)}%`, [X0 + (g.list.length / most) * W * 0.94 + 1, y, 0], 'left');
    });
    S.line([X0, Y0 + H - G.length * step], [X0, Y0 + H], 0.24);
    return flat(W + 8, H, { size: cellSize(h * W, most) });
  },
  growth(S, { list }) {
    const G = groupBy(list, S.ctx.by, S.ctx, { max: 12 }), { t0, t1 } = spanOf(list), N = list.length, X = (t) => X0 + ((t - t0) / (t1 - t0)) * W, B = 120;
    const sums = G.map((g) => { const a = new Float32Array(B + 1); for (const n of g.list) a[Math.ceil(((n.t - t0) / (t1 - t0)) * B)]++; for (let i = 1; i <= B; i++) a[i] += a[i - 1]; return a; });
    const top = steps(N, 4), high = Math.max(N, top[top.length - 1]), k = H / high, under = (g, u) => { let s = 0; for (let i = 0; i < g; i++) { const f = u * B, a = Math.floor(f); s += lerp(sums[i][a], sums[i][Math.min(B, a + 1)], f - a); } return s; };
    for (const v of top) { S.line([X0, Y0 + v * k], [X0 + W, Y0 + v * k], v ? 0.08 : 0.24); S.tick(v.toLocaleString(), [X0 - 1.2, Y0 + v * k, 0], 'right'); }
    G.forEach((g, gi) => {
      g.list.slice().sort((a, b) => a.t - b.t).forEach((n, i) => { // in order, each one its own height in its group
        const u0 = (n.t - t0) / (t1 - t0), c = S.ctx.ink(n), at = (u) => Y0 + (under(gi, u) + i + 0.5) * k;
        S.put(n, X(n.t), at(u0), 0, (j, per, r, o) => { const u = r() < 0.2 ? u0 : lerp(u0, 1, r()); speck(o, X0 + u * W, at(u) + (r() - 0.5) * k, 0, c, u === u0 ? 1 : 0.62); });
      });
      S.name(g, [X0 + W + 1, Y0 + (under(gi, 1) + g.list.length / 2) * k, 0], 'left');
    });
    timeAxis(S, t0, t1, X);
    return flat(W + 16, H, { cam: { ...FRONT, target: [1, 3.6, 0] }, size: 0.45 });
  },
  stream(S, { list }) {
    const G = groupBy(list, S.ctx.by, S.ctx, { max: 10 }), { t0, t1 } = spanOf(list), X = (t) => X0 + ((t - t0) / (t1 - t0)) * W, waves = G.map((g) => waveOf(g.list, t0, t1, 72, 2.6));
    const sum = waves[0].map((_, i) => waves.reduce((s, w) => s + w[i], 0)), k = H / Math.max(...sum), band = (g, u) => { let y = (-sample(sum, u) / 2) * k; for (let i = 0; i < g; i++) y += sample(waves[i], u) * k; return [y, sample(waves[g], u) * k]; };
    G.forEach((g, gi) => {
      for (const n of g.list) {
        const u = (n.t - t0) / (t1 - t0), [y, h] = band(gi, u), c = S.ctx.ink(n);
        S.put(n, X(n.t), y + h * (0.1 + 0.8 * n.seed), 0, (j, per, r, o) => { const q = clamp(u + bell(r) * 0.024, 0, 1), [a, b] = band(gi, q), edge = r() < 0.12; speck(o, X0 + q * W, a + b * (edge ? 0.985 : r()), 0, c, edge ? 1 : 0.6); });
      }
      let best = 0; waves[gi].forEach((v, i) => { if (v > waves[gi][best] && i > 5 && i < 66) best = i; });
      const u = (best + 0.5) / 72, [y, h] = band(gi, u);
      S.name(g, [X0 + u * W, y + h / 2, 0]);
    });
    timeAxis(S, t0, t1, X);
    return flat(W, H, { size: 0.5 });
  },
  wave(S, { list }) {
    const { t0, t1 } = spanOf(list), X = (t) => X0 + ((t - t0) / (t1 - t0)) * W, B = 110, w = waveOf(list, t0, t1, B, 1.7), perDay = B / ((t1 - t0) / 864e5), most = Math.max(...w), k = (H / 2) / most, order = banded(list, S.ctx), rank = new Map(order.map((n, i) => [n, (i + 0.5) / order.length]));
    for (const n of list) {
      const u = (n.t - t0) / (t1 - t0), v = rank.get(n) * 2 - 1, c = S.ctx.ink(n);
      S.put(n, X(n.t), v * sample(w, u) * k * 0.94, 0, (j, per, r, o) => { const q = clamp(u + bell(r) * 0.016, 0, 1), h = sample(w, q) * k, edge = r() < 0.2; speck(o, X0 + q * W, edge ? Math.sign(v) * h : clamp(v + bell(r) * 0.12, -1, 1) * h, 0, c, edge ? 1 : 0.55); });
    }
    let hi = 0; w.forEach((v, i) => { if (v > w[hi]) hi = i; });
    S.tick(`Busiest: about ${Math.max(1, Math.round(most * perDay)).toLocaleString()} a day`, [X0 + ((hi + 0.5) / B) * W, H / 2 + 1.6, 0]);
    S.line([X0, 0], [X0 + W, 0], 0.2);
    timeAxis(S, t0, t1, X);
    return flat(W, H, { size: 0.5 });
  },
  clock(S, { list }) {
    const B = 48, bins = Array.from({ length: B }, () => []), R = 8.5; // half hours
    for (const n of list) { const d = new Date(n.t); bins[Math.floor(((d.getHours() * 60 + d.getMinutes()) / 1440) * B)].push(n); }
    const most = Math.max(...bins.map((b) => b.length)), w = (Math.PI * 2) / B;
    // the area of a wedge grows outward, so its length follows the root and the area stays true
    const out = (v) => Math.sqrt(R * R + (v / most) * (23 * 23 - R * R));
    bins.forEach((b, i) => {
      const a = Math.PI / 2 - (i + 0.5) * w, across = Math.max(1, Math.round(Math.sqrt((b.length * w * 14) / Math.max(1, out(b.length) - R)))), rows = Math.ceil(b.length / across);
      banded(b, S.ctx).forEach((n, k) => {
        const row = Math.floor(k / across), inRow = row === rows - 1 ? b.length - row * across : across, r0 = out((row * across)), r1 = out(Math.min(b.length, (row + 1) * across)), t = a + (((k % across) + 0.5) / inRow - 0.5) * w * 0.86, c = S.ctx.ink(n), m = (r0 + r1) / 2;
        S.put(n, Math.cos(t) * m, Math.sin(t) * m, 0, (j, per, r, o) => { const q = t + ((r() - 0.5) / inRow) * w * 0.84, z = lerp(r0, r1, 0.04 + 0.92 * r()); speck(o, Math.cos(q) * z, Math.sin(q) * z, 0, c, 0.72); });
      });
    });
    S.ring(R - 0.4, 0.26); S.ring(23.4, 0.09); S.ring(out(most / 2), 0.06);
    for (let h = 0; h < 24; h += 3) { const a = Math.PI / 2 - (h / 24) * Math.PI * 2, x = Math.cos(a), y = Math.sin(a), ids = [0, 1].flatMap((k) => bins[(h * 2 + k) % B]).map((n) => n.id); S.line([x * (R - 1.2), y * (R - 1.2)], [x * (R - 0.4), y * (R - 0.4)], 0.4); S.ticks.push({ text: h === 0 ? 'Midnight' : h === 12 ? 'Noon' : hourName(h), at: [x * 25.4, y * 25.4, 0], align: x > 0.3 ? 'left' : x < -0.3 ? 'right' : 'center', cls: 'lane', ids }); }
    const peak = bins.reduce((p, b, i) => (b.length > bins[p].length ? i : p), 0), time = `${Math.floor(peak / 2) % 12 || 12}${peak % 2 ? ':30' : ''} ${peak < 24 ? 'AM' : 'PM'}`;
    S.ticks.push({ text: time, sub: 'busiest', at: [0, 0, 0], align: 'center', cls: 'lane', ids: bins[peak].map((n) => n.id) });
    return flat(56, 51, { fit: { w: 72, h: 60 }, cam: { ...FRONT, target: [0, 0, 0] }, size: 0.5 });
  },
  calendar(S, { list }) {
    const { t0, t1 } = spanOf(list), day = (t) => { const d = new Date(t); d.setHours(0, 0, 0, 0); return +d; }, monday = (t) => { const d = new Date(day(t)); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return +d; }, week = 7 * 864e5;
    const years = []; for (let end = monday(t1); end > t0 - week; end -= 53 * week) years.unshift(end); // a row for each 53 weeks, the newest at the bottom
    const keep = years.slice(-4), first = monday(t0), weeks = keep.length > 1 ? 53 : Math.max(8, Math.round((monday(t1) - first) / week) + 1), s = Math.min(W / weeks, (H - (keep.length - 1) * 3) / (7 * keep.length)), days = new Map();
    for (const n of list) { const k = day(n.t); if (!days.has(k)) days.set(k, []); days.get(k).push(n); }
    const wide = weeks * s, high = keep.length * 7 * s + (keep.length - 1) * 3, last = day(Date.now());
    keep.forEach((end, row) => {
      const y1 = high / 2 - row * (7 * s + 3); let shown = -1;
      for (let w = 0; w < weeks; w++) {
        const d = new Date(end); d.setDate(d.getDate() - (weeks - 1 - w) * 7);
        for (let k = 0; k < 7; k++) {
          const at = new Date(d); at.setDate(at.getDate() + k);
          if (+at > last) break;
          const x = -wide / 2 + w * s, y = y1 - (k + 1) * s, here = days.get(+at);
          if (weeks * keep.length < 120) S.box(x + s * 0.06, y + s * 0.06, s * 0.88, s * 0.88, 0.07);
          if (here) S.pack(banded(here, S.ctx), x + s * 0.08, y + s * 0.08, s * 0.84, s * 0.84, 0.8);
          if (k === 0 && at.getMonth() !== shown && at.getDate() < 8) { shown = at.getMonth(); S.tick(at.toLocaleDateString(undefined, { month: 'short', ...(shown === 0 && { year: 'numeric' }) }), [x + s / 2, y1 + 1.1, 0], 'left'); }
        }
      }
      ['Mon', 'Wed', 'Fri', 'Sun'].forEach((t, k) => S.tick(t, [-wide / 2 - 0.8, y1 - (k * 2 + 0.5) * s, 0], 'right'));
    });
    for (const [k, l] of days) if (!list.length || k < +new Date(keep[0]) - (weeks - 1) * week) for (const n of l) if (!S.seat.has(n)) S.put(n, -wide / 2 - 4, high / 2, 0, (j, per, r, o) => speck(o, 0, 0, 0, [0, 0, 0], 0)); // shortcut: four years are drawn, add rows when a brain gets older than that
    return flat(wide, high, { fit: { w: wide + 14, h: high + 18 }, cam: { ...FRONT, target: [-1.5, 3.4, 0] }, size: clamp(s * 0.34, 0.3, 1) });
  },
  rhythm(S, { list }) {
    const w = W / 24, h = H / 7, at = Array.from({ length: 168 }, () => []);
    for (const n of list) { const d = new Date(n.t); at[((d.getDay() + 6) % 7) * 24 + d.getHours()].push(n); }
    at.forEach((l, i) => { const x = X0 + (i % 24) * w, y = Y0 + H - (Math.floor(i / 24) + 1) * h; S.box(x + 0.12, y + 0.12, w - 0.24, h - 0.24, 0.05); S.pack(banded(l, S.ctx), x + 0.25, y + 0.25, w - 0.5, h - 0.5, 0.75); });
    ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'].forEach((t, k) => S.name({ name: t, list: at.slice(k * 24, k * 24 + 24).flat() }, [X0 - 1, Y0 + H - (k + 0.5) * h, 0], 'right', { dot: false }));
    for (let i = 0; i < 24; i += 3) S.tick(hourName(i), [X0 + i * w, Y0 - 1.5, 0]);
    return flat(W + 6, H, { size: 0.55 });
  },
  matrix(S, { list, opts }) {
    const cols = groupBy(list, S.ctx.by, S.ctx, { max: 14, sort: opts.sort }), rows = groupBy(list, S.ctx.also, S.ctx, { max: 12, sort: opts.sort }), s = Math.min((W - 6) / cols.length, H / rows.length), row = new Map(rows.flatMap((g, i) => g.list.map((n) => [n, i]))), cells = new Map(), w = cols.length * s, h = rows.length * s;
    cols.forEach((g, i) => g.list.forEach((n) => { const k = row.get(n) * 100 + i; if (!cells.has(k)) cells.set(k, []); cells.get(k).push(n); }));
    const most = Math.max(...[...cells.values()].map((l) => l.length));
    for (let i = 0; i < cols.length; i++) for (let j = 0; j < rows.length; j++) S.box(-w / 2 + i * s + s * 0.04, h / 2 - (j + 1) * s + s * 0.04, s * 0.92, s * 0.92, 0.06);
    for (const [k, l] of cells) { const q = s * 0.86 * Math.sqrt(l.length / most), x = -w / 2 + ((k % 100) + 0.5) * s, y = h / 2 - (Math.floor(k / 100) + 0.5) * s; S.pack(banded(l, S.ctx), x - q / 2, y - q / 2, q, q); }
    const turn = cols.length > 8; // two rows of names when they would touch
    cols.forEach((g, i) => S.name(g, [-w / 2 + (i + 0.5) * s, -h / 2 - 1.4 - (turn && i % 2 ? 1.8 : 0), 0], 'center'));
    rows.forEach((g, j) => S.name(g, [-w / 2 - 1, h / 2 - (j + 0.5) * s, 0], 'right', { dot: false }));
    return flat(w + 10, h, { size: cellSize(s * s * 0.74, most) });
  },
  ties(S, { list, nodes, of }) {
    const G = groupBy(list, S.ctx.by, S.ctx, { max: 14 }), K = G.length, s = Math.min((W - 6) / K, H / K), at = new Map(G.flatMap((g, i) => g.list.map((n) => [n.idx, i]))), w = K * s, spot = (i, j) => [-w / 2 + (j + 0.5) * s, w / 2 - (i + 0.5) * s];
    for (let i = 0; i < K; i++) for (let j = 0; j < K; j++) { const [x, y] = spot(i, j); S.box(x - s * 0.46, y - s * 0.46, s * 0.92, s * 0.92, i === j ? 0.16 : 0.05); }
    G.forEach((g, i) => {
      for (const n of g.list) {
        const to = (of.get(n.idx) || []).map((l) => at.get(nodes[l.a === n.idx ? l.b : l.a].idx)).filter((j) => j != null), other = to.filter((j) => j !== i), c = S.ctx.ink(n), tally = new Map(); for (const j of other) tally.set(j, (tally.get(j) || 0) + 1);
        const main = [...tally].sort((a, b) => b[1] - a[1])[0]?.[0] ?? i, r0 = clamp(n.seed * 7919 % 1, 0, 1), [x, y] = spot(i, main);
        S.put(n, x + (n.seed - 0.5) * s * 0.8, y + (r0 - 0.5) * s * 0.8, 0, (j, per, r, o) => { const [a, b] = spot(i, to.length ? to[Math.floor(r() * to.length)] : i); speck(o, a + (r() - 0.5) * s * 0.84, b + (r() - 0.5) * s * 0.84, 0, c, 0.7); });
      }
      const [x, y] = spot(i, i);
      S.name(g, [-w / 2 - 1, y, 0], 'right');
      S.ticks.push({ text: g.name, at: [x, -w / 2 - 1.4 - (K > 7 && i % 2 ? 1.8 : 0), 0], align: 'center', cls: 'tick' });
    });
    return flat(w + 10, w, { size: 0.5 });
  },
  scatter(S, { list, opts }) {
    const [ax, ay] = [opts.sx || 'time', opts.sy || 'length'].map((id) => MEASURES[id]), read = (m) => { // a measure on a line from 0 to 1, with the steps to name
      const v = list.map((n) => m.of(n, S.ctx)), f = m.log ? (x) => Math.log10(1 + x) : (x) => x;
      if (m.time) { const lo = Math.min(...v), hi = Math.max(lo + 864e5, ...v); return { at: (i) => (v[i] - lo) / (hi - lo), marks: dates(lo, hi, 7).map((d) => [(d.t - lo) / (hi - lo), d.text]) }; }
      const hi = m.max ?? Math.max(1, ...v), marks = m.step ? Array.from({ length: Math.floor(hi / m.step) + 1 }, (_, i) => i * m.step) : m.log ? [0, 1, 3, 10, 30, 100, 300, 1000, 3000, 10000, 30000].filter((x) => x <= hi) : steps(hi, 5);
      return { at: (i) => f(v[i]) / f(hi), marks: marks.map((x) => [f(x) / f(hi), m.label ? m.label(x) : x.toLocaleString()]), whole: m.loose || m.log };
    }, x = read(ax), y = read(ay);
    list.forEach((n, i) => {
      const px = X0 + x.at(i) * W + (x.whole ? (n.seed - 0.5) * 1.1 : 0), py = Y0 + y.at(i) * H + (y.whole ? ((n.seed * 7919) % 1 - 0.5) * 1.1 : 0), c = S.ctx.ink(n);
      S.put(n, px, py, 0, (j, per, r, o) => { const s = r() < 0.6 ? 0.22 : 0.7; speck(o, px + bell(r) * s, py + bell(r) * s, 0, c, s < 0.5 ? 0.9 : 0.4); });
    });
    for (const [u, t] of x.marks) { S.tick(t, [X0 + u * W, Y0 - 1.6, 0]); S.line([X0 + u * W, Y0], [X0 + u * W, Y0 + H], 0.06); }
    for (const [u, t] of y.marks) { S.tick(t, [X0 - 1.2, Y0 + u * H, 0], 'right'); S.line([X0, Y0 + u * H], [X0 + W, Y0 + u * H], 0.06); }
    S.line([X0, Y0], [X0 + W, Y0], 0.26); S.line([X0, Y0], [X0, Y0 + H], 0.26);
    S.tick(ax.name, [0, Y0 - 3.4, 0], 'center', 'cap'); S.tick(ay.name, [X0 + 0.6, Y0 + H + 1.4, 0], 'left', 'cap');
    return flat(W + 4, H, { size: 0.62 });
  },
  lifelines(S, { list }) {
    const G = groupBy(list, S.ctx.by, S.ctx, { max: 16 }).map((g) => ({ ...g, ...{ a: Math.min(...g.list.map((n) => n.t)), b: Math.max(...g.list.map((n) => n.t)) } })).sort((p, q) => p.a - q.a), { t0, t1 } = spanOf(list), X = (t) => X0 + ((t - t0) / (t1 - t0)) * W, lane = Math.min(H / G.length, 6), high = lane * G.length, waves = G.map((g) => waveOf(g.list, t0, t1, 90, 1.5)), most = Math.max(...waves.flatMap((w) => [...w]));
    G.forEach((g, k) => {
      const y0 = high / 2 - (k + 0.5) * lane, wide = (u) => 0.1 + Math.sqrt(sample(waves[k], u) / most) * lane * 0.42;
      for (const n of g.list) {
        const u = (n.t - t0) / (t1 - t0), c = S.ctx.ink(n), v = (n.seed * 2 - 1) * 0.85;
        S.put(n, X(n.t), y0 + v * wide(u), 0, (j, per, r, o) => { const lo = (g.a - t0) / (t1 - t0), hi = (g.b - t0) / (t1 - t0), line = r() < 0.16, q = line ? lerp(lo, hi, r()) : clamp(u + bell(r) * 0.014, lo, hi); speck(o, X0 + q * W, y0 + (line ? 0 : (r() * 2 - 1) * wide(q)), 0, c, line ? 0.9 : 0.62); });
      }
      const quiet = Math.round((Date.now() - g.b) / 864e5);
      S.name(g, [X0 - 1, y0, 0], 'right');
      S.tick(quiet > 1 ? `quiet for ${quiet} days` : 'active now', [X(g.b) + 1, y0, 0], 'left');
    });
    timeAxis(S, t0, t1, X, -high / 2, high / 2);
    return flat(W + 14, high, { cam: { ...FRONT, target: [0, 3.6, 0] }, size: 0.5 });
  },
  fading(S, { list }) {
    const G = groupBy(list, S.ctx.by, S.ctx, { max: 18 }), now = Date.now(), days = (n) => Math.max(0, (now - lastTouch(n)) / 864e5), far = Math.max(8, ...list.map(days)), f = (d) => Math.log(1 + d / 3) / Math.log(1 + far / 3), R = 24;
    let a = Math.PI / 2;
    for (const g of G) {
      const wide = (g.list.length / list.length) * Math.PI * 2, mid = a - wide / 2;
      for (const n of g.list) {
        const d = days(n), t = a - wide * (0.04 + 0.92 * n.seed), q = 2.2 + f(d) * (R - 2.2), c = S.ctx.ink(n), old = clamp(d / 120, 0, 1), tone = lerp(1, 0.4, old);
        S.put(n, Math.cos(t) * q, Math.sin(t) * q, 0, (j, per, r, o) => { const u = r() ** 1.6 * lerp(0.7, 3.6, old), w = t + bell(r) * 0.006 * (1 + u) , z = q - u * 0.9 + bell(r) * 0.16; speck(o, Math.cos(w) * z + bell(r) * 0.12, Math.sin(w) * z + bell(r) * 0.12, 0, c, tone * (1 - 0.2 * u)); }); // a short trail back to the middle
      }
      const x = Math.cos(mid), y = Math.sin(mid);
      S.name(g, [x * (R + 1.8), y * (R + 1.8), 0], x > 0.25 ? 'left' : x < -0.25 ? 'right' : 'center');
      a -= wide;
    }
    for (const [d, t] of [[7, 'a week'], [30, 'a month'], [91, '3 months'], [183, '6 months'], [365, 'a year'], [730, '2 years']]) if (d < far) { const q = 2.2 + f(d) * (R - 2.2); S.ring(q, 0.12); S.tick(t, [0, q, 0], 'center', 'ring'); }
    return flat(60, 52, { fit: { w: 74, h: 60 }, cam: { ...FRONT, target: [0, 0, 0] }, size: 0.6 });
  },
  flow(S, { list }) {
    const dims = ['source', 'topic', 'kind'], G = dims.map((d) => groupBy(list, d, S.ctx, { max: 14 })), where = G.map((l) => new Map(l.flatMap((g, i) => g.list.map((n) => [n, i])))), gap = 0.9, N = list.length, slot = [];
    G.forEach((l, c) => {
      const k = (H - gap * (l.length - 1)) / N, x = X0 + 4 + c * ((W - 8) / 2), y = new Map(); let top = H / 2;
      for (const g of l) {
        const next = where[Math.min(2, c + 1)], before = where[Math.max(0, c - 1)], h = g.list.length * k;
        g.list.slice().sort((a, b) => (c < 2 ? next.get(a) - next.get(b) : 0) || before.get(a) - before.get(b) || a.t - b.t).forEach((n, i) => y.set(n, top - (i + 0.5) * k));
        S.line([x, top], [x, top - h], 0.5);
        S.name(g, [x + (c === 2 ? 1.2 : -1.2), top - h / 2, 0], c === 2 ? 'left' : 'right', { dot: c === 1 && (S.ctx.opts.colour || 'topic') === 'topic' });
        top -= h + gap;
      }
      slot.push([x, y, k]);
    });
    for (const n of list) {
      const c = S.ctx.ink(n), P = slot.map(([x, y, k]) => [x, y.get(n), k]);
      S.put(n, P[1][0], P[1][1], 0, (j, per, r, o) => { const s = r() < 0.5 ? 0 : 1, t = r(), e = smooth(t), [x0, y0, k0] = P[s], [x1, y1, k1] = P[s + 1]; speck(o, lerp(x0, x1, t), lerp(y0, y1, e) + (r() - 0.5) * lerp(k0, k1, t), 0, c, 0.62); });
    }
    dims.forEach((d, i) => S.tick(['Came from', 'Topic', 'Became'][i], [slot[i][0], -H / 2 - 1.8, 0], 'center', 'cap'));
    return flat(W + 12, H, { cam: { ...FRONT, target: [0, 3.6, 0] }, size: 0.42 });
  },
};

export const drawPlot = (id, ctx) => { const S = new Sheet(ctx); return Object.assign(S, DRAW[id](S, ctx)); };
