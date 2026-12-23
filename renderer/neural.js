// The desktop uses a single Brain family. Neural and Drift share a coordinate
// system, so a point on a fibre stays with it when the view turns sideways.
import { CatmullRomCurve3 } from '../node_modules/three/build/three.module.js';
import { BRAIN_LOOKS, BrainLooks, Path, WHITE, makeBrain, mix, neuralShell, random } from './brainlooks.js';
import { V, bell, clamp, speck } from './dims.js';

export const NEURAL_LOOKS = [
  { id: 'neural', name: 'Neural', paths: true, text: 'Recent entries gather in the brain. Follow each topic down the spine and out along its branches.' },
  { id: 'cortex', name: 'Cortex', text: 'See the two hemispheres up close. Each topic occupies a region of the brain.' },
  { id: 'drift', name: 'Drift', paths: true, text: 'Follow the same entries from the brain on the left through the branching pathways on the right.' },
  { id: 'cascade', name: 'Cascade', paths: true, text: 'Follow a topic from its patch in the brain to a cluster at the end of its strands.' },
  { id: 'bloom', name: 'Bloom', paths: true, text: 'Each topic spreads into a cloud. Its size reflects how many entries it holds.' },
  { id: 'spine', name: 'Spine', paths: true, text: 'Time runs down the central strand. The wider a branch, the more you saved in that period.' },
  ...BRAIN_LOOKS.filter(l => l.id === 'fibres' || l.id === 'bursts'),
];

const TAU = Math.PI * 2;
const wrap = v => v - Math.floor(v);
const choose = (a, t) => a[Math.floor(wrap(t) * a.length)];
const cord = y => V(0, y, -3.1 + 2.55 * Math.sin((10 - y) * 0.112) - 0.027 * (10 - y));
const NECK = 10, END = -35.5;
let scan, glass;
function model() {
  if (scan) return scan;
  const B = makeBrain(cord(NECK), 0.96, 0.96);
  // The mesh includes both hemispheres, the cerebellum and the stem. Take
  // samples from the joined surface so the stem and the first fibre meet.
  const { p, h, cortex } = B.shell, field = [];
  for (let i = 0; i < p.length; i += 3) {
    const x = p[i], y = p[i + 1], z = p[i + 2];
    const t = Math.atan2(y - B.heart.y + 0.55 * Math.sin(z), x - B.heart.x + 0.47 * Math.sin(y));
    field.push({ x, y, z, a: t + z * 0.025, tone: 0.45 + 0.53 * h[i / 3], inner: i / 3 >= cortex });
  }
  field.sort((a, b) => a.a - b.a);
  scan = { B, field };
  return scan;
}

function filament(points, n = 54) {
  return new Path(new CatmullRomCurve3(points).getPoints(n));
}
function trace(lines, path, group, col, brightness, phase) {
  const pts = path.p;
  for (let j = 1; j < pts.length; j++) {
    const t = j / (pts.length - 1);
    lines.push({ a: pts[j - 1].toArray(), b: pts[j].toArray(), group, col,
      alpha: brightness * (1 - 0.65 * t ** 4), t: -1, phase: phase + (j - 1) / (pts.length - 1), endPhase: phase + t });
  }
}

// Each level leaves the cord in a pair. Rounded upper branches describe the
// shoulders. The lower pairs curve forward and taper towards the centre.
function rib(i, levels, side) {
  const f = i / (levels - 1), y = 5.6 - 37.6 * f, origin = cord(y);
  const rnd = random(724 + i * 892 + side * 11);
  const shoulder = Math.exp(-(((f - 0.22) / 0.125) ** 2));
  const neck = Math.exp(-((f / 0.11) ** 2));
  const low = clamp((f - 0.57) / 0.43, 0, 1) ** 1.42;
  const reach = 17.5 + 9.8 * shoulder - 8.6 * neck - 10.4 * low + bell(rnd) * 0.85;
  const rise = 1.75 + 1.55 * shoulder - 3.45 * low + bell(rnd) * 0.67;
  const drop = 6.6 + 18.2 * shoulder - 4 * neck + 1.6 * low + bell(rnd) * 0.96;
  const front = 5.4 * (1 - low) * (1 - shoulder);
  const at = (x, dy, dz) => origin.clone().add(V(side * x, dy, dz));
  const arc = Path.curve(origin, at(0.49 * reach, rise, 0.3 * front),
    at(1.07 * reach, rise - 0.24 * drop, 1.45 * front),
    at(reach * (0.86 - 0.12 * shoulder), -drop, front), 40);
  const forks = [];
  for (let j = 0; j < 6; j++) {
    const t = 0.31 + (j + rnd() * 0.54) * 0.1;
    const a = arc.at(arc.len * t), dir = arc.way(arc.len * t);
    const sign = j % 2 ? 1 : -1, len = (0.22 + rnd() * 0.24) * arc.len * (1.26 - t);
    const end = a.clone().addScaledVector(dir, len).add(V(side * sign * len * 0.62, -len * (0.34 + 0.36 * sign), bell(rnd) * len * 0.48));
    end.y = Math.max(-41, end.y);
    const fork = Path.curve(a, a.clone().addScaledVector(dir, len * 0.42), end.clone().add(V(-side * 0.35, len * 0.45, 0)), end, 14);
    forks.push(fork);
    const b = fork.at(0.54 * fork.len);
    forks.push(Path.curve(b, fork.at(0.68 * fork.len), end.clone().add(V(-side * sign, 0.6, 0)), end.clone().add(V(-side * sign * len * 0.49, 0.4 - rnd(), rnd() - 0.5)), 8));
  }
  return { arc, forks, side, y, f };
}

// Give every visible topic at least one tier, and apportion the remaining
// space by size. Even a single topic draws the full silhouette.
function tiers(groups) {
  const active = groups.map((g, i) => g.length ? i : -1).filter(i => i >= 0);
  const levels = clamp(active.length, 16, 22), pairs = active.map(() => 1);
  for (let i = active.length; i < levels && active.length; i++) {
    let k = 0;
    const score = j => groups[active[j]].length / pairs[j] ** 1.48;
    for (let j = 1; j < active.length; j++) if (score(j) > score(k)) k = j;
    pairs[k]++;
  }
  let cursor = 0;
  const rows = Array.from({ length: levels }, (_, i) => [-1, 1].map(side => rib(i, levels, side)));
  const owned = groups.map(() => []);
  active.forEach((g, i) => {
    for (let j = 0; j < pairs[i]; j++) owned[g].push(...rows[cursor++ % levels]);
  });
  return { active, levels, rows, owned };
}

function spinal(ctx, ink, drift) {
  const { list, groups, opts } = ctx, { B, field } = model();
  const seat = new Map(), samples = new Map(), hub = [], label = [], lines = [];
  const { active, levels, rows, owned } = tiers(groups), layer = opts.fibres !== false;
  const spine = filament(Array.from({ length: 32 }, (_, i) => cord(13 - 49 * i / 31)), 84);
  const at = (p, t, v = V()) => p.at(clamp(t, 0, 1) * p.len, v);
  const surface = (q, d, o) => {
    o.set(q.x, q.y, q.z);
    if (!q.inner) o.lerp(B.heart, d);
    return o;
  };
  const stems = [];
  for (let i = 0; i < 9; i++) {
    const x = (i - 4) * 1.12, foot = cord(END + 0.6);
    stems.push(Path.curve(foot, cord(END - 2), cord(-39).add(V(0.62 * x, 0, 0)), cord(-42 + Math.abs(x) * 0.77).add(V(x, 0, 1)), 14));
  }
  if (layer && list.length) {
    trace(lines, spine, -9, WHITE, 0.42, 0);
    for (const p of stems) trace(lines, p, -9, WHITE, 0.13, 0.12);
  }
  let offset = 0;
  active.forEach((g, rank) => {
    const group = groups[g].slice().sort((a, b) => b.t - a.t || a.id.localeCompare(b.id));
    const count = group.length, paths = owned[g], col = ink(group[0]);
    const lo = offset / list.length, span = count / list.length;
    offset += count;
    const patch = t => choose(field, lo + wrap(t) * span);
    const rnd = random(7131 + g * 221), tracts = [];
    const aim = paths[Math.floor(paths.length / 4) * 2 + rank % 2];
    hub[g] = at(aim.arc, 0.54);
    label[g] = at(aim.arc, 0.64).add(V(aim.side * 2, -0.8, 0));
    if (layer && rank < levels) {
      for (const path of paths) {
        trace(lines, path.arc, g, col, 0.095, 0.65 - path.f * 0.64);
        for (let i = 0; i < path.forks.length; i += 2) trace(lines, path.forks[i], g, col, 0.12, 0.24);
      }
    }
    const bundles = Math.min(22, Math.ceil(42 * span + 11 / active.length));
    for (let j = 0; j < bundles; j++) {
      const start = surface(patch(rnd()), 0.14, V()), path = paths[j % paths.length];
      const a = (rank + j * 0.7) * 2.4, s = Math.cos(a), z = Math.sin(a);
      const end = at(path.arc, 0.34 + rnd() * 0.26);
      const trunk = filament([start, start.clone().lerp(B.heart, 0.42).add(V(s, -2, z)),
        cord(14).add(V(s * 1.2, 0, z * 1.2)), cord(9).add(V(s * 0.79, 0, z * 0.79)),
        cord(path.y + 1).add(V(s * 0.58, 0, z * 0.58)), at(path.arc, 0.18), end], 54);
      tracts.push(trunk);
      const phase = rnd();
      if (layer && lines.length < 13500) trace(lines, trunk, g, mix(col, WHITE, 0.12), 0.24, phase);
    }
    // A few long fibres descend outside the cord and converge on the upper
    // branches. Each end is on a real branch, never a loose point in space.
    if (rank < 20) for (let j = 0; j < 3; j++) {
      const p = rows[2 + (rank + j * 2) % 6][(rank + j) % 2];
      const start = surface(patch(rnd()), 0.12, V());
      const x = p.side * (0.9 + 4.4 * rnd()), z = 4 * bell(rnd);
      const long = filament([start, start.clone().lerp(cord(14), 0.54), cord(9).add(V(x * 0.63, 0, z * 0.56)),
        cord(3.6).add(V(p.side * 5 + x * 1.15, 0, z)), at(p.arc, 0.65), at(p.arc, 0.94)], 60);
      tracts.push(long);
      if (layer) trace(lines, long, g, col, 0.32, j / 3);
    }
    const top = Math.max(1, Math.round(count * 0.45));
    group.forEach((n, i) => {
      const t = (i + n.seed) / top, head = i < top;
      const path = paths[(i + g) % paths.length];
      const u = (i - top + n.seed) / Math.max(1, count - top);
      const point = head ? surface(patch(t), 0.08 + 0.19 * n.seed, V()) : at(path.arc, 0.09 + 0.9 * u);
      seat.set(n, point);
      const colour = ink(n), pale = mix(colour, WHITE, 0.48), tmp = V();
      samples.set(n, (j, per, rand, o) => {
        // Stratify across the whole library so small topics and filters cannot
        // leave half a hemisphere or a section of the cord missing.
        const pick = wrap((j + 0.5) * 0.61803398875 + n.seed);
        let fuzz, tone, c = colour;
        if (pick < 0.43) {
          const q = rand() < 0.73 && head ? patch(t + bell(rand) * 0.22) : choose(field, rand());
          surface(q, rand() ** 3 * 0.49, tmp);
          fuzz = 0.14; tone = (0.57 + 0.81 * rand()) * q.tone;
          if (rand() < 0.21) c = pale;
        } else if (pick < 0.61) {
          const a = rand() * TAU, f = rand(), y = 12.6 - 48 * f;
          const joint = Math.max(0, Math.cos((6 - y) / 38 * (levels - 1) * TAU)) ** 6;
          const r = (1.02 - f * 0.63) * (1 + 0.42 * joint) * Math.sqrt(0.24 + rand() * 0.76);
          tmp.copy(cord(y)); tmp.x += Math.cos(a) * r; tmp.z += Math.sin(a) * r;
          tone = 0.37 + rand() * 0.51; fuzz = 0.08;
          if (rand() < 0.28) c = pale;
        } else if (pick < 0.69) {
          at(choose(tracts, rand()), rand(), tmp);
          fuzz = 0.12; tone = 0.31 + rand() * 0.53;
        } else if (pick < 0.705) {
          at(choose(stems, rand()), rand(), tmp);
          fuzz = 0.11; tone = 0.27 + rand() * 0.36;
        } else {
          const p = rand() < 0.68 ? choose(paths, rand()) : choose(rows, rand())[rand() < 0.5 ? 0 : 1];
          const fork = rand() < 0.55, w = rand();
          at(fork ? choose(p.forks, rand()) : p.arc, w, tmp);
          fuzz = fork ? 0.082 : 0.12 + 0.25 * (1 - w) ** 2;
          tone = (fork ? 0.67 : 0.79) * (0.68 + rand() * 0.88) * (1 - w * 0.38);
          if (rand() < 0.13) c = pale;
        }
        speck(o, tmp.x + fuzz * bell(rand), tmp.y + fuzz * bell(rand), tmp.z + fuzz * bell(rand), c, tone);
      });
    });
  });
  const flow = (x, y, z) => [-y, x + 4.3 * Math.sin(y * 0.094), z];
  if (drift) {
    const rotate = p => p.set(...flow(p.x, p.y, p.z));
    for (const v of seat.values()) rotate(v);
    hub.forEach(rotate); label.forEach(rotate);
    for (const l of lines) { l.a = flow(...l.a); l.b = flow(...l.b); }
  }
  return {
    seat, hub, label, lines, body: !drift && !ctx.preview && list.length && opts.glass !== false ? (glass ||= neuralShell(B)) : null,
    fit: drift ? { w: 91, h: 60 } : { w: 58, h: 85 },
    cam: { theta: drift ? 1.55 : 1.84, phi: 1.54, target: drift ? [2, 0, 0] : [0, -2.2, -1] },
    turn: 0.14, size: 0.82, glow: 0.79, grainTone: 0.79, grainSize: 1.04, deep: 24, close: 34,
    heart: drift ? null : B.heart, facing: p => !drift && p.y > 14 ? p.clone().sub(B.heart).normalize() : null,
    links: { rest: 0.75, idle: 'strong', each: 1, far: 0.26,
      only: (a, b) => drift ? a.pos.distanceTo(b.pos) < 9 : a.pos.y > 12 && b.pos.y > 12 && a.pos.distanceTo(b.pos) < 7 },
    bend: (a, b, mid) => drift ? mid.multiplyScalar(0.77) : Math.min(a.pos.y, b.pos.y) < 11 ? cord(mid.y) : mid.lerp(B.heart, 0.4),
    grain: (n, j, per, r, o) => {
      samples.get(n)?.(j, per, r, o);
      if (drift) [o.x, o.y, o.z] = flow(o.x, o.y, o.z);
    },
    colour: n => mix(ink(n), WHITE, 0.29),
  };
}

// Desktop Fibres and Bursts reuse the existing graph views with just the
// visible entries and their links, so an isolated topic stays isolated.
function filteredGraph(ctx, ink) {
  const allowed = new Set(ctx.list.map(n => n.idx));
  const links = ctx.links.filter(l => allowed.has(l.a) && allowed.has(l.b));
  const of = new Map(ctx.list.map(n => [n.idx, []]));
  for (const l of links) { of.get(l.a).push(l); of.get(l.b).push(l); }
  return { ...ctx, links, of, kind: ink, rgb: g => ctx.groups[g]?.length ? ink(ctx.groups[g][0]) : ctx.rgb(g) };
}

function stem(t) {
  return V(1.2 * Math.sin(6 * t) - t, 34 - 78 * t, 2.4 * Math.sin(5 * t));
}

function branch(origin, angle, reach, level, rnd, cascade) {
  const radial = (a, w, y) => V(Math.cos(a) * w, y, Math.sin(a) * w * 0.76);
  const knee = stem(0.18 + level * 0.15);
  const tip = radial(angle + 0.17, reach * (0.48 + rnd() * 0.6), -17 - 23 * level);
  const elbow = radial(angle, reach, -4 - level * 17);
  const trunk = filament([origin, knee.add(radial(angle - 0.48, 2 + rnd() * 3.8, 0)),
    radial(angle - 0.27, reach * 0.56, 6 - level * 12), elbow, tip]);
  const forks = [];
  for (let k = 0; k < 5; k++) {
    const u = 0.34 + 0.1 * k, p = trunk.at(trunk.len * u);
    const end = p.clone().add(radial(angle + bell(rnd) * 1.7, 3 + rnd() * 8, -6 - rnd() * 12));
    if (cascade) end.lerp(tip, 0.73);
    end.y = Math.max(end.y, -43);
    forks.push(Path.curve(p, trunk.at(trunk.len * (u + 0.07)), end.clone().add(V(bell(rnd) * 3, 6, 2)), end, 18));
  }
  return { trunk, forks, tip };
}

export class NeuralLooks extends BrainLooks {
  constructor(inks) { super(); this.list = NEURAL_LOOKS; this.live = true; this.inks = inks; }

  plan(id, ctx) {
    if (id === 'neural' || id === 'drift') return { ...spinal(ctx, this.inks(ctx), id === 'drift'), id };
    if (id === 'fibres' || id === 'bursts') {
      const ink = this.inks(ctx);
      const p = super.plan(id, filteredGraph(ctx, ink));
      p.colour = n => mix(ink(n), WHITE, 0.18);
      p.label = p.label.map((x, i) => ctx.counts[i] ? x : null);
      return p;
    }
    const { list, groups, counts, opts, domain } = ctx;
    const ink = this.inks(ctx), seat = new Map(), cells = new Map(), lines = [], hub = [];
    const close = id === 'cortex', bloom = id === 'bloom', cascade = id === 'cascade', spine = id === 'spine';
    const scale = close ? 1.83 : 0.71, cy = close ? 2.1 : 34;
    const layer = opts.fibres !== false, { field, B } = model();
    const bins = Array(26).fill(0), age = n => clamp((domain.t1 - n.t) / Math.max(1, domain.t1 - domain.t0), 0, 1);
    const bin = n => Math.round(age(n) * 25);
    if (spine) for (const n of list) bins[bin(n)]++;
    const peak = Math.max(1, ...bins);
    let offset = 0;
    const core = filament(Array.from({ length: 13 }, (_, i) => stem(i / 12)));
    const sample = (v, q) => v.set((q.x - B.heart.x) * scale, (q.y - B.heart.y + 2.7) * scale + cy, (q.z - B.heart.z) * scale);
    const live = counts.filter(Boolean).length;
    let rank = 0;
    groups.forEach((entries, g) => {
      if (!entries.length) return;
      const a = Math.floor(offset / list.length * field.length);
      offset += entries.length;
      const width = Math.max(1, Math.floor(offset / list.length * field.length) - a);
      const patch = u => field[Math.min(field.length - 1, a + Math.floor(u * width))];
      const root = sample(V(), patch(0.5)).multiplyScalar(close ? 0.9 : 1);
      hub[g] = root;
      const rnd = random(9327 + g * 17), col = ink(entries[0]);
      const mass = Math.sqrt(entries.length / list.length);
      const paths = [];
      // Distribute a bounded number of boughs across the visible topics.
      const branches = Math.min(10, Math.ceil(24 * entries.length / list.length + 10 / live));
      if (!close && !spine) for (let j = 0; j < branches; j++) {
        const angle = rank * 2.39996 + j * 1.77 + rnd() * 0.45;
        const path = branch(sample(V(), patch(rnd())), angle, 12 + mass * 10 + rnd() * 6, rnd(), rnd, cascade);
        paths.push(path);
        // Always draw the same random values so hiding guides never moves an entry.
        const visible = layer && lines.length < 12000;
        const glow = bloom ? 0.14 : 0.33 + rnd() * 0.23, phase = rnd();
        if (visible) trace(lines, path.trunk, g, mix(col, WHITE, 0.12), glow, phase);
        for (const fork of path.forks) {
          const strength = 0.14 + rnd() * 0.14, start = rnd();
          if (visible) trace(lines, fork, g, col, strength, start);
        }
      }
      rank++;
      const sorted = entries.slice().sort((p, q) => q.t - p.t || p.id.localeCompare(q.id));
      const each = Math.max(1, Math.round(entries.length * (bloom ? 0.24 : cascade ? 0.35 : 0.45)));
      sorted.forEach((n, i) => {
        const r = random(Math.floor(n.seed * 2147483647)), c = ink(n), tmp = V();
        const place = (p, scatter, tone, rand, o) => {
          speck(o, p.x + scatter * bell(rand), p.y + scatter * bell(rand), p.z + scatter * bell(rand), c, tone);
        };
        if (close || (!spine && i < each)) {
          const u = (i + r()) / (close ? entries.length : each);
          seat.set(n, sample(V(), patch(u)));
          cells.set(n, (j, per, rand, o) => {
            const q = patch((u + (rand() - 0.5) * 0.68 + 1) % 1);
            sample(tmp, q);
            const k = 1 - 0.48 * rand() ** 4;
            tmp.x *= k; tmp.y = cy + (tmp.y - cy) * k; tmp.z *= k;
            place(tmp, close ? 0.36 : 0.24, (0.52 + 0.58 * rand()) * q.tone, rand, o);
          });
          return;
        }
        if (spine) {
          const t = bin(n) / 25, length = (3 + Math.sqrt(bins[bin(n)] / peak) * 24);
          const p = stem(t), ang = (n.seed < 0.5 ? 0 : Math.PI) + (t - 0.5) * 1.4;
          const end = p.clone().add(V(Math.cos(ang) * length, -4, Math.sin(ang) * length));
          const arm = Path.curve(p, p.clone().add(V(0, -4, 0)), end.clone().add(V(0, 3, 0)), end, 16);
          const u = r();
          seat.set(n, arm.at(u * arm.len));
          cells.set(n, (j, per, rand, o) => place(arm.at(clamp(u + bell(rand) * 0.18, 0, 1) * arm.len, tmp), 0.58, 0.6 + rand() * 0.55, rand, o));
          hub[g] = stem(t);
          return;
        }
        const b = paths[i % paths.length], f = (i - each + r()) / (entries.length - each);
        const central = !cascade && r() < 0.21;
        const fork = !central && r() < 0.39;
        const route = central ? core : fork ? b.forks[Math.floor(r() * b.forks.length)] : b.trunk;
        const u = central ? f : fork ? r() : cascade ? 0.22 + 0.78 * Math.sqrt(f) : 0.18 + f * 0.82;
        const at = route.at(route.len * u);
        seat.set(n, at);
        cells.set(n, (j, per, rand, o) => {
          let scatter = central ? 0.36 : 0.21 + 0.41 * rand();
          route.at(route.len * clamp(u + bell(rand) * (fork ? 0.6 : 0.18), 0, 1), tmp);
          if (bloom) {
            tmp.lerp(stem(0.52 + rand() * 0.34), rand() * 0.68);
            scatter += 2.6;
          } else if (cascade && rand() < 0.55) {
            tmp.copy(b.tip); scatter = 1 + mass * 3.2;
          } else if (rand() < 0.15) scatter += rand() * 2.6;
          place(tmp, scatter, 0.42 + 0.69 * rand(), rand, o);
        });
      });
    });
    if (list.length && !close && layer && (spine || list.length > 1)) {
      trace(lines, core, -9, mix(ink(list[0]), WHITE, 0.5), 0.48, 0);
      for (let i = 1; i <= 24; i++) for (const side of [-1, 1]) {
        const t = i / 25, p = stem(t), reach = spine ? 3 + Math.sqrt(bins[i] / peak) * 24 : 1 + 10 * Math.sin(t * Math.PI) ** 2;
        const angle = (side > 0 ? 0 : Math.PI) + (t - 0.5) * 1.4;
        const tip = p.clone().add(spine ? V(reach * Math.cos(angle), -4, reach * Math.sin(angle)) : V(reach * side, -4, Math.sin(t * 8) * 3));
        const twig = Path.curve(p, p.clone().add(V(0, -3, 0)), tip.clone().add(V(spine ? 0 : -side, 3, 0)), tip, 12);
        trace(lines, twig, -9, WHITE, spine ? 0.2 : 0.115, t);
      }
    }
    return {
      id, seat, hub, lines, label: null, fit: { w: close ? 75 : 66, h: close ? 66 : 93 },
      cam: { theta: 1.39, phi: 1.53, target: [0, 0, 0] }, turn: 0.26, deep: close ? 45 : 33,
      size: (close ? 0.65 : 0.54) * clamp((600 / Math.max(1, list.length)) ** 0.18, 0.74, 1.8),
      close: close ? 46 : 30, glow: 0.75, grainTone: 0.86, grainSize: 1.1,
      links: { idle: 'strong', each: close ? 3 : 1, rest: 0.66, far: 0.24 },
      bend: (na, nb, mid, len) => close ? mid.multiplyScalar(0.58) : mid.lerp(stem(clamp((34 - mid.y) / 78, 0, 1)), Math.min(0.98, len / 25)),
      grain: (n, j, per, r, o) => cells.get(n)?.(j, per, r, o),
      colour: n => mix(ink(n), WHITE, 0.27),
    };
  }
}
