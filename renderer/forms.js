// The planned views, on the PC and the phone: Neural, Shapes and Data. Each family answers
// plan(look, ctx) the way BrainLooks does, and gives every entry its share of the grain.
import { NeuralLooks, NEURAL_LOOKS } from './neural.js';
import { DOT } from './galaxy.js';
import { DIMS, INKS, MEASURES, inks } from './dims.js';
import { DATA_LOOKS, drawPlot } from './plots.js';
import { SHAPE_LOOKS, drawShape } from './shapes.js';
import { WHITE, mix } from './brainlooks.js';

export { DIMS, INKS, MEASURES };
// Keep the renderer ids so saved views still restore their precise layout.
// Closely related layouts share one button and a style selector.
const styles = [
  ['Spheres', [['orbits', 'Grouped'], ['sphere', 'Single']]],
  ['Wheel', [['wheel', 'Bands'], ['chord', 'Chords']]],
  ['Bars', [['columns', 'Vertical'], ['ranking', 'Ranked']]],
  ['Heatmap', [['heat', 'Light'], ['matrix', 'Area'], ['rhythm', 'Hours']]],
];
function menu(looks) {
  const seen = new Set(), items = [];
  for (const look of looks) {
    const group = styles.find(([, options]) => options.some(([id]) => id === look.id));
    if (!group) items.push(look);
    else if (!seen.has(group)) {
      seen.add(group);
      items.push({ id: group[1][0][0], name: group[0], options: group[1] });
    }
  }
  return items;
}
export const activeItem = (f, id) => f.menu.find(m => m.id === id || m.options?.some(([k]) => k === id)) || f.menu[0];
export const FORM_MODES = [
  { id: 'brain', label: 'Brain', kicker: 'Topic pathways', looks: NEURAL_LOOKS },
  { id: 'shapes', label: 'Shapes', kicker: 'Structure', looks: SHAPE_LOOKS },
  { id: 'data', label: 'Data', kicker: 'Particle charts', looks: DATA_LOOKS },
].map(f => ({ ...f, menu: menu(f.looks) }));

// 1.2.0 stored the standalone Neural mode under "body". A "nerves" look
// there meant Cascade, while the old Brain mode used it for the spinal view.
export function savedView(mode, look) {
  if (mode === 'threads') return { mode: 'shapes', look: 'timeline' };
  if (mode === 'body') return { mode: 'brain', look: ({ whole: 'neural', nerves: 'cascade', skeleton: 'bloom', brain: 'cortex' })[look] || look || 'neural' };
  if (mode === 'brain') {
    if (look === 'clusters') return { mode: 'shapes', look: 'clusters' };
    if (look === 'strands') return { mode, look: 'cascade' };
    if (!look || look === 'nerves') return { mode, look: 'neural' };
  }
  return { mode, look };
}

// Charts with straight sides, which can grow upwards to fill a phone. Round ones keep their shape.
const UPRIGHT = new Set(['branches', 'treemap', 'timeline', 'spikes', 'heat', 'matrix', 'rhythm', 'sparks', 'returns', 'balance', 'changes', 'columns', 'ranking', 'growth', 'stream', 'wave', 'calendar', 'scatter', 'lifelines', 'flow']);
/** Makes a finished chart up to 2.1 times taller, everything in it by the same amount. */
function stretch(p, grain) {
  const k = Math.min(2.1, (1.35 * p.fit.w) / p.fit.h);
  if (k <= 1) return grain;
  p.fit = { w: p.fit.w, h: p.fit.h * k };
  p.cam = { ...p.cam, target: [p.cam.target[0], p.cam.target[1] * k, p.cam.target[2]] };
  for (const at of p.seat.values()) at.y *= k;
  for (const t of p.ticks) t.at = [t.at[0], t.at[1] * k, t.at[2]];
  for (const g of [...p.guides, ...(p.lines || [])]) { g.a[1] *= k; g.b[1] *= k; }
  return (n, j, per, r, o) => { grain(n, j, per, r, o); o.y *= k; };
}

class Drawn {
  constructor(list, draw) { this.list = list; this.draw = draw; this.live = true; }
  plan(id, ctx) {
    const look = this.list.find((l) => l.id === id), { opts } = ctx;
    if (!ctx.list.length) return { id, seat: new Map(), hub: null, label: null, ticks: [{ text: 'Nothing to show here yet', at: [0, 0, 0], align: 'center', cls: 'lane' }], links: { rest: 0 }, fit: { w: 60, h: 40 }, cam: { theta: Math.PI / 2, phi: 1.55, target: [0, 0, 0] }, size: 1, grain: () => {}, colour: (n) => ctx.rgb(n.group) };
    const S = this.draw(id, Object.assign(ctx, { ink: inks(ctx), by: opts.by?.[id] || look.by, also: opts.also?.[id] || look.also }));
    const { cell, ctx: _, ...p } = S, few = Math.min(1.7, Math.max(1, (600 / ctx.list.length) ** 0.22));
    let grain = (n, j, per, r, o) => cell.get(n)?.(j, per, r, o);
    if (ctx.tall && UPRIGHT.has(id)) grain = stretch(p, grain);
    // the other number of dimensions: charts get some depth, spatial shapes are pressed flat
    const want = opts.dim?.[id];
    if (want === 3 && p.flat) { const inner = grain; p.flat = false; p.cam = { ...p.cam, theta: Math.PI / 2 - 0.5, phi: 1.22 }; p.turn = 0.2; p.deep = 40; for (const at of p.seat.values()) at.z = 1.6; grain = (n, j, per, r, o) => { inner(n, j, per, r, o); o.z += 1.6 * (1 - 2 * r()); }; }
    if (want === 2 && !p.flat) { const inner = grain; p.flat = true; p.spin = 0; p.turn = 0; p.facing = null; p.deep = 0; p.cam = { ...p.cam, theta: Math.PI / 2, phi: 1.55 }; for (const at of p.seat.values()) at.z = 0; for (const t of p.ticks) t.at = [t.at[0], t.at[1], 0]; for (const g of p.guides) { g.a[2] = 0; g.b[2] = 0; } grain = (n, j, per, r, o) => { inner(n, j, per, r, o); o.z = 0; }; }
    return { hub: null, label: null, ...p, id, body: null, size: p.size * few, grain, colour: (n) => mix(ctx.ink(n), WHITE, DOT.white) };
  }
}
export const makeForms = () => ({ brain: new NeuralLooks(inks), shapes: new Drawn(SHAPE_LOOKS, drawShape), data: new Drawn(DATA_LOOKS, drawPlot) });
