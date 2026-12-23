// A topic starts in a patch of the cortex, then fans out along its own bundle.
// All particles belong to entries. The thin guide paths are distinct from actual
// links, so turning off the guides leaves the relationship graph intact.
import { CatmullRomCurve3 } from '../node_modules/three/build/three.module.js';
import { PARTS } from './brain-mesh.js';
import { Path, WHITE, mix, random, unpack } from './brainlooks.js';
import { V, bell, clamp, speck } from './dims.js';

// Keep the stored look ids so existing shortcuts and saved setups still work.
export const NEURAL_LOOKS = [
  { id: 'whole', name: 'Current', text: 'Recent entries gather in the brain. Older entries flow down a bundle for each topic.' },
  { id: 'nerves', name: 'Cascade', text: 'Follow each topic from its patch in the brain to a cluster at the end of its strands.' },
  { id: 'skeleton', name: 'Bloom', text: 'Each topic spreads into a cloud. Its size reflects how many entries it holds.' },
  { id: 'spine', name: 'Spine', text: 'Time runs down the central strand. The wider a branch, the more you saved in that period.' },
  { id: 'drift', name: 'Drift', text: 'The newest entries form the brain. Follow each topic as it trails out into older memories.' },
  { id: 'brain', name: 'Cortex', text: 'Each topic occupies a patch of the brain. The largest patches hold the most entries.' },
];

// Sample the existing Nexus brain scan once. Order by a gently warped polar angle
// to give each topic a contiguous territory without an expensive nearest-site pass.
let surface;
function cortex() {
  if (surface) return surface;
  surface = [];
  for (const part of PARTS) {
    const view = unpack(part.v);
    for (let i = 0; i < view.byteLength; i += 14) {
      const x = view.getInt16(i, true) / 1500, y = view.getInt16(i + 2, true) / 1500;
      const z = view.getInt16(i + 4, true) / 1500;
      if (Math.abs(x) < 0.36 && y > -4) continue;
      surface.push({ x, y, z, a: Math.atan2(y - 1.6 + Math.sin(z * 0.46), x + Math.sin(y * 0.5)) + z * 0.019,
        tone: 0.46 + view.getUint8(i + 6) / 500 });
    }
  }
  surface.sort((p, q) => p.a - q.a);
  return surface;
}

const TAU = 2 * Math.PI;
function stem(t) {
  return V(1.2 * Math.sin(6 * t) - t, 34 - 78 * t, 2.4 * Math.sin(5 * t));
}
function filament(points, n = 54) {
  return new Path(new CatmullRomCurve3(points).getPoints(n));
}
function trace(lines, path, group, col, brightness, phase, start = -1) {
  const pts = path.p;
  for (let j = 1; j < pts.length; j++) {
    const t = j / (pts.length - 1);
    lines.push({ a: pts[j - 1].toArray(), b: pts[j].toArray(), group, col,
      alpha: brightness * (1 - 0.65 * t ** 4), t: start, phase: phase + (j - 1) / (pts.length - 1), endPhase: phase + t });
  }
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

export class NeuralLooks {
  constructor(inks) { this.list = NEURAL_LOOKS; this.live = true; this.inks = inks; }

  plan(id, ctx) {
    const { list, groups, counts, opts, domain } = ctx;
    const ink = this.inks(ctx), seat = new Map(), cells = new Map(), lines = [], hub = [];
    const close = id === 'brain', bloom = id === 'skeleton', cascade = id === 'nerves', spine = id === 'spine';
    const drift = id === 'drift';
    const scale = close ? 2.12 : 0.71, cy = close ? -1.2 : 34;
    const layer = opts.fibres !== false, field = cortex();
    const bins = Array(26).fill(0), age = n => clamp((domain.t1 - n.t) / Math.max(1, domain.t1 - domain.t0), 0, 1);
    const bin = n => Math.round(age(n) * 25);
    if (spine) for (const n of list) bins[bin(n)]++;
    const peak = Math.max(1, ...bins);
    let offset = 0;
    const core = filament(Array.from({ length: 13 }, (_, i) => stem(i / 12)));
    const sample = (v, q) => v.set(q.x * scale, q.y * scale + cy, q.z * scale);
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
    // Rotate and bend the same coordinate field for the horizontal view.
    if (drift) {
      const flow = (x, y, z) => [-y, x + Math.sin(y / 12) * 4.8, z];
      const move = p => p.set(...flow(p.x, p.y, p.z));
      for (const v of seat.values()) move(v);
      hub.forEach(move);
      for (const l of lines) { l.a = flow(...l.a); l.b = flow(...l.b); }
    }
    return {
      id, seat, hub, lines, label: null, fit: drift ? { w: 98, h: 66 } : { w: close ? 75 : 66, h: close ? 66 : 93 },
      cam: { theta: 1.39, phi: 1.53, target: [0, 0, 0] }, turn: 0.26, deep: close ? 45 : 33,
      size: (close ? 0.65 : 0.54) * clamp((600 / Math.max(1, list.length)) ** 0.18, 0.74, 1.8),
      close: close ? 46 : 30, glow: 0.75, grainTone: 0.86, grainSize: 1.1,
      links: { idle: 'strong', each: close ? 3 : 1, rest: 0.66, far: 0.24 },
      bend: (na, nb, mid, len) => drift ? mid.setY(mid.y * 0.28) : close ? mid.multiplyScalar(0.58) : mid.lerp(stem(clamp((34 - mid.y) / 78, 0, 1)), Math.min(0.98, len / 25)),
      grain: (n, j, per, r, o) => {
        cells.get(n)?.(j, per, r, o);
        if (drift) {
          const x = o.x;
          o.x = -o.y; o.y = x + Math.sin(o.y / 12) * 4.8;
        }
      },
      colour: n => mix(ink(n), WHITE, 0.27),
    };
  }
}
