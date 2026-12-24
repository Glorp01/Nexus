// The desktop uses a single Brain family. Neural is the upright spine; Drift is a
// cable of strands riding a wave, with light racing along it.
import { CatmullRomCurve3 } from '../node_modules/three/build/three.module.js';
import { BRAIN_LOOKS, BrainLooks, Path, WHITE, makeBrain, mix, neuralShell, random } from './brainlooks.js';
import { PALETTES, V, bell, clamp, speck } from './dims.js';

export const NEURAL_LOOKS = [
  { id: 'neural', name: 'Neural', paths: true, text: 'Recent entries gather in the brain. Follow the strands down the spine, or choose Topic to trace a subject.' },
  { id: 'cortex', name: 'Cortex', text: 'See the two hemispheres up close. Each topic occupies a region of the brain.' },
  { id: 'drift', name: 'Drift', paths: true, text: 'Your entries ride a fast-moving cable, oldest on the left and newest on the right. Each topic has its own strands.' },
  { id: 'cascade', name: 'Cascade', paths: true, text: 'Follow a topic from its patch in the brain to a cluster at the end of its strands.' },
  { id: 'bloom', name: 'Bloom', paths: true, text: 'Each topic spreads into a cloud. Its size reflects how many entries it holds.' },
  { id: 'spine', name: 'Spine', paths: true, text: 'Time runs down the central strand. The wider a branch, the more you saved in that period.' },
  ...BRAIN_LOOKS.filter(l => l.id === 'fibres' || l.id === 'bursts'),
];

const TAU = Math.PI * 2;
const wrap = v => v - Math.floor(v);
const choose = (a, t) => a[Math.floor(wrap(t) * a.length)];
const NECK = 20.8, END = -38, SCALE = 0.62;
const PROFILE = 0.855, LIFT = 39 * (1 - PROFILE);
// The natural curvature is entirely in depth. From the front x is always zero.
const cord = y => V(0, y, -4.3 - 4.6 * Math.exp(-(((y + 4) / 14) ** 2))
  - 3.4 * Math.exp(-(((y + 40) / 8) ** 2)) + 2.1 * clamp((y - 14) / 9, 0, 1));
let scan, glass;
function model() {
  if (scan) return scan;
  const B = makeBrain(cord(NECK), SCALE, 0);
  // The mesh includes both hemispheres, the cerebellum and the stem. Take
  // samples from the joined surface so the stem and the first fibre meet.
  const { p, h, cortex: boundary } = B.shell, field = [];
  for (let i = 0; i < p.length; i += 3) {
    const x = p[i], y = p[i + 1], z = p[i + 2];
    const t = Math.atan2(y - B.heart.y + 0.55 * Math.sin(z), x - B.heart.x + 0.47 * Math.sin(y));
    field.push({ x, y, z, a: t + z * 0.025, tone: 0.45 + 0.53 * h[i / 3], inner: i / 3 >= boundary });
  }
  field.sort((a, b) => a.a - b.a);
  const cortex = field.filter(q => !q.inner || q.y > 26);
  const anchors = Array.from({ length: 64 }, () => []);
  for (const q of cortex) {
    if (q.y > 33.8 || q.y < 26 || Math.hypot(q.x, (q.z - B.heart.z) * 0.8) < 4.6) continue;
    const angle = Math.atan2((q.z - B.heart.z) * 0.8, q.x);
    choose(anchors, angle / TAU).push(q);
  }
  scan = { B, field, cortex, anchors };
  return scan;
}

function filament(points, n = 54) {
  return new Path(new CatmullRomCurve3(points).getPoints(n));
}
function trace(lines, path, group, col, brightness, phase, span = 1) {
  const pts = path.p;
  for (let j = 1; j < pts.length; j++) {
    const t = j / (pts.length - 1);
    lines.push({ a: pts[j - 1].toArray(), b: pts[j].toArray(), group, col,
      alpha: brightness * (1 - 0.65 * t ** 4), t: -1, phase: phase + span * (j - 1) / (pts.length - 1), endPhase: phase + span * t });
  }
}

// The line shader's wave peaks at phase = 0.5. Sample the exact same
// polyline and phase for a tiny travelling point, fading it at each end.
function signal(decor, path, phase, group, col, size, speed = 0.145, span = 1) {
  const points = path.p;
  const move = (time, pos) => {
    const f = Math.min(1, wrap(time * speed + 0.5 - phase) / span);
    const u = f * (points.length - 1), i = Math.min(points.length - 2, Math.floor(u));
    pos.lerpVectors(points[i], points[i + 1], u - i);
    return Math.min(1, 18 * f, 18 * (1 - f));
  };
  const pos = V();
  move(0, pos);
  decor.push({ pos, col: mix(col, WHITE, 0.31), size, group, move });
}

// Keep the glass and the particle cloud in the same compact silhouette.
function shell(B) {
  if (!glass) {
    glass = neuralShell(B);
    glass.scale.y = PROFILE;
    glass.position.y = LIFT;
  }
  return glass;
}

// The crown is warm, the temporal regions cool. Each fibre carries one
// hue all the way to its endpoint, even as it crosses another pathway.
const SPECTRUM = [[0.02, 0.82, 0.78], [0.01, 1, 0.63], [0.63, 1, 0.15],
  [1, 0.87, 0.05], [1, 0.41, 0.04], [1, 0.055, 0.11], [1, 0.08, 0.28]];
function ramp(stops, t) {
  const u = clamp(t, 0, 1) * (stops.length - 1), i = Math.min(stops.length - 2, Math.floor(u));
  return mix(stops[i], stops[i + 1], u - i);
}

// A pair of nerve roots leaves each level of the cord. The shoulder
// plexus fans down the arms, thoracic nerves curve round to the front,
// and the lower roots branch downwards from the tapered end of the cord.
const SHOULDERS = 5, THORACIC = 12, LEVELS = SHOULDERS + THORACIC + 7;
function spinalBranch(i, side) {
  const rnd = random(724 + i * 892 + side * 11);
  const shoulder = i < SHOULDERS, lumbar = i >= SHOULDERS + THORACIC;
  const u = shoulder ? i / (SHOULDERS - 1) : lumbar ? (i - SHOULDERS - THORACIC) / (LEVELS - SHOULDERS - THORACIC - 1) : (i - SHOULDERS) / (THORACIC - 1);
  const y = shoulder ? 15 - 7 * u : lumbar ? -20 - 17 * u : 6.7 - 24.4 * u;
  const root = cord(y), at = (x, h, z) => V(side * x, h, z);
  const noise = () => bell(rnd) * 0.68;
  let arc;
  if (shoulder) {
    const reach = 17.9 + 6.3 * u + noise(), height = 7.9 - 3.9 * u;
    arc = filament([root, at(3, y - 1.7, root.z + 1.7),
      at(8.7 + noise(), height + 1.9, -3 + 3 * u), at(14 + noise(), height, 0.6 - 5 * u),
      at(17 + u * 1.7, 1 + noise(), 2 - 6 * u),
      at(reach - 0.6, -8.5 + noise(), 1.6 - 6 * u),
      at(reach + noise(), -15.5 - 7.9 * u, 3.6 - 5 * u)], 75);
  } else if (lumbar) {
    const width = 11.6 - 9.1 * u ** 1.2, descent = Math.min(41 + y, 11.8 - 6.3 * u + noise());
    arc = filament([root, at(1.25, y - 1.25, root.z + 0.8),
      at(width * 0.54, y - descent * 0.28, -3.3 + noise()),
      at(width * 0.91, y - descent * 0.51, -2.8 + noise()),
      at(width + noise(), y - descent, 0.8 + noise())], 44);
  } else {
    const radius = 10.4 + 4.75 * Math.sin(1.07 * Math.PI * u) + noise() * 0.89;
    const drop = 8.5 + 4.6 * Math.sin(u * 3.1) + noise() * 1.54;
    arc = filament([root, at(2.3, y - 1.16 + noise() * 0.31, root.z + 0.2),
      at(0.63 * radius, y - 2.4 + noise(), root.z + 2.7),
      at(0.96 * radius, y - 5.4 + noise(), -0.9 + noise()),
      at(radius, y - drop * 0.81, 4.8 + noise()),
      at(radius * (0.49 + 0.18 * u + 0.18 * noise()), y - drop, 9.8 - 2.1 * u + noise())], 54);
  }
  const forks = [];
  if (shoulder && i < 3) {
    // A fine ascending spray over each shoulder.
    const start = arc.at(arc.len * 0.31);
    forks.push(Path.curve(start, at(15, 5, -1), at(20, 2 + i, -2), at(22.7 + noise(), 8 - 2 * i, -3), 27));
    forks.push(Path.curve(start, at(13, 5, -1), at(17, 0, -6), at(13, -6 - 3 * i, -6), 28));
  }
  for (let j = 0; j < (shoulder ? 7 : 4); j++) {
    const t = 0.17 + (j + rnd() * 0.67) * (shoulder ? 0.109 : 0.19);
    const a = arc.at(arc.len * t), dir = arc.way(arc.len * t);
    const len = Math.min(41.2 + a.y, (0.16 + rnd() * 0.24) * arc.len * (1.28 - t));
    const sign = j % 2 ? 1 : -1;
    const end = a.clone().add(V(side * len * (shoulder ? 0.23 : 0.41) * sign, -len, bell(rnd) * len * 0.64));
    end.x = side * Math.min(25, Math.abs(end.x));
    const fork = Path.curve(a, a.clone().addScaledVector(dir, len * 0.43),
      end.clone().add(V(side * len * 0.14, len * 0.55, 0)), end, 18);
    forks.push(fork);
    const b = fork.at(0.47 * fork.len);
    forks.push(Path.curve(b, fork.at(0.59 * fork.len), end.clone().add(V(-side * 0.55, 1, 0)),
      end.clone().add(V(-side * sign * len * 0.35, 0.5 - rnd(), noise())), 10));
  }
  return { arc, forks, side, y, i, shoulder, lumbar, f: i / (LEVELS - 1) };
}

// Give every visible topic at least one tier, and apportion the remaining
// space by size. Even a single topic draws the full silhouette.
function tiers(groups) {
  const active = groups.map((g, i) => g.length ? i : -1).filter(i => i >= 0);
  const levels = LEVELS, pairs = active.map(() => 1);
  for (let i = active.length; i < levels && active.length; i++) {
    let k = 0;
    const score = j => groups[active[j]].length / pairs[j] ** 1.48;
    for (let j = 1; j < active.length; j++) if (score(j) > score(k)) k = j;
    pairs[k]++;
  }
  let cursor = 0;
  const rows = Array.from({ length: levels }, (_, i) => [-1, 1].map(side => spinalBranch(i, side)));
  const owned = groups.map(() => []);
  active.forEach((g, i) => {
    for (let j = 0; j < pairs[i]; j++) owned[g].push(...rows[cursor++ % levels]);
  });
  return { active, levels, rows, owned };
}

// Drift: every topic owns some strands of one long cable, and its entries sit on
// them in order of date. The map moves the whole cable on a wave (see `sway`).
const RUSH = 0.5; // how much of its length a light covers in a second
function cable(ctx, ink) {
  const { list, groups, opts, tall } = ctx, R = tall ? 32 : 61, tallness = tall ? 2.1 : 1;
  const layer = opts.fibres !== false, gradient = opts.flow !== false, stops = PALETTES[opts.palette] || SPECTRUM;
  const seat = new Map(), samples = new Map(), colours = new Map(), hub = [], label = [], lines = [], decor = [];
  const active = groups.map((g, i) => g.length ? i : -1).filter(i => i >= 0);
  const share = active.map(g => Math.max(1, Math.round(42 * groups[g].length / list.length)));
  const K = share.reduce((a, b) => a + b, 0), rnd = random(4127);
  const strands = Array.from({ length: K }, (_, k) => {
    // topics lie side by side from top to bottom; the bundle is tightest in the middle
    const v = K > 1 ? 1 - 2 * k / (K - 1) : 0, a = rnd() * TAU, b = rnd() * TAU, bow = 0.8 + rnd() * 1.5;
    const path = filament(Array.from({ length: 13 }, (_, i) => {
      const s = i / 6 - 1;
      return V(s * R, tallness * (v * (5.8 + 5.4 * s * s) + bow * Math.sin(2.3 * s + a)), 5.5 * Math.cos(1.9 * s + b));
    }), 120);
    return { path, tint: rnd(), phase: rnd(), span: 0.65 + 0.35 * rnd(), power: 0.1 + 0.2 * rnd() ** 2 };
  });
  // long arcs cross the cable, so its speed has something to be seen against
  const arcs = Array.from({ length: tall ? 8 : 15 }, (_, i, n = tall ? 8 : 15) => {
    const x = ((i + 0.5) / n * 2 - 1) * R + bell(rnd) * 2, lean = 5 + rnd() * 5, h = 22 * tallness;
    return Path.curve(V(x - lean, h, -14), V(x + 2, h * 0.4, 5), V(x - 2, -h * 0.3, 7), V(x + lean, -h, -12), 40);
  });
  if (layer && list.length) for (const p of arcs) trace(lines, p, -9, mix(gradient ? ramp(stops, rnd()) : WHITE, WHITE, 0.4), 0.13, rnd(), 0.5);
  const order = new Map(list.slice().sort((a, b) => a.t - b.t || a.id.localeCompare(b.id)).map((n, i) => [n, (i + 0.5) / list.length]));
  let first = 0;
  active.forEach((g, rank) => {
    const own = strands.slice(first, first += share[rank]), col = ink(groups[g][0]);
    for (const s of own) {
      s.col = gradient ? ramp(stops, s.tint) : col;
      if (!layer) continue;
      trace(lines, s.path, g, s.col, s.power, s.phase, s.span);
      // three sparks to a strand, one of them leading its streak of light
      for (let j = 0; j < 3; j++) signal(decor, s.path, s.phase + j * 0.29, g, s.col, j ? 0.9 : 2, RUSH, s.span);
    }
    const mid = own[own.length >> 1].path, along = 0.1 + 0.8 * wrap(0.12 + rank * 0.381966);
    hub[g] = mid.at(mid.len * 0.5);
    label[g] = mid.at(mid.len * along);
    groups[g].forEach((n, i) => {
      const s = own[i % own.length], t = 0.08 + 0.84 * order.get(n), base = ink(n), c = gradient ? s.col : base, tmp = V();
      seat.set(n, s.path.at(s.path.len * t));
      colours.set(n, mix(c, WHITE, 0.3));
      samples.set(n, (j, per, rand, o) => {
        const pick = rand();
        let fuzz = 0.07, tone = 0.25 + 0.9 * rand() ** 3, tint = c;
        if (pick < 0.62) { // on its strand, drawn out along it
          s.path.at(s.path.len * clamp(t + bell(rand) * 0.09, 0, 1), tmp);
          if (rand() < 0.3) fuzz = 0.5;
        } else if (pick < 0.9) { // the haze the cable moves through
          const near = strands[Math.floor(rand() * 0.9999 * K)];
          near.path.at(near.path.len * rand(), tmp);
          fuzz = 1.3; tone *= 0.7; tint = mix(near.col || c, WHITE, 0.45);
        } else {
          const p = arcs[Math.floor(rand() * 0.9999 * arcs.length)];
          p.at(p.len * rand(), tmp); tone *= 0.6; tint = mix(c, WHITE, 0.6);
        }
        speck(o, tmp.x + fuzz * bell(rand), tmp.y + fuzz * bell(rand), tmp.z + fuzz * bell(rand), tint, tone);
      });
    });
  });
  return {
    seat, hub, label, lines, decor, body: null,
    fit: { w: 1.76 * R, h: 40 * tallness },
    cam: { theta: Math.PI / 2, phi: Math.PI / 2, target: [0, 0, 0] },
    turn: 0, size: 1.15 * clamp((600 / Math.max(1, list.length)) ** 0.16, 0.74, 1.6), glow: 0.85, grainTone: 0.8, grainSize: 1, deep: 24, close: 34, heart: null,
    sway: [1.5, 0, -1], rush: [RUSH, 0.012, 0.2, 7],
    links: { rest: 0.4, idle: 'strong', each: 1, far: 0.26, only: (a, b) => a.pos.distanceTo(b.pos) < 9 },
    grain: (n, j, per, r, o) => samples.get(n)?.(j, per, r, o),
    colour: n => colours.get(n) || ink(n),
  };
}

function spinal(ctx, ink) {
  const { list, groups, opts } = ctx, { B, cortex, anchors } = model();
  const seat = new Map(), samples = new Map(), colours = new Map(), hub = [], label = [], lines = [];
  const { active, levels, rows, owned } = tiers(groups), layer = opts.fibres !== false;
  const gradient = opts.flow !== false, ocean = opts.palette === 'ocean';
  const stops = PALETTES[opts.palette] || SPECTRUM;
  const shade = (t, fallback) => gradient ? ramp(stops, t) : fallback;
  const height = q => (q.y - 27.5) / 10.85 + 0.055 * Math.sin(q.x * 0.64 + q.z * 0.31) + 0.04 * Math.cos(q.y * 1.16 + q.x);
  const at = (p, t, v = V()) => p.at(clamp(t, 0, 1) * p.len, v);
  const heart = B.heart.clone();
  heart.y = PROFILE * heart.y + LIFT;
  const surface = (q, d, o) => o.set(q.x, q.y * PROFILE + LIFT, q.z).lerp(heart, d);
  const spine = filament(Array.from({ length: 32 }, (_, i) => cord(28 - (28 - END) * i / 31)), 92);
  const stems = [];
  for (let i = 0; i < 13; i++) {
    const x = (i - 6) * 0.36;
    stems.push(Path.curve(cord(END + 3.6), cord(END + 0.5), cord(END - 1).add(V(0.62 * x, 0, 0)),
      cord(END - 2.8 + Math.abs(x) * 0.9).add(V(x, 0, Math.sin(i))), 16));
  }
  if (layer && list.length) {
    trace(lines, spine, -9, mix(shade(0.41, WHITE), WHITE, 0.41), 0.59, 0);
    for (const p of stems) trace(lines, p, -9, mix(shade(0.4, WHITE), WHITE, 0.4), 0.26, 0.12);
  }

  const decor = [];

  // Every branch has a matching long fibre. Select the starting points
  // around the perimeter, independently of how many topics are visible.
  let offset = 0;
  active.forEach((g, rank) => {
    const group = groups[g].slice().sort((a, b) => b.t - a.t || a.id.localeCompare(b.id));
    const count = group.length, paths = owned[g], col = ink(group[0]);
    const lo = offset / list.length, span = count / list.length;
    offset += count;
    const patch = t => choose(cortex, lo + wrap(t) * span);
    const tracts = [], aim = paths[Math.floor(paths.length / 4) * 2 + rank % 2];
    hub[g] = at(aim.arc, 0.66);
    label[g] = at(aim.arc, 0.81).add(V(aim.side * 2, 0, 0));
    for (const path of paths) {
      const i = 2 * path.i + Number(path.side > 0);
      const rnd = random(2381 + i * 527);
      const visible = layer && rank < levels;
      const angle = wrap(0.076 + i * 0.381966);
      const rim = choose(anchors, angle), start = surface(choose(rim.length ? rim : cortex, rnd()), 0.04, V());
      const strand = shade(wrap(i * 0.697 + 0.08) ** 1.1 * 0.74, col);
      const nerve = mix(strand, WHITE, gradient ? 0.61 : 0.13);
      if (visible) {
        trace(lines, path.arc, g, nerve, path.lumbar ? 0.19 : 0.113, 0.65 - path.f * 0.64);
        for (let j = 0; j < path.forks.length; j += 2) trace(lines, path.forks[j], g, nerve, 0.083, 0.24);
      }
      // Enter through the neck, follow the cord's curvature to a spinal
      // level, then take the same route as the root's particle samples.
      const outer = path.i < 14 && path.i % 3 === 0;
      const x = Math.cos(angle * TAU), z = Math.sin(angle * TAU);
      const neck = cord(22).add(V(start.x * (outer ? 1.03 : 0.56 + 0.27 * rnd()) + 1.25 * bell(rnd), 0, start.z * 0.68 + z));
      const knots = [start, neck];
      if (outer) {
        // Long lateral strands connect to the shoulder or the rib itself.
        const a = at(path.arc, 0.44);
        const center = path.shoulder ? cord(15).add(V(path.side * 2.8, -0.7, 1.4)) :
          V(0.67 * start.x + 0.21 * a.x, 14.2, neck.z * 0.76);
        knots.push(center, V(0.42 * center.x + 0.58 * a.x, (center.y + a.y) / 2, (neck.z + a.z) / 2), a);
      } else {
        const width = 0.51 + 1.07 * rnd();
        knots.push(cord(17.8).add(V(start.x * 0.27 + 0.83 * x + bell(rnd), 0, 1.7 * z)));
        for (let h = 14.1; h > path.y + 2; h -= 4.6) {
          const w = width * (0.87 + 0.015 * h), twist = angle * TAU + 0.09 * h;
          knots.push(cord(h).add(V(w * Math.cos(twist), 0, w * Math.sin(twist))));
        }
        knots.push(cord(path.y));
      }
      const exit = outer ? 0.44 : 0;
      for (let k = 1; k <= 6; k++) knots.push(at(path.arc, exit + (1 - exit) * k / 6));
      const trunk = filament(knots, 110);
      tracts.push({ trunk, strand });
      if (visible) {
        const power = (outer ? 0.22 : 0.115) + 0.19 * rnd() ** 1.5;
        const phase = rnd();
        trace(lines, trunk, g, strand, power, phase);
        if (i % 3 !== 0) signal(decor, trunk, phase, g, strand, 1.65 + power);
        // Short association fibres thread through the folds of the crown.
        for (let j = 0; j < 3; j++) {
          const a = surface(patch(rnd()), 0.06, V()), b = surface(choose(cortex, rnd()), 0.08, V());
          const mid = a.clone().lerp(b, 0.5).lerp(heart, 0.34).add(V(bell(rnd), 2.5 * bell(rnd), bell(rnd)));
          const arch = Path.curve(a, mid.clone().lerp(a, 0.44).add(V(0, 2, 0)), mid, b, 22);
          const warm = j % 2 === 0 ? 0.5 + 0.16 * rnd() : height(a);
          const tint = shade(warm, col), strength = 0.38 + 0.49 * rnd(), startPhase = rnd();
          trace(lines, arch, g, tint, strength, startPhase);
          if (j === 0) signal(decor, arch, startPhase, g, tint, 2.1);
        }
      }
    }
    const top = Math.max(1, Math.round(count * 0.46));
    group.forEach((n, i) => {
      const t = (i + n.seed) / top, head = i < top;
      const u = (i - top + n.seed) / Math.max(1, count - top);
      const route = tracts[(i + g) % tracts.length], branch = paths[(i + g) % paths.length];
      const limb = i % 3 ? choose(branch.forks, n.seed) : branch.arc;
      const point = head ? surface(patch(t), 0.04 + 0.22 * n.seed, V())
        : u < 0.49 ? at(route.trunk, 0.17 + u * 1.65) : at(limb, 0.18 + 0.81 * u);
      seat.set(n, point);
      const colour = ink(n), tmp = V();
      const tint = head ? ramp(stops, height(point)) : route.strand;
      const lit = mix(gradient ? tint : colour, WHITE, head ? 0.22 : 0.11);
      colours.set(n, !ocean && gradient && !head && u >= 0.49 ? lit.map(v => v * 0.59) : lit);
      samples.set(n, (j, per, rand, o) => {
        const pick = wrap((j + 0.5) * 0.61803398875 + n.seed);
        let fuzz, tone, c;
        if (pick < 0.38) {
          const q = rand() < 0.73 && head ? patch(top < 10 ? rand() : t + bell(rand) * 0.22) : choose(cortex, rand());
          surface(q, rand() ** 3 * 0.48, tmp);
          fuzz = 0.145;
          // Lower the weight of the two facing medial walls in front view.
          const medial = clamp(Math.abs(q.x) / 1.35, 0, 1);
          tone = (0.74 + 0.89 * rand()) * q.tone * (0.32 + 0.68 * medial);
          fuzz += (1 - medial) * 0.66;
          c = shade(height(tmp) + bell(rand) * 0.29, colour);
          if (rand() < 0.042) c = mix(c, WHITE, 0.65);
        } else if (pick < 0.543) {
          const a = rand() * TAU, f = rand(), y = 27 - 65 * f;
          const taper = 1.26 - f ** 1.55 * 1.05;
          const joint = Math.max(0, Math.cos((6.7 - y) / 2.22 * TAU)) ** 7;
          const r = taper * (0.83 + 0.42 * joint) * Math.sqrt(rand());
          tmp.copy(cord(y)); tmp.x += Math.cos(a) * r; tmp.z += Math.sin(a) * r;
          tone = (0.56 + 0.74 * rand()) * (0.71 + 0.17 * joint + 0.23 * f); fuzz = 0.174;
          c = mix(shade((opts.palette === 'pearl' ? 0.57 : 0.27) + 0.38 * rand(), colour), WHITE, 0.45);
        } else if (pick < 0.635) {
          const { trunk, strand } = choose(tracts, rand());
          const w = rand() ** 0.78;
          at(trunk, w, tmp);
          fuzz = 0.084 + 0.34 * rand() ** 6;
          tone = (0.08 + 0.72 * rand() ** 6) * (w > 0.985 ? 3.9 : 1);
          c = gradient ? strand : colour;
        } else if (pick < 0.649) {
          at(choose(stems, rand()), rand(), tmp);
          fuzz = 0.13 + 0.24 * rand() ** 3; tone = 0.27 + 0.82 * rand() ** 3;
          c = mix(shade(0.21 + 0.45 * rand(), colour), WHITE, 0.53);
        } else {
          const p = rand() < 0.68 ? choose(paths, rand()) : choose(rows, rand())[rand() < 0.5 ? 0 : 1];
          const fork = rand() < 0.52, w = rand();
          at(fork ? choose(p.forks, rand()) : p.arc, w, tmp);
          fuzz = (p.shoulder ? 0.17 : 0.094) + 0.59 * rand() ** 4;
          tone = (fork ? 0.72 : 1.12) * (0.24 + 1.42 * rand() ** 2.5) * (1 - w * 0.21) * (p.shoulder ? 1.4 : 1);
          c = mix(shade(rand(), colour), WHITE, gradient ? 0.78 : 0.19);
        }
        speck(o, tmp.x + fuzz * bell(rand), tmp.y + fuzz * bell(rand), tmp.z + fuzz * bell(rand), c, tone);
      });
    });
  });
  return {
    seat, hub, label, lines, decor, body: !ctx.preview && list.length && opts.glass === true ? shell(B) : null,
    fit: { w: 58, h: 85 },
    cam: { theta: Math.PI / 2, phi: Math.PI / 2, target: [0, 0, 0] },
    turn: 0, size: 0.72, glow: 0.79, grainTone: 0.86, grainSize: 1.04, deep: 24, close: 34,
    heart,
    links: { rest: 0.75, idle: 'strong', each: 1, far: 0.26,
      only: (a, b) => a.pos.y > 25 && b.pos.y > 25 && a.pos.distanceTo(b.pos) < 7 },
    bend: (a, b, mid) => Math.min(a.pos.y, b.pos.y) < 25 ? cord(mid.y) : mid.lerp(heart, 0.4),
    grain: (n, j, per, r, o) => samples.get(n)?.(j, per, r, o),
    colour: n => colours.get(n) || ink(n),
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
    if (id === 'neural' || id === 'drift') return { ...(id === 'drift' ? cable : spinal)(ctx, this.inks(ctx)), id };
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
    const scale = (close ? 1.83 : 0.71) * 0.96 / SCALE, cy = close ? 2.1 : 34;
    const layer = opts.fibres !== false, { field, B } = model();
    const bins = Array(26).fill(0), age = n => clamp((domain.t1 - n.t) / Math.max(1, domain.t1 - domain.t0), 0, 1);
    const bin = n => Math.round(age(n) * 25);
    if (spine) for (const n of list) bins[bin(n)]++;
    const peak = Math.max(1, ...bins);
    let offset = 0;
    const core = filament(Array.from({ length: 13 }, (_, i) => stem(i / 12)));
    const sample = (v, q) => v.set((q.x - B.heart.x) * scale, (q.y - B.heart.y + 2.7 * SCALE / 0.96) * scale + cy, (q.z - B.heart.z) * scale);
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
            place(tmp, close ? 0.36 : 0.24, (0.52 + 0.58 * rand()) * q.tone * (q.inner ? 1 : clamp(Math.abs(q.x), 0.28, 1)), rand, o);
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
      cam: { theta: Math.PI / 2, phi: Math.PI / 2, target: [0, 0, 0] }, turn: 0, deep: close ? 45 : 33,
      size: (close ? 0.65 : 0.54) * clamp((600 / Math.max(1, list.length)) ** 0.18, 0.74, 1.8),
      close: close ? 46 : 30, glow: 0.75, grainTone: 0.86, grainSize: 1.1,
      links: { idle: 'strong', each: close ? 3 : 1, rest: 0.66, far: 0.24 },
      bend: (na, nb, mid, len) => close ? mid.multiplyScalar(0.58) : mid.lerp(stem(clamp((34 - mid.y) / 78, 0, 1)), Math.min(0.98, len / 25)),
      grain: (n, j, per, r, o) => cells.get(n)?.(j, per, r, o),
      colour: n => mix(ink(n), WHITE, 0.27),
    };
  }
}
