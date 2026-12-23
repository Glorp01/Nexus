// The Body view: a person made of fine points. Pale points are anatomy (bones, brain, nerves, the outline
// of the skin); coloured ones are your entries and their grain, so colour always means your data.
//   whole     memories you saved or used last glow in the brain, everything else runs along the nerves
//   nerves    the same, without the bones
//   skeleton  every topic owns some bones
//   spine     time: each vertebra is a slice of it, the newest at the top
//   brain     the head up close, all entries inside the brain
// Only the desktop app uses this file. The figure itself is modelled by scripts/make-body.mjs.
import * as THREE from '../node_modules/three/build/three.module.js';
import { BONES, DISCS, SPINE, RIBS } from './body-mesh.js';
import { PARTS } from './brain-mesh.js';
import { Path, WHITE, along, bell, brainAtlas, ease, filled, mix, newest, random, sharedUniforms, unpack } from './brainlooks.js';

export const BODY_LOOKS = [
  { id: 'whole', name: 'Whole', text: 'Your mind as a body. The memories you saved or used last glow in the brain, notes sit on the spine, and everything else runs along the nerves, newest nearest the spine. Each topic has its own part of the body.' },
  { id: 'nerves', name: 'Nerves', text: 'Only the brain, the spinal cord and the nerves. Entries sit where they do in the whole body.' },
  { id: 'skeleton', name: 'Skeleton', text: 'Every topic owns some of the bones, from the skull down. The more it holds, the more bone it gets.' },
  { id: 'spine', name: 'Spine', text: 'Your backbone is time: each vertebra is one slice of it, the newest at the top. The wider it reaches, the more you saved then.' },
  { id: 'brain', name: 'Brain', text: 'The head up close. Every entry sits in the folds of the brain, one patch on each side for each topic.' },
];

const K = 0.5, MID = 87.5; // centimetres to the map's units, and the height that sits in the middle
const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const put = (x, y, z, o = V()) => o.set(x * K, (y - MID) * K, z * K);
const spineZ = (y) => { const f = Math.min(79.999, Math.max(0, y - 80)), i = Math.floor(f); return SPINE[i] + (SPINE[i + 1] - SPINE[i]) * (f - i); };
const cord = (y) => [0, y, spineZ(y) - 2.1]; // the spinal cord runs just behind the backbone

// ------------------------------------------------------------ the figure, drawn once and kept
const LAYERS = ['skull', 'jaw', 'spine', 'ribs', 'arms', 'hips', 'legs', 'skin', 'brain', 'nerves', 'folds']; // what can be shown on its own
const VERT = /* glsl */`
attribute vec3 aN;
attribute vec3 aLook;    // how open the place is, seed, layer
uniform float uPR, uFade, uReach, uDim, uDeep;
uniform float uShow[11];
uniform vec3 uFrom;
varying float vA;
varying vec3 vC;
void main() {
  int layer = int(aLook.z + .5);
  float k = clamp(uFade * 1.95 - .7 * clamp(distance(position, uFrom) / uReach, 0., 1.) - .25 * aLook.y, 0., 1.);
  k = k * k * (3. - 2. * k);
  vec3 drift = aN * (1. - k) * (1.5 + 7. * aLook.y); // points drift in and settle
  vec4 mv = modelViewMatrix * vec4(position + drift, 1.);
  float facing = 1., light = 1., lit = .5;
  if (dot(aN, aN) > .2) {
    vec3 n = normalize(normalMatrix * aN);
    facing = dot(n, normalize(-mv.xyz)); light = .5 + .5 * dot(n, normalize(vec3(-.4, .8, .45)));
    float rim = pow(1. - abs(facing), 3.);
    lit = smoothstep(-.02, .2, facing) * (.1 + .9 * light * light) + .34 * rim;       // bone and brain: solid toward you, a little clear behind
    if (layer == 7) lit = .55 * pow(1. - abs(facing), 4.5);                           // skin: only its outline
  }
  float back = smoothstep(uDeep * -.6, uDeep, -mv.z - distance(cameraPosition, vec3(modelMatrix * vec4(uFrom, 1.))));
  vC = layer == 7 ? vec3(.5, .66, .95) : layer == 8 || layer == 10 ? vec3(.72, .8, .98) : layer == 9 ? vec3(.7, .84, 1.) : mix(vec3(.62, .73, .95), vec3(1., .985, .95), clamp(light * 1.15 * aLook.x, 0., 1.));
  float px = (layer == 7 ? .1 : .12) * (.75 + .5 * aLook.y) * uPR * 300. / -mv.z, least = 1.2 * uPR;
  gl_PointSize = min(max(px, least), 14. * uPR);
  vA = uShow[layer] * aLook.x * lit * k * uDim * mix(1., .4, back) * clamp(px / least, .35, 1.);
  gl_Position = vA < .004 ? vec4(2., 2., 2., 1.) : projectionMatrix * mv;
}`;
const FRAG = /* glsl */`
varying float vA;
varying vec3 vC;
void main() {
  float d = length(gl_PointCoord - .5) * 2.;
  if (d > 1.) discard;
  gl_FragColor = vec4(pow(vC, vec3(2.2)) * vA * (1. - smoothstep(.35, 1., d)), 1.);
}`;

/** The surface of the brain in centimetres, in its place inside the skull: { p, n, side, high, x, y, z }. */
function brainPoints() {
  const out = [], rnd = random(5);
  PARTS.forEach((part, g) => {
    const v = unpack(part.v), n = v.byteLength / 7, half = g < 2, side = g === 0 ? 1 : -1;
    for (let i = 0; i < n; i++) {
      const x = v.getInt16(i * 7, true) / 1500, y = v.getInt16(i * 7 + 2, true) / 1500, z = v.getInt16(i * 7 + 4, true) / 1500, high = v.getUint8(i * 7 + 6) / 255;
      if (half && Math.abs(x) < 0.5) continue; // the walls between the halves can't be seen
      const nn = half ? V((x - side * 3.2) / 60, (y - 0.6) / 100, (z + 0.8) / 190) : V(x / 80, (y + 8.2) / 16, (z + 9.6) / 26);
      out.push({ p: V(x + bell(rnd) * 0.05, y + bell(rnd) * 0.05, z + bell(rnd) * 0.05), n: nn.normalize(), side, half, high: half ? high : 0.35 + 0.65 * Math.abs(Math.sin(y * 3.1 + Math.abs(x) * 0.3)) });
    }
  });
  for (let i = out.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [out[i], out[j]] = [out[j], out[i]]; }
  return out;
}
const inSkull = (p, o = V()) => put(p.x * 0.49, (p.y - 2.5) * 0.49 + 167.3, (p.z + 0.6) * 0.49 - 1.0, o);

/** Every nerve on the figure's left: [name, places it runs through], from the head down. The right side mirrors it. */
function nervePlan() {
  const root = (i) => { const y = DISCS[Math.min(23, i)][0] - DISCS[Math.min(23, i)][1]; return [cord(y + 1.6), [1.7, y + 0.2, spineZ(y) - 2.0]]; };
  const arm = (i) => [...root(i), [6, 147.5 - (i - 4) * 1.5, -3], [11, 143.2, -1.2], [15.4, 139.6, -1.8]], out = [];
  const add = (name, pts, w = 1) => out.push({ name, pts, w });
  add('face', [cord(158), [2.4, 160.6, -0.6], [4.9, 161, 3.4], [3.6, 165.4, 7.6], [3.1, 169.5, 7.9]], 0.6);
  add('cheek', [cord(158), [2.4, 160.4, -0.6], [4.9, 160.7, 3.4], [3.4, 160.6, 7.8]], 0.6);
  add('chin', [cord(157.5), [2.6, 159.6, -0.4], [5.5, 158.2, 2.4], [3.6, 155.6, 6.6]], 0.6);
  add('neck', [...root(2), [4.4, 153, -1.6], [6.4, 150, 0.6], [9.6, 147, 1.4], [13, 145.8, 0.4]], 0.8);
  add('heart', [cord(158), [2.6, 154, -0.4], [3.0, 146, 1.0], [2.6, 137, 1.6], [3.6, 130, 3.6], [2.0, 122, 2.6], [2.8, 113, 3.4], [1.2, 106, 3.2]], 0.9);
  add('shoulder', [...arm(4), [18.6, 138.4, -5.8], [21.4, 137.6, -4.2], [21.6, 135, -1.4]], 0.8);
  add('upper arm', [...arm(5), [18.9, 131, -0.2], [21.6, 120, 0.2], [24.0, 111, 0.2], [26.4, 100, 1.2], [28.4, 91, 1.7]], 0.9);
  add('radial', [...arm(6), [18.4, 134, -5.0], [21.6, 124, -6.0], [24.4, 114, -2.6], [26.6, 103, -1.2], [29.6, 89, 0.9], [30.9, 82.6, 2.4], [32.6, 77.5, 3.4]]);
  add('median', [...arm(6), [18.4, 131, -1.8], [21.2, 117, -1.4], [23.4, 108, -1.4], [26.2, 95, 0.0], [28.3, 86, 1.0], [29.3, 80, 1.3], [30.6, 71.5, 2.4]]);
  add('middle finger', [...arm(7), [18.2, 130.6, -2.0], [21.0, 116.6, -1.5], [25.9, 95, -0.1], [28.0, 86, 0.8], [28.7, 78, 1.2], [29.3, 68.6, 2.4]], 0.9);
  add('ulnar', [...arm(7), [18.0, 131, -4.0], [20.1, 115, -6.0], [22.2, 106, -4.6], [25.3, 93, -1.8], [26.8, 84, 0.0], [27.4, 76, 0.7], [27.4, 69.4, 1.9]]);
  add('little finger', [...arm(7), [17.9, 130.6, -4.2], [19.9, 115, -6.2], [24.9, 93, -2.2], [26.3, 84, -0.3], [25.7, 78, 0.5], [24.9, 72, 1.5]], 0.8);
  RIBS.forEach((r, i) => add(`rib ${i + 1}`, [...root(7 + i), ...r.slice(1).filter((_, k) => k % 2 === 0 || k === r.length - 2).map(([x, y, z]) => [x * 0.985, y - 1.15, z * 0.985])], 0.85));
  add('waist', [...root(19), [6, 109.5, -4.4], [11, 106.5, -1], [11.2, 101, 5.4], [6.4, 94.5, 7.4]], 0.8);
  add('hip', [...root(20), [5.6, 104, -3], [10.6, 99.6, 2.6], [13.2, 90, 4.0], [14.4, 76, 3.4], [13.4, 62, 3.6]], 0.85);
  add('thigh', [...root(21), [4.8, 101.4, -1.4], [8.4, 95, 3.2], [9.8, 87, 5.2], [11.4, 74, 5.4], [10.4, 61, 5.2], [9.2, 53.4, 5.6]]);
  add('inner leg', [...root(22), [4.6, 100, -1.2], [7.8, 94, 3.4], [7.8, 83, 4.0], [6.8, 66, 2.2], [5.6, 50, 0.6], [5.9, 34, 0.4], [5.9, 12, 0.6], [6.4, 5.6, 6.0], [6.6, 3.6, 12]], 0.9);
  add('groin', [...root(22), [4.4, 97, -3.4], [5.2, 90.4, 1.8], [7.0, 80, 2.0], [6.4, 66, -0.4]], 0.8);
  const leg = [cord(98), [2.8, 93.6, -6.6], [6.8, 89.4, -7.2], [10.4, 82, -5.2], [10.9, 68, -3.8], [9.9, 55, -4.0]];
  add('sciatic', [...leg, [8.9, 46, -4.6], [8.6, 31, -4.6], [7.1, 12, -3.8], [6.8, 4.4, -1.0], [7.4, 2.6, 6], [7.0, 2.2, 15.6]], 1.15);
  add('outer leg', [...leg, [12.2, 47, -3.0], [13.3, 41, -0.8], [11.8, 26, 1.4], [9.8, 10, 2.0], [9.4, 6.2, 7], [9.7, 3.4, 15.4]]);
  add('calf', [...leg, [10.6, 44, -5.6], [10.4, 30, -5.8], [10.6, 13, -4.4], [11.0, 5, -1.4], [11.7, 2.4, 6], [12.6, 1.8, 12.8]], 0.9);
  add('seat', [cord(95), [2.6, 91.6, -7.2], [6.0, 88, -8.6], [9.6, 90, -9.4], [12.4, 95, -7.6]], 0.7);
  return out;
}

/** Paths with their finer and finer branches, in order from the head down. s0: how far along from the spine each starts. */
function growNerves() {
  const rnd = random(19), all = [];
  const grow = (o, way, L, s0, depth, side) => {
    const turn = V(bell(rnd), bell(rnd), bell(rnd)).multiplyScalar(0.55), end = o.clone().addScaledVector(way, L).addScaledVector(turn, L * 0.4);
    const p = Path.curve(o, o.clone().addScaledVector(way, L * 0.35), end.clone().addScaledVector(way, -L * 0.2).addScaledVector(turn, L * 0.12), end, 9);
    Object.assign(p, { s0, depth, side, thick: 0.035 }); all.push(p);
    if (depth < 3) for (let i = 0, n = depth < 2 ? 3 : 2; i < n; i++) { const s = p.len * (0.3 + 0.6 * (i + rnd()) / n), w = p.way(s).add(V(bell(rnd), bell(rnd), bell(rnd)).multiplyScalar(0.62)).normalize(); grow(p.at(s), w, L * (0.42 + 0.2 * rnd()), s0 + s, depth + 1, side); }
  };
  for (const { pts, w } of nervePlan()) for (const side of [1, -1]) {
    const line = new THREE.CatmullRomCurve3(pts.map(([x, y, z]) => put(x * side, y, z)), false, 'centripetal'), p = new Path(line.getPoints(pts.length * 9));
    Object.assign(p, { s0: 0, depth: 0, side, thick: 0.17 * w, w }); all.push(p);
    const free = p.len * 0.2, n = Math.round((p.len - free) / 2.1);
    for (let i = 0; i < n; i++) { const s = free + (p.len - free) * ((i + rnd()) / n), way = p.way(s).add(V(bell(rnd), bell(rnd), bell(rnd) * 0.7).multiplyScalar(0.7)).normalize(); grow(p.at(s), way, 1.2 + 1.7 * rnd(), s, 1, side); }
  }
  return all;
}

class Figure {
  constructor() {
    this.brain = brainPoints();
    this.nerves = growNerves();
    // bones, ordered from the skull down, for sharing out between topics
    const pos = [], nor = [], look = [], rnd = random(3), o = V(), n = V();
    this.bone = [];
    const add = (p, m, tone, layer) => { pos.push(p.x, p.y, p.z); nor.push(m.x, m.y, m.z); look.push(tone, rnd(), layer); };
    LAYERS.slice(0, 8).forEach((name, layer) => {
      const v = unpack(BONES[name]), N = v.byteLength / 10;
      for (let i = 0; i < N; i++) {
        const x = v.getInt16(i * 10, true) / 180, y = v.getInt16(i * 10 + 2, true) / 180, z = v.getInt16(i * 10 + 4, true) / 180, tone = v.getUint8(i * 10 + 9) / 255 * 1.25;
        put(x, y, z, o); n.set(v.getInt8(i * 10 + 6), v.getInt8(i * 10 + 7), v.getInt8(i * 10 + 8)).normalize(); add(o, n, tone, layer);
        if (layer < 7) this.bone.push({ p: o.clone(), n: n.clone(), tone, layer, rank: layer * 1000 - y });
      }
    });
    this.bone.sort((a, b) => a.rank - b.rank);
    this.brain.forEach((q, i) => add(inSkull(q.p, o), q.n, 0.05 + 1.05 * q.high ** 2.4, i < 24000 ? 8 : 10)); // the finer folds only show up close
    n.set(0, 0, 0);
    for (const p of this.nerves) for (let s = 0; s < p.len; s += p.depth ? 0.2 : 0.1) { p.at(s, o); if (!p.depth) o.add(V(bell(rnd), bell(rnd), bell(rnd)).multiplyScalar(p.thick * (1 - 0.6 * s / p.len))); add(o, n, p.depth ? 0.42 : 0.8, 9); }
    for (let i = 0; i < 5200; i++) { const y = 97 + 62 * rnd(), a = rnd() * 6.283, r = (0.55 - 0.2 * ease(118, 100, y)) * Math.sqrt(rnd()), c = cord(y); add(put(c[0] + Math.cos(a) * r, y, c[2] + Math.sin(a) * r, o), n, 0.95, 9); }
    const geo = new THREE.BufferGeometry();
    for (const [k, a] of [['position', pos], ['aN', nor], ['aLook', look]]) geo.setAttribute(k, new THREE.BufferAttribute(new Float32Array(a), 3));
    const u = { ...sharedUniforms(), uShow: { value: new Float32Array(11) }, uDim: { value: 1 }, uDeep: { value: 12 } };
    u.uReach.value = 62; u.uFrom.value.copy(put(0, 125, 0));
    const pts = new THREE.Points(geo, new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader: FRAG, uniforms: u, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, depthTest: false }));
    pts.frustumCulled = false; pts.renderOrder = -7;
    const body = this.body = new THREE.Group();
    body.add(pts); body.visible = false; body.u = u; body.shown = 0; body.lasting = true;
    // isolating a part: the others fade away, the figure itself stays
    body.tick = (plan, k) => {
      const want = plan?.show;
      if (want) LAYERS.forEach((name, i) => { const to = want[name] ?? 0; u.uShow.value[i] += (to - u.uShow.value[i]) * Math.min(1, k * 1.1); });
      u.uDim.value = u.uStep.value * (u.uFocus.value >= 0 ? 0.6 : 1);
      if (want) u.uDeep.value = plan.deep;
    };
    body.free = () => {};
  }
}

// ------------------------------------------------------------ who sits where
/** Cuts a run of places into one stretch per topic, longer for topics that hold more. */
function shares(counts, total) {
  const live = filled(counts), want = counts.map((c, k) => (live[k] ? 3 + Math.sqrt(c) : 0)), sum = want.reduce((a, b) => a + b, 0) || 1;
  let at = 0;
  return want.map((w) => { const from = at; at += (w / sum) * total; return [from, at]; });
}
const speck = (o, p, c, tone) => { o.x = p.x; o.y = p.y; o.z = p.z; o.r = c[0] * tone; o.g = c[1] * tone; o.b = c[2] * tone; };

/** Seats entries over the folds of the brain, a patch on each side for each topic. */
function seatBrain(F, ctx, lists, ink, seat, cell) {
  const spots = F.brain.filter((q) => q.half && q.high > 0.4).slice(0, 9000), A = brainAtlas({ spots, heart: V(0, 1, -0.8) }, lists.map((l) => l.length)), rnd = random(77), own = lists.map(() => []), skin = lists.map(() => []);
  for (const q of spots) { const k = A.topic(q.p.x, q.p.y, q.p.z, rnd, 4); if (k >= 0) own[k].push(q); }
  for (const q of F.brain.slice(0, 26000)) { const k = q.half ? A.topic(q.p.x, q.p.y, q.p.z, rnd, 5) : -9; if (k >= 0) skin[k].push(q); }
  lists.forEach((list, g) => {
    const places = own[g].length ? own[g] : spots;
    list.forEach((n, i) => { const q = places[Math.floor(((i * 0.618034) % 1) * places.length)]; seat.set(n, inSkull(q.p.clone().addScaledVector(q.n, -0.4 - 1.1 * rnd()))); });
    const patch = skin[g].length ? skin[g] : spots;
    for (const n of list) cell.set(n, (j, per, r, o) => { const q = patch[Math.floor(r() * patch.length)]; const at = inSkull(q.p); speck(o, at, mix(ink(n), WHITE, r() < 0.08 ? 0.7 : 0.06), 0.07 + 1.1 * q.high ** 2.6); });
  });
  return A.hub.map((h) => inSkull(h));
}

/** Names beside the figure, joined to their part of it by a thin line. */
function callouts(spots, wide, low, high, gap) {
  const label = [], guides = [], sides = { 1: [], '-1': [] };
  spots.forEach((s, g) => { if (s) sides[g % 2 ? 1 : -1].push({ g, at: s, y: s.y }); });
  for (const m of [1, -1]) {
    const list = sides[m].sort((a, b) => b.y - a.y);
    list.forEach((e, i) => { e.y = Math.min(e.y + 1.5, i ? list[i - 1].y - gap : high); });
    for (let i = list.length - 1, floor = low; i >= 0; i--) { list[i].y = Math.max(list[i].y, floor); floor = list[i].y + gap; }
    for (const e of list) {
      const p = V(m * wide, e.y, 0), from = V(Math.abs(e.at.x) * m, e.at.y, e.at.z), elbow = V(m * (wide - 4.5), e.y - 0.5, 0);
      label[e.g] = p;
      guides.push({ a: from.toArray(), b: elbow.toArray(), alpha: 0.05, alpha2: 0.2, col: [0.72, 0.76, 0.84], group: e.g }, { a: elbow.toArray(), b: [p.x + m * 4.2, e.y - 0.5, 0], alpha: 0.2, col: [0.72, 0.76, 0.84], group: e.g });
    }
  }
  return { label, guides };
}

const TOP = 160; // how many memories count as top of mind
const LAYOUT = {
  whole(F, ctx, ink) {
    const { groups, counts, rgb } = ctx, seat = new Map(), cell = new Map(), rnd = random(9);
    const use = (n) => Math.max(n.t, n.item.lastRecalledAt || 0) + Math.min(20, n.item.recalls || 0) * 864e5 * 2;
    const mind = new Set(ctx.list.filter((n) => n.kind === 'memory').sort((a, b) => use(b) - use(a)).slice(0, Math.min(TOP, Math.ceil(ctx.list.length * 0.4))));
    const hub = seatBrain(F, ctx, groups.map((l) => l.filter((n) => mind.has(n))), ink, seat, cell);
    const notes = ctx.list.filter((n) => n.kind === 'note').sort(newest);
    notes.forEach((n, i) => { const y = 152 - 50 * ((i + 0.5) / notes.length), c = cord(y); seat.set(n, put(0, y, c[2])); cell.set(n, (j, per, r, o) => { const h = y + bell(r) * 1.2, q = cord(h); speck(o, put(bell(r) * 0.35, h, q[2] + bell(r) * 0.35), ink(n), 0.8); }); });
    // the nerves, in order from the head down, one stretch of them for each topic
    let T = 0; const order = F.nerves.filter((p) => p.side === 1), twin = F.nerves.filter((p) => p.side === -1); order.forEach((p, i) => { p.t0 = T; T += p.len; twin[i].t0 = p.t0; });
    const part = shares(counts, T), spot = [];
    groups.forEach((list, g) => {
      const [a, b] = part[g]; if (b <= a) return;
      const mine = F.nerves.filter((p) => p.t0 + p.len / 2 >= a && p.t0 + p.len / 2 < b), paths = mine.length ? mine : [order[0]];
      const rest = list.filter((n) => !seat.has(n)).sort(newest), places = along(paths, rest.length, 0.1), len = paths.reduce((t, p) => t + p.len, 0);
      const cum = []; paths.reduce((t, p) => { cum.push(t + p.len); return t + p.len; }, 0);
      const any = (r) => { const x = r() * len; let lo = 0, hi = cum.length - 1; while (lo < hi) { const m = (lo + hi) >> 1; if (cum[m] < x) lo = m + 1; else hi = m; } return [paths[lo], paths[lo].len - (cum[lo] - x)]; };
      const grain = (n, home) => (j, per, r, o) => { // most of its grain spreads over the topic's nerves, some stays close
        const [p, s] = home && r() < 0.3 ? [home.p, Math.min(home.p.len, Math.max(0, home.s + bell(r) * 1.1))] : any(r), q = p.at(s), w = p.depth ? 0.05 : p.thick * 1.15 * (1 - 0.55 * s / p.len);
        q.x += bell(r) * w; q.y += bell(r) * w; q.z += bell(r) * w;
        speck(o, q, mix(ink(n), WHITE, r() < 0.1 ? 0.7 : 0.05), p.depth ? 0.5 + 0.25 * r() : 0.9);
      };
      rest.forEach((n, i) => { const at = places[i]; seat.set(n, at.p.at(at.s)); cell.set(n, grain(n, at)); });
      for (const n of list) if (mind.has(n)) { const inside = cell.get(n), out = grain(n, null); cell.set(n, (j, per, r, o) => (j % 5 < 2 ? inside(j, per, r, o) : out(j, per, r, o))); }
      const m = mine.filter((p) => p.side === (g % 2 ? 1 : -1)).sort((x, y) => y.len - x.len)[0] || paths[0]; spot[g] = m.at(m.len * 0.62);
    });
    void rnd; void rgb;
    const { label, guides } = callouts(spot, 25, -38, 32, 6.2);
    const top = [...mind];
    return {
      seat, cell, hub: spot.map((s, g) => s || hub[g]), label, guides, ticks: top.length ? [{ text: 'Top of mind', sub: String(top.length), at: [9.5, 41.5, 0], align: 'left', cls: 'lane', ids: top.map((n) => n.id) }] : [],
      show: { skull: 0.55, jaw: 0.6, spine: 0.7, ribs: 0.66, arms: 0.7, hips: 0.66, legs: 0.68, skin: 1, brain: 0.5, nerves: 0.3 },
      fit: { w: 62, h: 107 }, cam: { theta: Math.PI / 2 - 0.34, phi: 1.52, target: [0, -2.2, 0] }, turn: 0.34, size: 0.8, grainSize: 1.1, grainTone: 1, deep: 20, close: 34,
      links: { rest: 0.15, idle: 'strong', each: 1, far: 0.3 },
      bend: (a, b, mid) => put(0, Math.min(150, Math.max(100, mid.y / K + MID + 4)), -4).lerp(mid, 0.25),
    };
  },
  nerves(F, ctx, ink) {
    const p = LAYOUT.whole(F, ctx, ink);
    return { ...p, show: { skin: 0.45, brain: 0.7, nerves: 0.6 }, grainTone: 1.15, links: { ...p.links, each: 2 } };
  },
  skeleton(F, ctx, ink) {
    const { groups, counts } = ctx, seat = new Map(), cell = new Map(), B = F.bone, part = shares(counts, B.length), spot = [];
    groups.forEach((list, g) => {
      const a = Math.floor(part[g][0]), n = Math.max(1, Math.floor(part[g][1]) - a);
      if (part[g][1] <= part[g][0]) return;
      const outer = []; for (let i = 0; i < n; i += Math.max(1, Math.floor(n / 2600))) if (B[a + i].tone > 0.7) outer.push(B[a + i]);
      list.slice().sort(newest).forEach((m, i) => { const q = outer[Math.floor(((i + 0.5) / list.length) * outer.length)] || B[a]; seat.set(m, q.p.clone().addScaledVector(q.n, 0.1)); });
      for (const m of list) cell.set(m, (j, per, r, o) => { const q = B[a + Math.floor(r() * n)]; speck(o, q.p, mix(ink(m), WHITE, 0.08), 0.1 + 0.8 * q.tone); });
      const side = g % 2 ? 1 : -1, mid = outer.filter((q) => q.p.x * side >= 0), c = V(); for (const q of mid) c.add(q.p); c.multiplyScalar(1 / Math.max(1, mid.length));
      spot[g] = mid.reduce((best, q) => (q.p.distanceToSquared(c) < best.p.distanceToSquared(c) ? q : best), mid[0] || B[a]).p.clone();
    });
    const { label, guides } = callouts(spot, 25, -38, 39, 6.2);
    return {
      seat, cell, hub: spot, label, guides, show: { skull: 0.85, jaw: 0.85, spine: 0.7, ribs: 0.75, arms: 0.8, hips: 0.75, legs: 0.75, skin: 0.35 },
      fit: { w: 62, h: 107 }, cam: { theta: Math.PI / 2 - 0.42, phi: 1.5, target: [0, -2.2, 0] }, turn: 0.4, size: 0.72, grainSize: 1.05, grainTone: 0.7, deep: 20, close: 34,
      links: { rest: 0.3, idle: 'share', share: 0, far: 0.3 }, bend: (a, b, mid) => mid.lerp(V(0, mid.y, 0), 0.6),
    };
  },
  spine(F, ctx, ink) {
    const { t0, t1 } = ctx.domain, seat = new Map(), cell = new Map(), N = DISCS.length, slice = Array.from({ length: N }, () => []);
    for (const n of ctx.list) slice[Math.min(N - 1, Math.floor(((t1 - n.t) / Math.max(1, t1 - t0)) * N))].push(n);
    const most = Math.max(1, ...slice.map((s) => s.length)), ticks = [], day = (t) => new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric', ...(t1 - t0 > 3e10 && { year: 'numeric' }) });
    slice.forEach((list, i) => {
      const [y, h] = DISCS[i], rows = Math.max(1, Math.floor((h * 1.7) / 0.42)), step = Math.min(0.46, (15 * rows * 2) / most / 1), from = i < 7 ? 3.4 : i < 19 ? 4.3 : 4.8;
      list.sort((a, b) => a.group - b.group || b.t - a.t).forEach((n, j) => {
        const side = j % 2 ? 1 : -1, c = Math.floor(j / 2), x = from + Math.floor(c / rows) * step, v = y + ((c % rows) - (rows - 1) / 2) * 0.42, z = spineZ(y) - 1.9 - 0.035 * (x - from) ** 2, p = put(side * x, v - 0.02 * (x - from) ** 1.6, z);
        seat.set(n, p);
        cell.set(n, (k, per, r, o) => { const f = r() ** 0.8, q = p.clone().lerp(put(side * 1.6, y, spineZ(y) - 1.9), f); q.x += bell(r) * 0.03; q.y += bell(r) * 0.05; q.z += bell(r) * 0.05; speck(o, q, ink(n), 0.8 * (1 - 0.6 * f)); });
      });
      const at = t1 - ((i + 0.5) / N) * (t1 - t0);
      if (i % 3 === 0 || i === N - 1) ticks.push({ text: day(at), sub: list.length ? String(list.length) : '', at: put(-(from + 2.4) - Math.ceil(list.length / 2 / rows) * step, y, spineZ(y)).toArray(), align: 'right', cls: 'tick', ids: list.map((n) => n.id) });
    });
    return {
      seat, cell, hub: null, label: null, ticks, show: { spine: 1, skull: 0.16, jaw: 0.12, ribs: 0.14, hips: 0.3, brain: 0.1 },
      fit: { w: 30, h: 47 }, cam: { theta: Math.PI / 2 - 0.5, phi: 1.5, target: put(0, 118, -3).toArray() }, turn: 0.35, size: 0.62, grainSize: 0.7, grainTone: 1.1, deep: 7, close: 20,
      links: { rest: 0.2, idle: 'share', share: 0, far: 0.3 }, bend: (a, b, mid) => mid.lerp(V(0, mid.y, -2), 0.7),
    };
  },
  brain(F, ctx, ink) {
    const seat = new Map(), cell = new Map(), hub = seatBrain(F, ctx, ctx.groups.map((l) => l.slice().sort(newest)), ink, seat, cell), mid = inSkull(V(0, 1, -0.8));
    return {
      seat, cell, hub, label: hub.map((h, g) => (ctx.counts[g] ? h.clone().sub(mid).normalize().multiplyScalar(5.6).add(mid) : null)), show: { skull: 0.3, jaw: 0.34, spine: 0.3, brain: 0.62, folds: 0.62, skin: 0.2 },
      fit: { w: 13, h: 14.5 }, cam: { theta: Math.PI / 2 - 0.62, phi: 1.36, target: put(0, 164.4, 0).toArray() }, spin: 0.045, size: 0.17, grainSize: 0.42, grainTone: 1.25, deep: 3, close: 8, heart: mid,
      links: { rest: 0.26, idle: 'share', share: 0.16, far: 0.3 }, facing: (p) => p.clone().sub(mid).normalize(), bend: (a, b, m) => m.lerp(mid, 0.35),
    };
  },
};

export class BodyLooks {
  constructor(inks) { this.list = BODY_LOOKS; this.live = true; this.inks = inks; }
  plan(id, ctx) {
    this.figure ||= new Figure();
    if (!ctx.groups.length) ctx = { ...ctx, groups: [[]], counts: [0] };
    const ink = this.inks(ctx), p = LAYOUT[id](this.figure, ctx, ink), few = THREE.MathUtils.clamp((500 / Math.max(1, ctx.list.length)) ** 0.2, 1, 1.6);
    const { cell, ...rest } = p;
    return { ...rest, ...(!ctx.list.length && { guides: [] }), id, glow: 1, body: this.figure.body, size: p.size * few, grain: (n, j, per, r, o) => cell.get(n)?.(j, per, r, o), colour: (n) => mix(ink(n), WHITE, 0.42) };
  }
}
