// What entries can be grouped, coloured and measured by in the planned views, and the small pieces those
// views are drawn with. No drawing here, so it can be tested on its own.
import * as THREE from '../node_modules/three/build/three.module.js';
import { KINDS } from './galaxy.js';

const DAY = 864e5;
export const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
export const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
export const lerp = (a, b, t) => a + (b - a) * t;
export const smooth = (t) => t * t * (3 - 2 * t);
export const bell = (r) => r() + r() + r() - 1.5; // about -1.5 to 1.5, mostly near 0

// ------------------------------------------------------------ colour
export const INKS = [['topic', 'Topic'], ['kind', 'Kind'], ['source', 'AI'], ['age', 'Age']];
export const AI_RGB = { claude: [0.93, 0.5, 0.33], openai: [0.13, 0.76, 0.6], gemini: [0.36, 0.58, 1], other: [0.66, 0.68, 0.72] };
export const PALETTES = {
  ocean: [[0.21, 0.32, 1], [0.38, 0.67, 1], [0.71, 0.94, 1]],
  pearl: [[0.36, 0.29, 0.99], [0.73, 0.76, 0.57], [1, 0.98, 0.77]],
  ember: [[0.9, 0.2, 0.09], [1, 0.54, 0.12], [1, 0.91, 0.54]],
  rose: [[0.67, 0.19, 0.38], [1, 0.5, 0.51], [1, 0.83, 0.66]],
  frost: [[0.42, 0.49, 0.57], [0.7, 0.78, 0.84], [1, 1, 1]],
};
const OLD = [0.16, 0.34, 0.95], MIDWAY = [0.62, 0.36, 0.95], NEW = [1, 0.72, 0.3];
const blend = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
/** The colour of an entry under the current choice. */
export function inks(ctx) {
  const base = colours(ctx);
  const stops = PALETTES[ctx.opts.palette];
  if (!stops) return base;
  // Equal categories keep equal colours even when the layout or filters change.
  return n => {
    const [r, g, b] = base(n);
    const t = ctx.opts.colour === 'age' ? clamp((n.t - ctx.domain.t0) / Math.max(1, ctx.domain.t1 - ctx.domain.t0), 0, 1)
      : (r * 0.5 + g * 1.7 + b * 2.33) % 1;
    return t < 0.5 ? blend(stops[0], stops[1], t * 2) : blend(stops[1], stops[2], t * 2 - 1);
  };
}
function colours({ opts, rgb, kind, domain }) {
  const by = opts.colour || 'topic', span = Math.max(1, domain.t1 - domain.t0);
  if (by === 'kind') return kind;
  if (by === 'source') return (n) => AI_RGB[n.source] || AI_RGB.other;
  if (by === 'age') return (n) => { const t = clamp((n.t - domain.t0) / span, 0, 1); return t < 0.5 ? blend(OLD, MIDWAY, t * 2) : blend(MIDWAY, NEW, t * 2 - 1); };
  return (n) => rgb(n.group);
}
export const css = (c) => `rgb(${c.map((v) => Math.round(clamp(v, 0, 1) * 255)).join()})`;

// ------------------------------------------------------------ grouping
const AI_NAME = { claude: 'Claude', openai: 'ChatGPT', gemini: 'Gemini', other: 'You and others' };
const WEEKDAY = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const fmt = (t, o) => new Date(t).toLocaleDateString(undefined, o);
export const hourName = (h) => `${h % 12 || 12} ${h < 12 ? 'AM' : 'PM'}`;
const weekOf = (t) => { const d = new Date(t); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return +d; };
const monthOf = (t) => { const d = new Date(t); return +new Date(d.getFullYear(), d.getMonth(), 1); };
const uses = (n) => n.item.recalls || 0;
export const DIMS = {
  topic: { name: 'Topic', key: (n) => n.group, label: (k, ctx) => ctx.topics[k]?.name || 'No topic' },
  kind: { name: 'Kind', key: (n) => n.kindIdx, label: (k) => KINDS[k].label },
  source: { name: 'AI', key: (n) => (AI_NAME[n.source] ? n.source : 'other'), label: (k) => AI_NAME[k] },
  tag: { name: 'Tag', key: (n) => (n.item.tags || [])[0] || '', label: (k) => k || 'No tag' }, // an entry sits in one place, so its first tag decides
  importance: { name: 'Importance', ordered: true, key: (n) => (n.kind === 'memory' ? n.item.importance || 3 : 0), label: (k) => (k ? `${k} of 5` : 'Not rated') },
  used: { name: 'Times used', ordered: true, key: (n) => Math.min(4, Math.ceil(Math.log2(uses(n) + 1))), label: (k) => ['Never', 'Once', '2 to 3', '4 to 7', '8 or more'][k] },
  day: { name: 'Day', ordered: true, time: true, key: n => new Date(n.t).setHours(0, 0, 0, 0), label: k => fmt(k, { month: 'short', day: 'numeric', year: '2-digit' }) },
  year: { name: 'Year', ordered: true, time: true, key: n => new Date(n.t).getFullYear(), label: String },
  folder: { name: 'Folder', key: (n, ctx) => n.item.cwd || ctx.topics[n.group]?.folder || '', label: k => k.split(/[\\/]/).filter(Boolean).pop() || 'No folder' },
  week: { name: 'Week', ordered: true, time: true, key: (n) => weekOf(n.t), label: (k) => fmt(k, { month: 'short', day: 'numeric' }) },
  month: { name: 'Month', ordered: true, time: true, key: (n) => monthOf(n.t), label: (k) => fmt(k, { month: 'short', year: 'numeric' }) },
  weekday: { name: 'Weekday', ordered: true, key: (n) => (new Date(n.t).getDay() + 6) % 7, label: (k) => WEEKDAY[k] },
  hour: { name: 'Hour', ordered: true, key: (n) => new Date(n.t).getHours(), label: hourName },
};

/** Entries in groups: [{ key, name, list }]. Ordered ones stay in order; the others go from big to small. */
export function groupBy(list, id, ctx, { max = 12, sort = null } = {}) {
  const d = DIMS[id] || DIMS.topic, m = new Map();
  for (const n of list) { const k = d.key(n, ctx); if (!m.has(k)) m.set(k, []); m.get(k).push(n); }
  const out = [...m].map(([key, l]) => ({ key, name: d.label(key, ctx), list: l, topic: d === DIMS.topic ? ctx.topics[key]?.id : null }));
  if (d.ordered && sort !== 'size') {
    out.sort((a, b) => a.key - b.key);
    if (out.length <= max) return out;
    const per = out.length / max; // neighbours share a group
    return Array.from({ length: max }, (_, i) => { const part = out.slice(Math.round(i * per), Math.round((i + 1) * per)); return { key: part[0].key, name: part.length > 1 ? `${part[0].name} to ${part[part.length - 1].name}` : part[0].name, list: part.flatMap((p) => p.list) }; });
  }
  out.sort(sort === 'name' ? (a, b) => a.name.localeCompare(b.name) : (a, b) => b.list.length - a.list.length || (a.key > b.key ? 1 : -1));
  if (out.length > max) { const rest = out.sort((a, b) => b.list.length - a.list.length).splice(max - 1); out.push({ key: 'rest', name: `${rest.length} smaller`, list: rest.flatMap((r) => r.list) }); }
  return out;
}

/** Same colours together, then by date, so stacks show bands instead of noise. */
export function banded(list, ctx) {
  const by = DIMS[ctx.opts.colour || 'topic'], key = by ? by.key : () => 0;
  return list.slice().sort((a, b) => { const p = key(a), q = key(b); return p === q ? a.t - b.t : p > q ? 1 : -1; });
}

// ------------------------------------------------------------ measuring, for the scatter chart
const words = (n) => String(n.item.text || n.item.body || n.item.summary || '').split(/\s+/).filter(Boolean).length + (n.item.messageCount || 0) * 20;
export const lastTouch = (n) => Math.max(n.t, n.item.updatedAt || 0, n.item.lastRecalledAt || 0);
export const MEASURES = {
  time: { name: 'Date saved', time: true, of: (n) => n.t },
  touched: { name: 'Last used or changed', time: true, of: lastTouch },
  hour: { name: 'Time of day', of: (n) => { const d = new Date(n.t); return d.getHours() + d.getMinutes() / 60; }, max: 24, step: 6, label: (v) => hourName(v % 24) },
  length: { name: 'Length in words', log: true, of: words },
  links: { name: 'Connections', log: true, of: (n, ctx) => ctx.of.get(n.idx)?.length || 0 },
  used: { name: 'Times used', log: true, of: uses },
  importance: { name: 'Importance', of: (n) => (n.kind === 'memory' ? n.item.importance || 3 : 0), max: 5, step: 1, loose: true, label: (v) => (v ? String(v) : 'Not rated') },
};

/** Round steps up to a maximum: [0, 20, 40, 60]. */
export function steps(max, want = 4) {
  if (!(max > 0)) return [0];
  const raw = max / want, p = 10 ** Math.floor(Math.log10(raw)), s = Math.max(1, [1, 2, 5, 10].map((k) => k * p).find((k) => k >= raw));
  return Array.from({ length: Math.floor(max / s + 1e-9) + 1 }, (_, i) => i * s);
}
/** Dates worth naming between two moments, no more than `want` of them. */
export function dates(t0, t1, want = 7) {
  const out = [], days = (t1 - t0) / DAY;
  if (days < 1) return [{ t: t0, text: fmt(t0, { month: 'short', day: 'numeric' }) }];
  if (days < 75) { const by = Math.max(1, Math.ceil(days / want)); const d = new Date(t0); d.setHours(0, 0, 0, 0); for (d.setDate(d.getDate() + 1); d <= t1; d.setDate(d.getDate() + by)) out.push({ t: +d, text: fmt(d, { month: 'short', day: 'numeric' }) }); return out; }
  const months = days / 30.4, by = [1, 2, 3, 6, 12, 24, 60].find((k) => months / k <= want) || 120, d = new Date(t0);
  for (d.setHours(0, 0, 0, 0), d.setDate(1), d.setMonth(d.getMonth() + 1); d <= t1; d.setMonth(d.getMonth() + 1)) if ((d.getFullYear() * 12 + d.getMonth()) % by === 0) out.push({ t: +d, text: by >= 12 ? String(d.getFullYear()) : fmt(d, { month: 'short', ...((d.getMonth() === 0 || !out.length) && { year: 'numeric' }) }) });
  return out;
}
/** The dates a list covers, with a little room when there is only one. */
export function spanOf(list) {
  let t0 = Infinity, t1 = -Infinity;
  for (const n of list) { t0 = Math.min(t0, n.t); t1 = Math.max(t1, n.t); }
  return t1 - t0 < DAY ? { t0: t0 - DAY, t1: t1 + DAY } : { t0, t1 };
}

// ------------------------------------------------------------ a view being drawn
export const speck = (o, x, y, z, c, tone) => { o.x = x; o.y = y; o.z = z; o.r = c[0] * tone; o.g = c[1] * tone; o.b = c[2] * tone; };
/** Collects where entries sit, what their grain does, the names and the thin lines of one view. */
export class Sheet {
  constructor(ctx) { this.ctx = ctx; this.seat = new Map(); this.cell = new Map(); this.ticks = []; this.guides = []; }
  put(n, x, y, z, grain) { this.seat.set(n, V(x, y, z)); this.cell.set(n, grain); }
  /** An entry that fills a small rectangle: its grain covers it evenly, so brightness means amount. */
  tile(n, x, y, w, h, tone = 0.62) { const c = this.ctx.ink(n); this.put(n, x, y, 0, (j, per, r, o) => speck(o, x + (r() - 0.5) * w * 0.94, y + (r() - 0.5) * h * 0.94, 0, c, tone * (0.6 + 0.6 * r()))); }
  /** A list packed into a rectangle from its lower left corner, row by row. */
  pack(list, x, y, w, h, tone) {
    if (!list.length) return;
    const cols = Math.max(1, Math.round(Math.sqrt((list.length * w) / Math.max(h, 1e-6)))), rows = Math.ceil(list.length / cols), cw = w / cols, ch = h / rows;
    list.forEach((n, i) => { const row = Math.floor(i / cols), inRow = row === rows - 1 ? list.length - row * cols : cols, wide = w / inRow; this.tile(n, x + ((i % cols) + 0.5) * (row === rows - 1 ? wide : cw), y + (row + 0.5) * ch, row === rows - 1 ? wide : cw, ch, tone); });
  }
  line(a, b, alpha = 0.12, col = [0.74, 0.77, 0.84], alpha2 = alpha) { this.guides.push({ a: [a[0], a[1], a[2] || 0], b: [b[0], b[1], b[2] || 0], alpha, alpha2, col }); }
  ring(r, alpha = 0.1, from = 0, to = Math.PI * 2, c = [0, 0], n = 96) { for (let i = 0; i < n; i++) { const p = lerp(from, to, i / n), q = lerp(from, to, (i + 1) / n); this.line([c[0] + Math.cos(p) * r, c[1] + Math.sin(p) * r], [c[0] + Math.cos(q) * r, c[1] + Math.sin(q) * r], alpha); } }
  box(x, y, w, h, alpha = 0.16) { this.line([x, y], [x + w, y], alpha); this.line([x + w, y], [x + w, y + h], alpha); this.line([x + w, y + h], [x, y + h], alpha); this.line([x, y + h], [x, y], alpha); }
  /** The name of a group. Pressing it picks its entries. */
  name(g, at, align = 'center', more = {}) {
    if (!g.list.length) return;
    const same = more.dot ?? (this.ctx.opts.colour || 'topic') === this.ctx.by; // the dot shows its colour, where the group has just one
    this.ticks.push({ text: g.name, sub: g.list.length.toLocaleString(), at, align, cls: 'lane', ids: g.list.map((n) => n.id), topic: g.topic, ...more, dot: same ? css(this.ctx.ink(g.list[0])) : null });
  }
  tick(text, at, align = 'center', cls = 'tick') { this.ticks.push({ text, at, align, cls }); }
}
