// The looks of the Brain view. Each one gives every entry a seat and builds the "body" around the entries:
// thousands of fine particles (and, for Fibres, hair-thin lines) that light travels along.
//   nerves    a see-through brain with a spine, its nerves fanning out: memories in the brain, chats along the nerves
//   strands   a dome of fibres with long trailing strands: memories on the dome, chats down the strands
//   fibres    every topic is a nerve cell, joined to the others by bundles of fibre
//   clusters  every topic is a round, tightly packed cluster inside one ring
//   bursts    well-linked entries burst out of the one that connects them, around a dense core
// Only the desktop app uses this file.
import * as THREE from '../node_modules/three/build/three.module.js';
import { octa, PARTS } from './brain-mesh.js';

export const BRAIN_LOOKS = [
  { id: 'nerves', name: 'Nerves', text: 'A see-through brain. Memories and notes glow inside it, grouped by topic. Chats run along that topic’s nerves, newest nearest the spine.' },
  { id: 'strands', name: 'Strands', text: 'A dome of fibres. Memories and notes sit on the dome, one wedge per topic. Chats hang down the strands below it, newest at the top.' },
  { id: 'fibres', name: 'Fibres', text: 'Every topic is a nerve cell. The thicker the bundle between two, the more their entries have in common.' },
  { id: 'clusters', name: 'Clusters', text: 'Every topic is a packed cluster, newest in the middle. Entries with no links at all sit on the outer ring.' },
  { id: 'bursts', name: 'Bursts', text: 'Entries that belong together burst out of the one that connects them. Everything else gathers in the middle.' },
];

// ------------------------------------------------------------ helpers
const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
export function random(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
export const bell = (r) => (r() + r() + r() - 1.5) / 0.75;
const GOLD = Math.PI * (3 - Math.sqrt(5));
export const ease = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
export const mix = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
export const WHITE = [0.93, 0.94, 0.96];
const bez = (a, b, c, d, t, o) => { const u = 1 - t, p = u * u * u, q = 3 * u * u * t, r = 3 * u * t * t, s = t * t * t; return o.set(a.x * p + b.x * q + c.x * r + d.x * s, a.y * p + b.y * q + c.y * r + d.y * s, a.z * p + b.z * q + c.z * r + d.z * s); };

/** A path as evenly spaced points: at(distance) gives the place that far along it. */
export class Path {
  constructor(pts) { this.p = pts; this.d = [0]; for (let i = 1; i < pts.length; i++) this.d.push(this.d[i - 1] + pts[i].distanceTo(pts[i - 1])); this.len = this.d[this.d.length - 1]; }
  static curve(a, b, c, d, n = 28) { const p = []; for (let i = 0; i <= n; i++) p.push(bez(a, b, c, d, i / n, V())); return new Path(p); }
  at(s, o = V()) { let i = 1; while (i < this.d.length - 1 && this.d[i] < s) i++; const k = (s - this.d[i - 1]) / Math.max(this.d[i] - this.d[i - 1], 1e-6); return o.lerpVectors(this.p[i - 1], this.p[i], Math.min(1, Math.max(0, k))); }
  way(s) { return this.at(Math.min(this.len, s + 0.3)).sub(this.at(Math.max(0, s - 0.3))).normalize(); }
}

// Everything in a swaying look moves with the same gentle current, worked out from where it hangs.
// The entries (drawn elsewhere) and the mouse use the same sums, so nothing drifts apart.
export const SWAY_GLSL = /* glsl */`
uniform vec4 uSway; // how far, the height it starts at, how quickly it grows below that, time
vec3 sway(vec3 p) {
  if (uSway.z < 0.) return p + uSway.x * vec3(0., sin(p.x * .1 - uSway.w * 2.2) + .35 * sin(p.x * .23 - uSway.w * 3.4), .8 * cos(p.x * .08 - uSway.w * 1.7)); // a wave running to the right
  float k = uSway.x * smoothstep(0., uSway.z, uSway.y - p.y);
  return p + k * vec3(sin(uSway.w * .55 + p.y * .13 + p.z * .07), 0., cos(uSway.w * .43 + p.y * .11 + p.x * .07));
}`;
export function swayed(p, w) {
  if (!w.x) return p;
  if (w.z < 0) return new THREE.Vector3(p.x, p.y + w.x * (Math.sin(p.x * 0.1 - w.w * 2.2) + 0.35 * Math.sin(p.x * 0.23 - w.w * 3.4)), p.z + w.x * 0.8 * Math.cos(p.x * 0.08 - w.w * 1.7));
  const k = w.x * ease(0, w.z, w.y - p.y);
  return new THREE.Vector3(p.x + k * Math.sin(w.w * 0.55 + p.y * 0.13 + p.z * 0.07), p.y, p.z + k * Math.cos(w.w * 0.43 + p.y * 0.11 + p.x * 0.07));
}

// ------------------------------------------------------------ particles
const DOT_VERT = /* glsl */`
attribute vec3 aN;      // which way its surface faces (zero for particles in the open; short for a cord, along it)
attribute vec3 aTint;
attribute vec4 aLook;   // brightness, topic (-9 none), seed, size
attribute vec2 aFlow;   // how far along its path it sits, and which path (-1 none): light travels along these
uniform float uPR, uFade, uFocus, uStep, uPulse, uReach, uSoft;
uniform vec3 uFrom;
${SWAY_GLSL}
varying vec3 vC;
varying float vA;
void main() {
  float far = clamp(distance(position, uFrom) / uReach, 0., 1.);
  float k = clamp(uFade * 1.9 - .9 * far, 0., 1.); // it grows outward from the brain
  k = k * k * (3. - 2. * k);
  vec4 mv = modelViewMatrix * vec4(sway(position), 1.);
  float lit = 1.;
  if (dot(aN, aN) > .2) {
    vec3 n = normalize(normalMatrix * aN);
    float facing = dot(n, normalize(-mv.xyz));
    lit = smoothstep(-.05, .12, facing) * mix(.5, 1., smoothstep(0., .8, facing)) * (.42 + .58 * clamp(.5 + .5 * dot(n, normalize(vec3(-.45, .75, .5))), 0., 1.));
  }
  else if (dot(aN, aN) > .01) lit = mix(1., .1, smoothstep(.7, 1., abs(dot(normalize(normalMatrix * aN), normalize(mv.xyz))))); // part of a cord: never a glare when you look along it
  float tw = .84 + .16 * sin(uSway.w * (.5 + aLook.z * 1.6) + aLook.z * 47.);
  float own = uFocus < 0. ? 1. : abs(aLook.y - uFocus) < .5 ? 1.35 : .3;
  float run = 0.;
  if (aFlow.y >= 0.) { float u = fract(uSway.w * .085 * (.8 + .4 * fract(aFlow.y * 7.13)) + aFlow.y - aFlow.x / 46.); run = uPulse * exp(-u * 22.); }
  float px = aLook.w * (1. + run * .7) * uPR * 300. / -mv.z;
  float least = 1.15 * uPR;
  gl_PointSize = min(max(px, least), mix(120. * uPR, 1000., uSoft));
  vA = aLook.x * k * lit * tw * own * uStep * clamp(px / least, .3, 1.) * (1. + run * 2.4);
  vC = mix(aTint, vec3(1.), clamp(run * .6, 0., .6));
  gl_Position = projectionMatrix * mv;
}`;
const DOT_FRAG = /* glsl */`
uniform float uSoft; // 1 for the large, blurred glows
varying vec3 vC;
varying float vA;
void main() {
  float d = length(gl_PointCoord - .5) * 2.;
  if (d > 1.) discard;
  float a = mix(1. - smoothstep(.35, 1., d), exp(-d * d * 4.) * (1. - d * d), uSoft);
  gl_FragColor = vec4(pow(vC, vec3(2.2)) * vA * a, 1.);
}`;
const LINE_VERT = /* glsl */`
attribute vec4 aLook;   // brightness, topic, how far along, path
attribute vec3 aInk;
uniform float uFade, uFocus, uStep, uPulse, uReach, uEven; // uEven: the distance at which a bundle has its full brightness (0: any)
uniform vec3 uFrom;
${SWAY_GLSL}
varying float vA;
varying vec3 vC;
void main() {
  vC = pow(aInk, vec3(2.2));
  float k = clamp(uFade * 1.9 - .9 * clamp(distance(position, uFrom) / uReach, 0., 1.), 0., 1.);
  float own = uFocus < 0. ? 1. : abs(aLook.y - uFocus) < .5 ? 1.3 : .3;
  float u = fract(uSway.w * .12 * (.7 + .6 * fract(aLook.w * 7.13)) + aLook.w - aLook.z / 40.);
  vA = aLook.x * k * k * own * uStep * (1. + uPulse * 2.2 * exp(-u * 18.));
  vec4 mv = modelViewMatrix * vec4(sway(position), 1.);
  if (uEven > 0.) vA *= clamp(pow(uEven / -mv.z, 1.25), .25, 1.5);
  gl_Position = projectionMatrix * mv;
}`;
const LINE_FRAG = /* glsl */`
uniform vec3 uInk;
varying float vA;
varying vec3 vC;
void main() { gl_FragColor = vec4(uInk * vC * vA, 1.); }`;

export const sharedUniforms = () => ({ uPR: { value: 1 }, uFade: { value: 0 }, uFocus: { value: -1 }, uStep: { value: 1 }, uPulse: { value: 1 }, uReach: { value: 60 }, uFrom: { value: V() }, uSway: { value: new THREE.Vector4(0, 0, 1, 0) } });

export class Cloud {
  constructor() { this.p = []; this.n = []; this.c = []; this.l = []; this.f = []; }
  add(p, c, { tone = 0.5, g = -9, seed = 0.5, size = 0.1, n = null, s = 0, path = -1 } = {}) {
    this.p.push(p.x, p.y, p.z);
    if (n) this.n.push(n.x, n.y, n.z); else this.n.push(0, 0, 0);
    this.c.push(c[0], c[1], c[2]); this.l.push(tone, g, seed, size); this.f.push(s, path);
  }
  mesh(u, soft = false) {
    const geo = new THREE.BufferGeometry();
    for (const [k, a, n] of [['position', this.p, 3], ['aN', this.n, 3], ['aTint', this.c, 3], ['aLook', this.l, 4], ['aFlow', this.f, 2]]) geo.setAttribute(k, new THREE.BufferAttribute(new Float32Array(a), n));
    const m = new THREE.Points(geo, new THREE.ShaderMaterial({ vertexShader: DOT_VERT, fragmentShader: DOT_FRAG, uniforms: { ...u, uSoft: { value: soft ? 1 : 0 } }, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, depthTest: false }));
    m.frustumCulled = false; m.renderOrder = soft ? -8 : -5;
    return m;
  }
}
class Lines {
  constructor() { this.p = []; this.l = []; this.c = []; }
  seg(a, b, ta, tb, g, sa, sb, path, c = null) { this.p.push(a.x, a.y, a.z, b.x, b.y, b.z); this.l.push(ta, g, sa, path, tb, g, sb, path); if (c) this.c.push(c[0], c[1], c[2], c[0], c[1], c[2]); else this.c.push(1, 1, 1, 1, 1, 1); }
  /** One fibre through the given points; tone(t) is its brightness along the way. */
  fibre(pts, tone, g, path, c, s0 = 0) { let s = s0; for (let i = 1, n = pts.length - 1; i <= n; i++) { const d = pts[i].distanceTo(pts[i - 1]); this.seg(pts[i - 1], pts[i], tone((i - 1) / n), tone(i / n), g, s, s + d, path, c); s += d; } }
  mesh(u, ink, even = 0) {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(this.p), 3));
    geo.setAttribute('aLook', new THREE.BufferAttribute(new Float32Array(this.l), 4));
    geo.setAttribute('aInk', new THREE.BufferAttribute(new Float32Array(this.c), 3));
    const m = new THREE.LineSegments(geo, new THREE.ShaderMaterial({ vertexShader: LINE_VERT, fragmentShader: LINE_FRAG, uniforms: { ...u, uInk: { value: V(...ink) }, uEven: { value: even } }, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, depthTest: false }));
    m.frustumCulled = false; m.renderOrder = -6;
    return m;
  }
}

// ------------------------------------------------------------ the see-through brain of the Nerves look
// Clear where it faces you, so what is inside shows; denser where it turns away, which draws the folds.
const GLASS_VERT = /* glsl */`
attribute vec3 aBig;    // which way the brain as a whole faces here, folds aside
attribute vec4 aSkin;   // height (0 in a groove, 1 on top), topic, how solid, leaf (the cerebellum's fine folds, drawn per pixel; 0 none)
attribute vec3 aTint;
uniform float uFade, uFocus, uReach;
uniform vec3 uFrom;
varying vec3 vN, vB, vV, vT;
varying vec4 vK;
void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.);
  vN = normalMatrix * normal; vB = normalMatrix * aBig; vV = -mv.xyz; vT = aTint;
  float k = clamp(uFade * 1.9 - .9 * clamp(distance(position, uFrom) / uReach, 0., 1.), 0., 1.);
  vK = vec4(aSkin.x, uFocus >= 0. && abs(aSkin.y - uFocus) < .5 ? 1. : 0., aSkin.z * k * k * (3. - 2. * k), aSkin.w);
  gl_Position = projectionMatrix * mv;
}`;
const GLASS_FRAG = /* glsl */`
uniform vec3 uBody, uRim;
uniform float uClear, uStep;
varying vec3 vN, vB, vV, vT;
varying vec4 vK;
void main() {
  if (vK.z < .02) discard;
  vec3 n = normalize(vN), v = normalize(vV);
  if (!gl_FrontFacing) n = -n;
  float face = clamp(dot(n, v), 0., 1.), whole = clamp(dot(normalize(vB), v), 0., 1.);
  float rim = pow(1. - face, 2.7), edge = pow(1. - whole, 2.2);
  float light = .5 + .5 * dot(n, normalize(vec3(-.3, .9, .3)));
  float top = smoothstep(.2, .95, vK.x); // grooves stay dark, the tops of the folds catch the light
  if (vK.w != 0.) { float w = abs(sin(vK.w)), far = fwidth(vK.w); top = mix(smoothstep(.0, .75, w), .7, smoothstep(.5, 1.6, far)); rim = max(rim, .2 * (1. - w) * top + .05 * top); }
  vec3 ink = uBody * (.2 + 1.2 * light * light) * (.25 + .75 * top) + uRim * rim * (.2 + .9 * light) * (.3 + .7 * top) * (.8 + .4 * edge);
  vec3 tint = pow(vT, vec3(2.2));
  ink = mix(ink, ink * .35 + tint * (.1 + .75 * rim) * (.4 + .6 * light), .12 + .62 * vK.y);
  float a = clamp(uClear + .42 * rim + .3 * edge + .42 * (1. - top), 0., .86) * vK.z;
  gl_FragColor = vec4(ink * vK.z * (.45 + .55 * uStep) * (1. + .5 * vK.y), a);
}`;

/** A smooth tube through some places, with a thickness at each. */
function tube(at, sides = 18, rows = 40) {
  const path = new THREE.CatmullRomCurve3(at.map((q) => V(q[0], q[1], q[2]))), pos = [], idx = [], x = V(), y = V();
  for (let i = 0; i <= rows; i++) {
    const t = i / rows, o = path.getPoint(t), w = path.getTangent(t), f = t * (at.length - 1), j = Math.min(at.length - 2, Math.floor(f)), k = f - j, e = k * k * (3 - 2 * k);
    const r = (at[j][3] * (1 - e) + at[j + 1][3] * e) * Math.sqrt(Math.max(0, 1 - (2 * t - 1) ** 14));
    x.set(1, 0, 0).addScaledVector(w, -w.x); if (x.lengthSq() < 0.01) x.set(0, 0, 1); x.normalize(); y.crossVectors(w, x);
    for (let a = 0; a < sides; a++) { const q = (a / sides) * Math.PI * 2; pos.push(o.x + (x.x * Math.cos(q) + y.x * Math.sin(q)) * r, o.y + (x.y * Math.cos(q) + y.y * Math.sin(q)) * r, o.z + (x.z * Math.cos(q) + y.z * Math.sin(q)) * r); }
    if (i) for (let a = 0; a < sides; a++) { const p = (i - 1) * sides + a, q = (i - 1) * sides + (a + 1) % sides; idx.push(p, q, p + sides, q, q + sides, p + sides); }
  }
  return { pos, idx };
}
export const unpack = (b64) => { const t = atob(b64), u = new Uint8Array(t.length); for (let i = 0; i < t.length; i++) u[i] = t.charCodeAt(i); return new DataView(u.buffer); };

/** Builds the brain once, turned a little to one side on its neck, the way a portrait sits. */
export function makeBrain(neck, size = 0.97, turn = 0.86) {
  const FOOT = V(0, -16.6, -4.6), c = Math.cos(turn), s = Math.sin(turn);
  const put = (x, y, z, o = V()) => { x -= FOOT.x; y -= FOOT.y; z -= FOOT.z; return o.set((x * c + z * s) * size + neck.x, y * size + neck.y, (z * c - x * s) * size + neck.z); };
  const aim = (x, y, z, o = V()) => o.set(x * c + z * s, y, z * c - x * s).normalize();
  const shell = { p: [], b: [], h: [], solid: [], leaf: [], idx: [], cortex: 0 }, spots = [], o = V();
  const join = (pos, idx, flip, high, solid, big, leaf = () => 0) => {
    const base = shell.p.length / 3;
    for (let i = 0; i < pos.length; i += 3) { put(pos[i], pos[i + 1], pos[i + 2], o); shell.p.push(o.x, o.y, o.z); aim(...big(pos[i], pos[i + 1], pos[i + 2]), o); shell.b.push(o.x, o.y, o.z); shell.h.push(high(i / 3)); shell.solid.push(solid(pos[i], pos[i + 1], pos[i + 2])); shell.leaf.push(leaf(pos[i], pos[i + 1], pos[i + 2])); }
    for (let i = 0; i < idx.length; i += 3) shell.idx.push(base + idx[i], base + idx[i + (flip ? 2 : 1)], base + idx[i + (flip ? 1 : 2)]);
  };
  PARTS.forEach((part, g) => {
    const v = unpack(part.v), n = v.byteLength / 7, pos = new Float32Array(n * 3); for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++) pos[i * 3 + k] = v.getInt16(i * 7 + k * 2, true) / 1500;
    const side = g === 0 ? 1 : -1, half = g < 2, base = shell.p.length / 3;
    const big = half ? (x, y, z) => [(x - side * 3.2) / 60, (y - 0.6) / 100, (z + 0.8) / 190] : (x, y, z) => [x / 80, (y + 8.2) / 16, (z + 9.6) / 26];
    join(pos, octa(part.n).faces, part.flip, (i) => v.getUint8(i * 7 + 6) / 255, half ? (x) => 0.35 + 0.65 * ease(0.3, 1.8, Math.abs(x)) : () => 0.9, big, half ? undefined : (x, y, z) => 60 + Math.atan2(y + 7.2 + 0.05 * Math.abs(x), -(z + 3.4)) * (40 - 0.6 * Math.abs(x)) + 0.7 * Math.sin(x * 1.3 + y) + 0.5 * Math.sin(x * 0.7 - z * 1.1)); // the walls between the halves are fainter
    if (half) { shell.cortex = shell.p.length / 3; for (let i = 0; i < n; i++) if (Math.abs(pos[i * 3]) > 1.7 && v.getUint8(i * 7 + 6) > 110) spots.push({ i: base + i, side, x: pos[i * 3], y: pos[i * 3 + 1], z: pos[i * 3 + 2] }); }
  });
  { // the stem, fading out where the cord of dots takes over
    const t = tube([[0, -2.6, -2.2, 1.3], [0, -5.4, -2.0, 1.75], [0, -8.4, -1.9, 2.3], [0, -11.2, -3.0, 1.5], [0, -14.2, -4.0, 1.25], [0, -18.5, -4.8, 1.05]], 36, 46);
    join(t.pos, t.idx, false, () => 1, (x, y) => 0.85 * ease(-18, -13.5, y), (x, y, z) => [x, 0, z + 2.2 + 0.2 * Math.max(0, -y - 8)]);
  }
  const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(shell.p), 3)); geo.setIndex(shell.idx); geo.computeVertexNormals();
  shell.p = geo.attributes.position.array; shell.n = geo.attributes.normal.array; shell.b = new Float32Array(shell.b);
  for (const q of spots) { q.p = V(shell.p[q.i * 3], shell.p[q.i * 3 + 1], shell.p[q.i * 3 + 2]); q.n = V(shell.b[q.i * 3], shell.b[q.i * 3 + 1], shell.b[q.i * 3 + 2]); }
  const rnd = random(29); for (let i = spots.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [spots[i], spots[j]] = [spots[j], spots[i]]; } // any first few are spread over the whole brain

  // the parts deep inside, kept pale so that colour still means topic
  const inner = [];
  for (const m of [1, -1]) {
    const ball = (x, y, z, a, b, d) => { const g = new THREE.SphereGeometry(1, 40, 28), q = g.attributes.position.array; for (let i = 0; i < q.length; i += 3) { q[i] = q[i] * a + x; q[i + 1] = q[i + 1] * b + y + q[i + 2] * 0.18; q[i + 2] = q[i + 2] * d + z; } return { pos: Array.from(q), idx: Array.from(g.index.array) }; };
    inner.push([ball(m * 1.55, 0.2, -2.0, 1.2, 1.3, 2.3), [0.42, 0.78, 0.72]], [ball(m * 3.7, 0.1, 0.9, 1.0, 1.75, 2.9), [0.9, 0.58, 0.66]], [ball(m * 3.9, -4.1, 3.9, 0.85, 0.72, 1.1), [0.94, 0.5, 0.46]]);
    inner.push([tube([[m * 1.9, 1.0, 4.9, 0.9], [m * 2.0, 2.9, 3.0, 1.05], [m * 2.2, 3.9, -0.6, 0.72], [m * 2.7, 3.1, -4.4, 0.52], [m * 3.7, 0.6, -6.6, 0.42], [m * 4.4, -2.0, -4.6, 0.36]]), [0.5, 0.7, 1]]);
    inner.push([tube([[m * 4.0, -4.4, 2.9, 0.75], [m * 4.2, -4.2, 0.8, 1.0], [m * 4.3, -3.8, -2.0, 0.85], [m * 3.9, -2.4, -5.0, 0.66], [m * 2.9, 0.2, -6.9, 0.45], [m * 1.5, 2.6, -5.6, 0.3], [m * 0.9, 3.0, -2.6, 0.24]]), [0.72, 0.52, 1]]);
  }
  const deep = inner.map(([m, tint]) => { const g = new THREE.BufferGeometry(), q = new Float32Array(m.pos.length); for (let i = 0; i < q.length; i += 3) put(m.pos[i], m.pos[i + 1], m.pos[i + 2], o).toArray(q, i); g.setAttribute('position', new THREE.BufferAttribute(q, 3)); g.setIndex(m.idx); g.computeVertexNormals(); return { p: q, n: g.attributes.normal.array, idx: m.idx, tint }; });
  return { put, aim, shell, spots, deep, heart: put(0, 1, -0.8) };
}

/** Shares the brain out between the topics: one patch on each side for each of them, with wavy, mingling edges. */
export function brainAtlas(B, counts) {
  const live = filled(counts), who = [...counts.keys()].filter((k) => live[k]), want = counts.map((c) => 3 + Math.sqrt(c)), rnd = random(31);
  const P = B.spots.slice(0, 1400), sites = [], halves = who.length > 14 ? 1 : 2, order = who.slice().sort((a, b) => want[b] - want[a] || a - b);
  for (let h = 0; h < halves; h++) order.forEach((k) => {
    let best = null, far = -1; // start each one well away from the rest
    for (const q of P) { if (halves > 1 && q.side !== (h ? -1 : 1)) continue; let m = 400 + rnd() * 30; for (const s of sites) m = Math.min(m, s.c.distanceToSquared(q.p) * (s.k === k ? 0.4 : 1)); if (m > far) { far = m; best = q.p; } }
    sites.push({ k, c: best.clone(), w: 0, want: want[k] });
  });
  const total = sites.reduce((t, s) => t + s.want, 0);
  const near = (x, y, z, loose = 0, r = null) => { let b = null, m = Infinity; for (const s of sites) { const d = (s.c.x - x) ** 2 + (s.c.y - y) ** 2 + (s.c.z - z) ** 2 - s.w - (loose ? loose * -Math.log(-Math.log(r() * 0.9998 + 1e-4)) : 0); if (d < m) { m = d; b = s; } } return b; };
  for (let it = 0; it < 40; it++) {
    for (const s of sites) { s.sum = V(); s.n = 0; }
    for (const { p } of P) { const s = near(p.x, p.y, p.z); s.sum.add(p); s.n++; }
    for (const s of sites) { if (s.n) s.c.copy(s.sum.divideScalar(s.n)); s.w += 34 * (s.want / total - s.n / P.length); }
  }
  const topic = (x, y, z, r, loose = 12) => near(x + 1.7 * Math.sin(y * 0.62 + z * 0.31), y + 1.5 * Math.sin(z * 0.55 + x * 0.38), z + 1.7 * Math.sin(x * 0.58 + y * 0.36), loose, r)?.k ?? -9;
  const hub = counts.map((_, k) => { const mine = sites.filter((s) => s.k === k).sort((a, b) => b.c.z * 0.91 - b.c.x * 0.41 - a.c.z * 0.91 + a.c.x * 0.41)[0]; return mine ? mine.c.clone() : B.heart.clone(); });
  return { topic, hub };
}

/** The bundles of fibre inside the brain. Each one means something: they run where your entries have links. */
function pathways(lines, B, A, ctx, who, levelOf, spineX) {
  const { counts, rgb, links, nodes } = ctx, rnd = random(67), K = counts.length, put = B.put;
  const root = Array.from({ length: K }, () => ({ '1': [], '-1': [] }));
  for (const q of B.spots.slice(0, 9000)) { const k = A.topic(q.p.x, q.p.y, q.p.z, rnd, 6); if (k >= 0) root[k][q.side].push(q); }
  const some = (l) => l[Math.floor(rnd() * l.length)], bent = (pts, n) => new THREE.CatmullRomCurve3(pts, false, 'centripetal').getPoints(n);
  const under = (q, d) => q.p.clone().addScaledVector(q.n, -d), shine = () => (rnd() < 0.08 ? 0.26 + 0.2 * rnd() : 0.03 + 0.05 * rnd()), ink = (k, w = 0.12) => mix(rgb(k), WHITE, w * rnd() * 2), id = () => rnd();
  const want = counts.map((c, k) => (who.includes(k) ? 3 + Math.sqrt(c) : 0)), total = want.reduce((a, b) => a + b, 0) || 1;
  for (const k of who) {
    const share = want[k] / total, L = root[k][1], R = root[k][-1];
    for (let i = 0, n = Math.round(30 + 900 * share); i < n; i++) { // from each topic's patch down the stem, and on to that topic's own nerves
      const q = some(rnd() < 0.5 ? (L.length ? L : R) : (R.length ? R : L)); if (!q) break;
      const m = q.side, a = rnd() * 6.3, r = Math.sqrt(rnd()), far = rnd() < 0.22, y1 = levelOf(k);
      const pts = [under(q, 0.5), under(q, 2.6), put(m * (3.0 + 0.7 * bell(rnd)), 1.4 + bell(rnd), q.z * 0.28 - 0.8), put(m * (1.3 + 0.4 * r), -4.6, -2.3 + 0.5 * Math.sin(a)), put(Math.cos(a) * r * 1.4, -9, -2.2 + Math.sin(a) * r * 1.4), put(Math.cos(a) * r * 0.7, -14.5, -4.1 + Math.sin(a) * r * 0.7)];
      for (let y = 8; far && y > y1; y -= 4) pts.push(spineX(y).add(V(Math.cos(a) * r * 0.7, 0, Math.sin(a) * r * 0.7)));
      const n2 = far ? 52 : 34, cutAt = far ? 5 / (pts.length - 1) : 1, b = shine();
      lines.fibre(bent(pts, n2), (t) => { const u = t / cutAt; return b * (u < 1 ? (1 - 0.95 * ease(0.16, 0.52, u)) * ease(0, 0.06, u) * (far ? 1 : 1 - ease(0.8, 1, u)) : 0.07 * (1 - ease(0.85, 1, t))); }, k, id(), ink(k), 2);
    }
    if (L.length && R.length) for (let i = 0, n = Math.round(12 + 420 * share); i < n; i++) { // the bridge between the two halves
      const q = some(L); let w = null, best = 1e9; for (let j = 0; j < 7; j++) { const e = some(R), d = (e.y - q.y) ** 2 + (e.z - q.z) ** 2; if (d < best) { best = d; w = e; } }
      const z = (q.z + w.z) * 0.36 - 0.6, y = 4.7 - 0.045 * z * z + 0.4 * bell(rnd), b = shine();
      lines.fibre(bent([under(q, 0.5), under(q, 2.4), put(3.1, y + 1.1, z * 1.15), put(0, y, z), put(-3.1, y + 1.1, z * 1.15), under(w, 2.4), under(w, 0.5)], 34), (t) => b * ease(0, 0.08, t) * (1 - ease(0.92, 1, t)) * (1 - 0.78 * Math.sin(Math.PI * t) ** 2), k, id(), ink(k));
    }
  }
  // along each half, between topics whose entries are linked
  const pair = new Map(); for (const l of links || []) { const a = nodes[l.a]?.group, b = nodes[l.b]?.group; if (a == null || b == null || a === b) continue; const key = Math.min(a, b) * 1000 + Math.max(a, b); pair.set(key, (pair.get(key) || 0) + 1); }
  let runs = [...pair].map(([key, n]) => [Math.floor(key / 1000), key % 1000, Math.sqrt(n)]).sort((a, b) => b[2] - a[2]).slice(0, 40);
  if (!runs.length) runs = who.slice(1).map((k, i) => [who[i], k, 1]);
  const weight = runs.reduce((t, r) => t + r[2], 0) || 1;
  for (const [a, b, w] of runs) for (const m of [1, -1]) {
    const from = root[a][m], to = root[b][m]; if (!from.length || !to.length) continue;
    const f = some(from), g = some(to), mid = [(f.x + g.x) / 2, (f.y + g.y) / 2, (f.z + g.z) / 2], lift = 0.34 + 0.2 * rnd();
    for (let i = 0, n = Math.round(6 + 620 * (w / weight)); i < n; i++) {
      const p = some(from), q = some(to), c = rnd() < 0.5 ? a : b, e = shine(), o = [m * (3.4 + 1.1 * bell(rnd)), 2.4 + 0.9 * bell(rnd)];
      lines.fibre(bent([under(p, 0.5), under(p, 2.2), put(mid[0] * (1 - lift) + o[0] * lift, mid[1] * (1 - lift) + o[1] * lift + 0.5 * bell(rnd), mid[2] + 0.7 * bell(rnd)), under(q, 2.2), under(q, 0.5)], 26), (t) => e * ease(0, 0.08, t) * (1 - ease(0.92, 1, t)), c, id(), ink(c));
    }
  }
  // the cerebellum's branching tree, fed from the stem
  for (const m of [1, -1]) for (let i = 0; i < 22; i++) {
    const a = -1.2 + (i / 21) * 2.5, w = 0.3 + 0.55 * rnd(), k = some(who); // a trunk, then twigs that part from it
    const at = (r, b, v) => put(m * (4.4 * v + 0.9 * r * (v - 0.4)), -8.1 + Math.sin(b) * 3.5 * r, -9.0 - Math.cos(b) * 4.7 * r);
    const stem = put(m * (0.5 + rnd() * 0.6), -7.2 - rnd() * 2.2, -2.6), root = at(-0.25 + 0.2 * rnd(), a * 0.4, w * 0.7), fork = at(0.42, a, w);
    for (let j = 0; j < 6; j++) { const b = a + (rnd() - 0.5) * 0.42, v = Math.min(1, Math.max(0.1, w + (rnd() - 0.5) * 0.5)), l = shine(); lines.fibre(bent([stem, root, fork, at(0.92 * Math.sqrt(1 - 0.35 * v * v), b, v)], 16), (t) => l * (0.12 + 1.1 * ease(0.2, 0.7, t)) * ease(0, 0.12, t) * (1 - ease(0.88, 1, t)), k, id(), ink(k, 0.25)); }
  }
  // short hops from one fold to the next
  for (let i = 0; i < 1300; i++) { const q = B.spots[i]; let w = null; for (let j = 0; j < 60; j++) { const e = B.spots[Math.floor(rnd() * B.spots.length)], d = e.p.distanceTo(q.p); if (d > 1.8 && d < 4.6 && e.side === q.side) { w = e; break; } } if (!w) continue; const k = A.topic(q.p.x, q.p.y, q.p.z, rnd, 4); lines.fibre(bent([under(q, 0.35), under(q, 1.7), under(w, 1.7), under(w, 0.35)], 10), (t) => 0.1 * Math.sin(Math.PI * t), k, id(), ink(k)); }
}

/** Turns the brain into meshes: the parts inside, then a shell that is drawn over everything in it. */
function glassMeshes(B, A, rgb, u) {
  const coat = (o) => new THREE.ShaderMaterial({ vertexShader: GLASS_VERT, fragmentShader: GLASS_FRAG, transparent: true, depthWrite: false, depthTest: true, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor, ...o });
  const shape = (p, n, b, idx, skin, tint) => { const g = new THREE.BufferGeometry(); for (const [k, a, w] of [['position', p, 3], ['normal', n, 3], ['aBig', b, 3], ['aSkin', skin, 4], ['aTint', tint, 3]]) g.setAttribute(k, new THREE.BufferAttribute(Float32Array.from(a), w)); g.setIndex(idx); return g; };
  const out = [], S = B.shell, N = S.p.length / 3, skin = new Float32Array(N * 4), tint = new Float32Array(N * 3).fill(0.4);
  for (let i = 0; i < N; i++) {
    const k = i < S.cortex ? A.topic(S.p[i * 3], S.p[i * 3 + 1], S.p[i * 3 + 2], null, 0) : -9;
    skin.set([S.h[i], k, S.solid[i], S.leaf[i]], i * 4); tint.set(k >= 0 ? rgb(k) : [0.3, 0.45, 0.8], i * 3);
  }
  for (const d of B.deep) {
    const n = d.p.length / 3, sk = new Float32Array(n * 4); for (let i = 0; i < n; i++) sk.set([1, -9, 1, 0], i * 4);
    const c = d.tint.map((x) => x ** 2.2), m = new THREE.Mesh(shape(d.p, d.n, d.n, d.idx, sk, new Float32Array(n * 3).fill(0.6)), coat({ uniforms: { ...u, uBody: { value: V(...c).multiplyScalar(0.2) }, uRim: { value: V(...c).multiplyScalar(1.05) }, uClear: { value: 0.3 } } }));
    m.renderOrder = -4; out.push(m);
  }
  const uniforms = { ...u, uBody: { value: V(0.009, 0.024, 0.08) }, uRim: { value: V(0.13, 0.37, 1.12) }, uClear: { value: 0.1 } }, geo = shape(S.p, S.n, S.b, S.idx, skin, tint);
  const near = new THREE.Mesh(geo, coat({ uniforms, colorWrite: false, depthWrite: true })), glass = new THREE.Mesh(geo, coat({ uniforms })); // first find the nearest surface, then draw only that
  near.renderOrder = 2; glass.renderOrder = 3; out.push(near, glass);
  for (const m of out) m.frustumCulled = false;
  return { all: out, near };
}

// Desktop particles and the optional translucent surface use the very same
// coordinates, including the stem. Share one mesh across filter and palette changes.
export function neuralShell(brain) {
  const u = sharedUniforms();
  u.uFrom.value.copy(brain.heart);
  const glass = glassMeshes(brain, { topic: () => -9 }, null, u);
  const body = new THREE.Group();
  body.add(...glass.all);
  Object.assign(body, { u, skin: glass.near, shown: 0, lasting: true, visible: false });
  return body;
}

// ------------------------------------------------------------ the looks
const isTalk = (n) => n.kind === 'chat';
/** Deals out n places along several paths, evenly, nearest the start first. */
export function along(paths, n, from = 0.06) {
  const total = paths.reduce((t, p) => t + p.len, 0) || 1, out = [];
  let k = 0, acc = 0;
  for (const p of paths) {
    acc += (p.len / total) * n;
    const m = Math.round(acc) - k; k += m;
    for (let i = 0; i < m; i++) { const s = p.len * (from + (1 - from) * ((i + 0.5) / m)); out.push({ p, s, far: p.s0 + s }); }
  }
  return out.sort((a, b) => a.far - b.far);
}
export const newest = (a, b) => b.t - a.t;
/** Where the spine of the Nerves look is at a height. */
const spineX = (y) => V(0, y, -4.6 + 2.6 * Math.sin((4 - y) * 0.085) - 0.02 * (4 - y));
/** Which topics get a place: the ones with something in them, or all of them while the brain is empty. */
export const filled = (counts) => { const some = counts.some((c) => c > 0); return counts.map((c) => !some || c > 0); };

const LOOKS = {
  // ---------------------------------------------------------- brain, spine and nerves
  nerves(ctx, B) {
    const { groups, counts, rgb, nodes, of } = ctx, K = groups.length, rnd = random(11);
    const A = brainAtlas(B, counts), seat = new Map();
    const dots = new Cloud(), glow = new Cloud(), lines = new Lines();
    const TOP = 3, END = -36;

    // the nerves: pairs leaving the spine, shared out between the topics from the top down
    const who = [...filled(counts).entries()].filter((x) => x[1]).map((x) => x[0]), L = who.length;
    const P = Math.min(22, Math.max(15, L)), pairs = new Array(K).fill(0); if (L <= P) for (const k of who) pairs[k] = 1;
    for (let left = L > P ? 0 : P - L; left > 0; left--) { let b = who[0]; for (const k of who) if (counts[k] / pairs[k] ** 1.4 > counts[b] / pairs[b] ** 1.4) b = k; pairs[b]++; }
    const owner = []; pairs.forEach((m, k) => { for (let i = 0; i < m; i++) owner.push([k]); });
    if (L > P) who.forEach((k, i) => (owner[i % P] ||= []).push(k));
    const own = Array.from({ length: K }, () => []), tip = new Array(K);
    const nerves = [];
    const grow = (a, b, c, d, info, depth) => {
      const path = Path.curve(a, b, c, d, depth ? 14 : 30); Object.assign(path, info, { depth }); nerves.push(path);
      for (const k of info.topics) own[k].push(path);
      if (depth > 1) return path;
      const n = depth ? 2 : 4;
      for (let i = 0; i < n; i++) {
        const t = depth ? 0.35 + 0.45 * (i + rnd() * 0.6) / n : 0.36 + 0.56 * (i + rnd() * 0.5) / n, s = path.len * t, o = path.at(s), w = path.way(s);
        const turn = (i % 2 ? 1 : -1) * (0.45 + rnd() * 0.4), L = path.len * (1 - t * 0.7) * (depth ? 0.5 : 0.42) + 1.5;
        const dir = V(w.x * Math.cos(turn) - w.y * Math.sin(turn), w.x * Math.sin(turn) + w.y * Math.cos(turn), w.z + (rnd() - 0.5) * 0.9).normalize();
        const bow = V(dir.x * 0.6 + w.x * 0.4, dir.y * 0.6 + w.y * 0.4 - 0.35, dir.z * 0.6).normalize();
        grow(o, o.clone().addScaledVector(w.clone().lerp(dir, 0.6), L * 0.35), o.clone().addScaledVector(dir, L * 0.72), o.clone().addScaledVector(dir, L * 0.7).addScaledVector(bow, L * 0.35), { ...info, s0: info.s0 + s }, depth + 1);
      }
      return path;
    };
    for (let i = 0; i < P; i++) {
      const f = i / (P - 1), y = TOP - 1.5 - (TOP - END - 5) * f ** 0.94;
      const shoulder = Math.exp(-(((f - 0.2) / 0.13) ** 2)), low = ease(0.62, 1, f), neck = 1 - ease(0, 0.12, f);
      const out = 15 + 12 * shoulder - 8.5 * low - 6 * neck, drop = 7.5 + 17 * shoulder + 5 * low - 5 * neck, lift = 1.4 + 2.2 * shoulder - 4 * low + 2 * neck, round = 5.5 * (1 - shoulder) * (1 - low);
      for (const s of [-1, 1]) {
        const w = 1 + (rnd() - 0.5) * 0.09, o = spineX(y);
        const p = grow(o, o.clone().add(V(s * out * 0.42 * w, lift, round * 0.5)), o.clone().add(V(s * out * 1.02 * w, lift * 0.4 - drop * 0.18, round * 1.25)), o.clone().add(V(s * out * (0.98 - 0.2 * shoulder) * w, -drop * w, round * 0.9)), { topics: owner[i], s0: 6 + (TOP - y) * 0.5, side: s }, 0);
        owner[i].forEach((k, j) => { const want = (k + j) % 2 ? 1 : -1; if (!tip[k] && s === want) tip[k] = p.at(p.len * 0.62).add(V(s * 2.2, 0.8, 0)); });
      }
    }
    nerves.forEach((p, i) => {
      const step = p.depth === 2 ? 0.34 : p.depth ? 0.26 : 0.17, id = (i * 0.618) % 1;
      for (let s = 0; s < p.len; s += step * (0.75 + rnd() * 0.5)) {
        const k = p.topics[Math.floor(rnd() * p.topics.length)] ?? -9, c = k >= 0 ? rgb(k) : WHITE, t = s / p.len;
        const wide = (p.depth ? 0.07 : 0.24 * (1 - t) ** 1.5 + 0.07);
        const o = p.at(s).add(V(bell(rnd) * wide, bell(rnd) * wide, bell(rnd) * wide));
        dots.add(o, mix(c, WHITE, rnd() < 0.14 ? 0.8 : 0.12), { tone: (p.depth === 2 ? 0.5 : p.depth ? 0.68 : 1) * (1 - 0.35 * t), g: k, seed: rnd(), size: p.depth ? 0.1 : 0.125, s: p.s0 + s, path: id });
      }
    });

    // the neck: strands leave the stem and fan out over the shoulders
    for (let i = 0; i < 46; i++) {
      const a = (i / 46) * Math.PI * 2 + rnd() * 0.1, s = Math.cos(a), z = Math.sin(a), k = owner[Math.floor(rnd() * Math.min(P, 9))][0], end = 9 + rnd() * 9, drop = -7 - rnd() * 15, y = 7.6 + 1.8 * rnd(), o = spineX(y);
      const p = Path.curve(V(s * 0.7, y, o.z + z * 0.7), V(s * 1.3, 4.6, z * 1.3 - 4.8), V(s * 3.2, 1, z * 2.6 - 4), V(s * end, drop, z * 4.5 - 2), 34);
      for (let d = 0; d < p.len; d += 0.21 * (0.7 + 0.6 * rnd())) { const t = d / p.len; dots.add(p.at(d).add(V(bell(rnd) * 0.07, 0, bell(rnd) * 0.07)), mix(rgb(k), WHITE, rnd() < 0.12 ? 0.8 : 0.15), { tone: (0.12 + 0.44 * Math.sin(Math.PI * Math.min(1, 0.12 + t * 1.5))) * (1 - 0.75 * t), g: k, seed: rnd(), size: 0.1, s: d, path: (i * 0.618) % 1 }); }
    }

    // the spine: a dense cord, a little thicker where each pair of nerves leaves it
    const level = (y) => owner[Math.min(P - 1, Math.max(0, Math.round((((TOP - 1.5 - y) / (TOP - END - 5)) ** (1 / 0.94) || 0) * (P - 1))))]?.[0] ?? 0;
    for (let i = 0; i < 9200; i++) { // it starts inside the glass of the stem
      const y = END + (TOP + 7.5 - END) * rnd(), w = 1.05 - 0.65 * ((TOP + 7.5 - y) / (TOP + 7.5 - END));
      const f = (TOP - 1.5 - y) / (TOP - END - 5), root = f > 0 && f < 1 ? Math.max(0, Math.cos(f ** (1 / 0.94) * (P - 1) * Math.PI * 2)) ** 6 : 0;
      const r = w * (1 + 0.45 * root) * Math.sqrt(0.35 + 0.65 * rnd()), a = rnd() * Math.PI * 2, o = spineX(y);
      const k = rnd() < 0.85 * ease(TOP - 1, TOP + 8, y) ? who[Math.floor(rnd() * L)] : level(y + bell(rnd) * 0.9);
      dots.add(V(o.x + Math.cos(a) * r, y, o.z + Math.sin(a) * r), mix(rgb(k), WHITE, rnd() < 0.2 ? 0.75 : 0.1), { tone: (0.62 + 0.5 * rnd()) * (1 - 0.92 * ease(TOP + 2, TOP + 7.5, y)), g: K > 1 ? k : -9, seed: rnd(), size: 0.12, s: TOP + 4 - y, path: 0.37, n: V(0, 0.2, 0) });
    }
    for (let i = 0; i < 7; i++) { // it ends in a few loose threads
      const o = spineX(END + 1), x = (i - 3) * 1.1, p = Path.curve(o, o.clone().add(V(x * 0.2, -2, 0)), o.clone().add(V(x, -4, 0.4)), o.clone().add(V(x * 1.5, -7 + Math.abs(x) * 0.8, 0.6)), 12);
      for (let s = 0; s < p.len; s += 0.2) dots.add(p.at(s), mix(rgb(level(END + 4)), WHITE, 0.3), { tone: 0.5 * (1 - s / p.len) + 0.1, seed: rnd(), size: 0.1, s: 42 + s, path: 0.37 });
    }
    // a faint mist gives the body some volume
    for (let i = 0; i < 9000; i++) {
      const y = 1 - 37 * rnd() ** 0.9, f = (1 - y) / 37, w = 3 + 15 * Math.sin(Math.PI * Math.min(1, f * 1.05 + 0.1)) ** 1.2;
      const k = who[Math.floor(rnd() * L)];
      dots.add(V(bell(rnd) * w * 0.62, y + bell(rnd) * 1.5, -1 + bell(rnd) * 4.2), mix(rgb(k), [0.62, 0.66, 0.7], 0.6), { tone: 0.05 + 0.13 * rnd() ** 2, seed: rnd(), size: 0.1 });
    }

    // the brain: memories and notes gather in little clumps inside their topic's patch, just under the folds
    const mind = groups.map((list) => list.filter((n) => !isTalk(n)).sort(newest)), free = groups.map(() => []), many = mind.reduce((t, l) => t + l.length, 0);
    for (const q of B.spots.slice(0, Math.max(6000, many * 5))) { const k = A.topic(q.p.x, q.p.y, q.p.z, rnd, 4); if (k >= 0) free[k].push(q); }
    groups.forEach((list, g) => {
      const all = free[g].length ? free[g] : B.spots.slice(0, 50), left = new Set(mind[g]), clumps = [];
      for (const n of mind[g]) { // the newest one left, with whatever it is linked to
        if (!left.delete(n)) continue; const set = [n];
        for (let q = 0; q < set.length && set.length < 14; q++) for (const l of of.get(set[q].idx) || []) { const m = nodes[l.a === set[q].idx ? l.b : l.a]; if (set.length < 14 && left.delete(m)) set.push(m); }
        clumps.push(set);
      }
      const middles = clumps.map((_, i) => all[i % all.length]).sort((a, b) => a.p.distanceToSquared(A.hub[g]) - b.p.distanceToSquared(A.hub[g]));
      clumps.forEach((set, i) => set.forEach((n, j) => {
        let q = middles[i], best = Infinity;
        for (let c = 0; j && c < 14; c++) { const e = all[Math.floor(rnd() * all.length)], d = e.p.distanceToSquared(middles[i].p); if (d < best && e.side === middles[i].side) { best = d; q = e; } }
        seat.set(n, q.p.clone().addScaledVector(q.n, -(0.35 + 2.4 * rnd() ** 1.3)).add(V(bell(rnd) * 0.3, bell(rnd) * 0.3, bell(rnd) * 0.3)));
      }));
      const talk = list.filter(isTalk).sort(newest), places = along(own[g], talk.length);
      talk.forEach((n, j) => seat.set(n, places[j].p.at(places[j].s)));
    });
    for (let i = 0; i < 8000; i++) { const q = B.spots[i % B.spots.length], k = A.topic(q.p.x, q.p.y, q.p.z, rnd, 6); dots.add(q.p.clone().addScaledVector(q.n, -(0.1 + 2.8 * rnd() ** 1.5)).add(V(bell(rnd) * 0.3, bell(rnd) * 0.3, bell(rnd) * 0.3)), mix(rgb(k), WHITE, rnd() < 0.3 ? 0.75 : 0.2), { tone: 0.08 + 0.5 * rnd() ** 4, g: k, seed: rnd(), size: 0.095 }); }
    const depth = (k) => { const i = owner.findIndex((o) => o.includes(k)), f = Math.max(0, i) / (P - 1); return TOP - 1.5 - (TOP - END - 5) * f ** 0.94; };
    pathways(lines, B, A, ctx, who, depth, spineX);
    return {
      seat, hub: A.hub, label: Array.from(tip, (t, k) => t || A.hub[k].clone()), dots, glow, lines, ink: [1, 1, 1], even: 58, glass: (u) => glassMeshes(B, A, rgb, u),
      fit: { w: 58, h: 88 }, cam: { theta: Math.PI / 2 + 0.42, phi: 1.5, target: [0, 0.5, 0] }, turn: 0.5, sway: [0.28, 2, 40], from: V(0, 24, 0), reach: 62,
      links: { rest: 1.7, idle: 'share', share: 1, only: (a, b) => a.pos.y > 11.5 && b.pos.y > 11.5 && a.pos.distanceTo(b.pos) < 4.5, far: 0.35 }, size: 1.1, heart: B.heart.clone(), deep: 11, close: 46,
      facing: (p) => (p.y > 11.5 ? p.clone().sub(B.heart).normalize() : null),
      bend: (a, b, mid) => { // through the inside of the brain, or down the spine
        const up = [a, b].filter((n) => n.pos.y > 11.5).length;
        if (up === 2) return mid.lerp(B.heart, 0.3);
        return spineX(up ? Math.max(Math.min(a.pos.y, b.pos.y) + 5, 2) : Math.max(a.pos.y, b.pos.y) + 1.5);
      },
      colour: (n) => mix(rgb(n.group), WHITE, isTalk(n) ? 0.22 : 0.5),
    };
  },

  // ---------------------------------------------------------- a dome of fibres with long strands
  strands(ctx) {
    const { groups, counts, rgb } = ctx, K = groups.length, rnd = random(23), TAU = Math.PI * 2;
    const dots = new Cloud(), glow = new Cloud(), seat = new Map();
    const R = 20, H = 17, Y = 12, SPAN = Math.PI / 2 * 1.1;
    const dome = (a, u, k = 1) => { const q = u * SPAN, r = R * k * Math.sin(q) * (1 + 0.028 * u ** 5 * Math.cos(a * 24)); return V(Math.cos(a) * r, Y + H * k * Math.cos(q), Math.sin(a) * r); };
    const BLUE = [0.42, 0.56, 1], VIOLET = [0.72, 0.5, 1], ROSE = [1, 0.4, 0.5], AMBER = [1, 0.74, 0.42];
    const live = filled(counts), want = counts.map((c, k) => (live[k] ? 3 + Math.sqrt(c) : 0)), total = want.reduce((a, b) => a + b, 0) || 1;
    let a0 = 0; const wedge = want.map((w) => { const s = (w / total) * TAU, q = [a0, a0 + s]; a0 += s; return q; });
    const topicAt = (a) => { a = ((a % TAU) + TAU) % TAU; const i = wedge.findIndex((w) => a >= w[0] && a < w[1]); return i < 0 ? K - 1 : i; };

    for (let m = 0; m < 84; m++) { // fibres from the crown to the rim
      const a = (m / 84) * TAU, k = topicAt(a), id = (m * 0.618) % 1, wob = rnd() * 6;
      for (let s = 0; s < 1; s += 0.0072 * (0.8 + 0.4 * rnd())) {
        const u = 0.05 + 0.95 * s, q = a + 0.035 * Math.sin(s * 9 + wob), c = mix(mix(VIOLET, BLUE, ease(0.1, 0.9, u)), rgb(k), 0.38);
        dots.add(dome(q, u), rnd() < 0.1 ? WHITE : c, { tone: 0.45 + 0.6 * ease(0.4, 1, u) + 0.25 * rnd(), g: k, seed: rnd(), size: 0.11, s: s * 32, path: id });
      }
    }
    for (let j = 1; j <= 11; j++) { const u = j / 11.4, n = Math.round(440 * Math.sin(u * SPAN)); for (let i = 0; i < n; i++) { const a = (i / n) * TAU; dots.add(dome(a, u + 0.006 * Math.sin(a * 11 + j)), mix(BLUE, rgb(topicAt(a)), 0.4), { tone: 0.4, g: topicAt(a), seed: rnd(), size: 0.09 }); } }
    for (let i = 0; i < 6000; i++) { const a = rnd() * TAU, u = Math.acos(1 - rnd()) / SPAN; if (u <= 1) dots.add(dome(a, u, 0.985 + 0.03 * rnd()), mix(BLUE, rgb(topicAt(a)), 0.35), { tone: 0.14 + 0.22 * rnd(), g: topicAt(a), seed: rnd(), size: 0.095 }); }
    for (let i = 0; i < 1500; i++) { const a = (i / 1500) * TAU, u = 1 + 0.018 * Math.cos(a * 48) + 0.01 * bell(rnd); dots.add(dome(a, u), mix(AMBER, WHITE, rnd() * 0.5), { tone: 0.85 + 0.5 * rnd(), seed: rnd(), size: 0.13, s: i * 0.084, path: 0.2 }); }
    for (let i = 0; i < 26; i++) { // the warm heart under the dome: loops of fibre
      const a = rnd() * TAU, b = a + 1.6 + rnd() * 1.4, r1 = 4 + rnd() * 5, h1 = 8 + rnd() * 5, p = Path.curve(V(0, Y - 1, 0), V(Math.cos(a) * r1 * 1.5, Y + h1 * 0.7, Math.sin(a) * r1 * 1.5), V(Math.cos(b) * r1 * 1.5, Y + h1, Math.sin(b) * r1 * 1.5), V(Math.cos(b) * 2, Y + 1.5, Math.sin(b) * 2));
      for (let s = 0; s < p.len; s += 0.16) dots.add(p.at(s).add(V(bell(rnd) * 0.12, bell(rnd) * 0.12, bell(rnd) * 0.12)), mix(ROSE, VIOLET, rnd() * 0.5), { tone: 0.3 + 0.2 * rnd(), seed: rnd(), size: 0.1, s, path: (i * 0.37) % 1 });
    }
    for (let i = 0; i < 5; i++) for (const side of [0, Math.PI]) { // the twisted arms in the middle
      const a = (i / 5) * TAU, len = 34 + 6 * rnd();
      for (let s = 0; s < len; s += 0.075) {
        const t = s / len, tw = s * 0.36 + side + i, w = 1.5 * Math.sin(Math.PI * Math.min(1, t * 1.1 + 0.08)) + 0.15, o = 2.6 + 2.4 * t;
        dots.add(V(Math.cos(a) * o + Math.cos(tw) * w + bell(rnd) * 0.1, Y - 1 - s, Math.sin(a) * o + Math.sin(tw) * w + bell(rnd) * 0.1), mix(ROSE, VIOLET, t * 0.9), { tone: 1.05 * (1 - t) ** 0.8 + 0.08, seed: rnd(), size: 0.115, s, path: (i * 0.21) % 1 });
      }
    }
    const N = Math.max(72, K * 3), hang = Array.from({ length: K }, () => []);
    for (let i = 0; i < N; i++) { // the strands hanging from the rim
      const a = ((i + 0.5) / N) * TAU, k = topicAt(a), o = dome(a, 1), L = 20 + 22 * rnd(), q = 0.4 + rnd() * 0.6, pts = [];
      for (let j = 0; j <= 30; j++) { const t = j / 30, w = 1 - 0.2 * t * q, z = 0.9 * Math.sin(t * 5 + i * 1.7) * t; pts.push(V(o.x * w - Math.sin(a) * z, o.y - L * t, o.z * w + Math.cos(a) * z)); }
      const p = new Path(pts); p.s0 = 0; hang[k].push(p);
      for (let s = 0; s < p.len; s += 0.23) { const t = s / p.len; dots.add(p.at(s).add(V(bell(rnd) * 0.05, 0, bell(rnd) * 0.05)), mix(mix(BLUE, rgb(k), 0.45), WHITE, rnd() < 0.08 ? 0.8 : 0), { tone: 0.85 * (1 - t) ** 0.9 + 0.06, g: k, seed: rnd(), size: 0.105, s: 32 + s, path: (i * 0.618) % 1 }); }
    }
    groups.forEach((list, g) => {
      const [w0, w1] = wedge[g], m = Math.min(0.05, (w1 - w0) * 0.08), top = 1 - Math.cos(SPAN * 0.93), low = 1 - Math.cos(SPAN * 0.14);
      if (!hang[g].length) hang[g].push(hang[topicAt(w0 + (w1 - w0) / 2)][0] || hang.find((h) => h.length)[0]);
      list.filter((n) => !isTalk(n)).sort(newest).forEach((n, i) => { const x = (0.5 + i * 0.7548777) % 1, y = (0.5 + i * 0.5698403) % 1; seat.set(n, dome(w0 + m + (w1 - w0 - 2 * m) * x, Math.acos(1 - (low + (top - low) * y)) / SPAN, 1.006)); });
      const talk = list.filter(isTalk).sort(newest), places = along(hang[g], talk.length, 0.03);
      talk.forEach((n, j) => seat.set(n, places[j].p.at(places[j].s)));
    });
    glow.add(V(0, Y + 5, 0), [0.45, 0.38, 0.85], { tone: 0.09, size: 60 });
    glow.add(V(0, Y + 5, 0), [0.9, 0.3, 0.4], { tone: 0.05, size: 26 });
    const mid = (g, u, k) => dome((wedge[g][0] + wedge[g][1]) / 2, u, k);
    return {
      seat, hub: groups.map((_, g) => mid(g, 0.7, 1)), label: groups.map((_, g) => mid(g, g % 2 ? 0.9 : 0.62, 1.12)), dots, glow,
      fit: { w: 56, h: 77 }, cam: { theta: 1.2, phi: 1.4, target: [0, -3.6, 0] }, spin: 0.03, sway: [1.5, Y - 1, 34], from: V(0, Y + H, 0), reach: 66,
      links: { rest: 0.26, idle: 'strong', each: 2, only: (a, b) => a.group === b.group && a.pos.distanceTo(b.pos) < 15, far: 0.1 }, size: 1, heart: V(0, Y, 0), deep: 20, close: 44, ring: true,
      facing: (p) => V(p.x, Math.max(0, p.y - Y) * 0.8, p.z).normalize(),
      bend: (a, b, mid) => mid.lerp(V(0, Math.max(mid.y + 3, Y), 0), 0.45),
      colour: (n) => mix(rgb(n.group), WHITE, 0.28),
    };
  },

  // ---------------------------------------------------------- nerve cells joined by fibre
  fibres(ctx) {
    const { groups, counts, links, nodes } = ctx, K = groups.length, rnd = random(37);
    const dots = new Cloud(), glow = new Cloud(), lines = new Lines(), seat = new Map();
    const live = filled(counts), order = [...counts.keys()].filter((k) => live[k]).sort((a, b) => counts[b] - counts[a]), hub = Array.from({ length: K }, () => V());
    const spread = THREE.MathUtils.clamp(Math.sqrt(order.length / 9), 0.6, 1.7), [X, Y] = ctx.tall ? [18, 33] : [31, 19]; // on a phone it stands upright
    order.forEach((k, i) => { // the biggest topic near the middle, the rest wherever there is most room
      let best = null, bd = -1;
      for (let t = 0; t < 60; t++) { const p = i ? V((rnd() * 2 - 1) * X * spread, (rnd() * 2 - 1) * Y * spread, (rnd() * 2 - 1) * 8) : V(-2, 1, 0), d = i ? Math.min(...order.slice(0, i).map((o) => hub[o].distanceTo(p))) - 0.22 * p.length() : 0; if (d > bd || !best) { bd = d; best = p; } }
      hub[k] = best;
    });
    const tie = new Map(), key = (a, b) => Math.min(a, b) * 4096 + Math.max(a, b);
    for (const l of links) { const a = nodes[l.a].group, b = nodes[l.b].group; if (a !== b) tie.set(key(a, b), (tie.get(key(a, b)) || 0) + l.s); }
    const all = []; for (let a = 0; a < K; a++) for (let b = a + 1; b < K; b++) if (live[a] && live[b]) all.push({ a, b, w: tie.get(key(a, b)) || 0, d: hub[a].distanceTo(hub[b]) });
    all.sort((p, q) => p.d / (1 + Math.sqrt(p.w) * 0.35) - q.d / (1 + Math.sqrt(q.w) * 0.35));
    const root = [...Array(K).keys()], find = (x) => (root[x] === x ? x : (root[x] = find(root[x]))), edges = [], rest = [];
    for (const e of all) { const a = find(e.a), b = find(e.b); if (a !== b) { root[a] = b; edges.push(e); } else rest.push(e); }
    edges.push(...rest.filter((e) => e.w > 0).slice(0, Math.round(K * 0.45)));
    const places = Array.from({ length: K }, () => []), ways = Array.from({ length: K }, () => []);
    const rope = (pts, tone, g, id, s0 = 0) => { let s = s0; for (let i = 1; i < pts.length; i++) { const d = pts[i].distanceTo(pts[i - 1]), x = (j) => tone * Math.sin(Math.PI * Math.min(1, 0.1 + (j / (pts.length - 1)) * 0.86)) ** 0.5; lines.seg(pts[i - 1], pts[i], x(i - 1), x(i), g, s, s + d, id); s += d; } };

    edges.forEach((e, ei) => {
      const A = hub[e.a], Z = hub[e.b], L = e.d, way = Z.clone().sub(A).normalize(), up = V(-way.y, way.x, 0.25).normalize(), over = way.clone().cross(up);
      const bow = up.clone().multiplyScalar(L * (0.1 + 0.14 * rnd()) * (rnd() < 0.5 ? -1 : 1)).addScaledVector(over, L * 0.08 * (rnd() - 0.5));
      const c1 = A.clone().addScaledVector(way, L * 0.33).add(bow), c2 = Z.clone().addScaledVector(way, -L * 0.33).add(bow);
      ways[e.a].push(way.clone()); ways[e.b].push(way.clone().negate());
      const many = Math.round(70 + Math.min(110, Math.sqrt(e.w) * 13)), thick = 0.4 + Math.min(0.75, Math.sqrt(e.w) * 0.06), o = V();
      for (let f = 0; f < many; f++) {
        const r = Math.sqrt(rnd()), th = rnd() * Math.PI * 2, tw = 2 + rnd() * 1.5, w1 = rnd() * 6, w2 = 1.5 + rnd() * 2.5, fr = 0.8 + rnd() * 2.6, pts = [], n = 24;
        for (let i = 0; i <= n; i++) {
          const t = i / n, loose = (1 - t) ** 5 + t ** 5, rad = r * (thick + fr * loose * 0.75) + 0.1 * Math.sin(t * 11 * w2 + w1), q = th + t * tw;
          bez(A, c1, c2, Z, t, o); pts.push(o.clone().addScaledVector(up, Math.cos(q) * rad).addScaledVector(over, Math.sin(q) * rad));
        }
        rope(pts, (0.05 + 0.13 * rnd() ** 2) * (1.25 - 0.5 * r), -9, (ei * 0.618 + f * 0.013) % 1);
        if (f % 5 === 0) { places[e.a].push(...[3, 5, 7, 9, 11].map((i) => pts[i])); places[e.b].push(...[13, 15, 17, 19, 21].map((i) => pts[i])); }
        for (let i = 0; i < 14; i++) { const j = rnd() * n, p = pts[Math.floor(j)].clone().lerp(pts[Math.min(n, Math.floor(j) + 1)], j % 1); dots.add(p.add(V(bell(rnd) * 0.12, bell(rnd) * 0.12, bell(rnd) * 0.12)), WHITE, { tone: 0.15 + 0.75 * rnd() ** 3, seed: rnd(), size: 0.085 + 0.07 * rnd(), s: rnd() * L, path: (ei * 0.618) % 1 }); }
      }
    });
    hub.forEach((c, g) => { // each cell's own roots, splitting finer and finer
      if (!live[g]) return;
      const roots = 5 + Math.min(4, Math.round(Math.sqrt(counts[g]) / 5)), far = 5.5 + Math.min(6, Math.sqrt(counts[g]) * 0.36);
      for (let r = 0; r < roots; r++) {
        let dir = null, bd = -9;
        for (let t = 0; t < 14; t++) { const d = V(bell(rnd), bell(rnd), bell(rnd) * 0.5).normalize(), q = -Math.max(-1, ...ways[g].map((w) => w.dot(d))); if (q > bd) { bd = q; dir = d; } }
        ways[g].push(dir);
        const split = (d, a) => d.clone().add(V(bell(rnd) * a, bell(rnd) * a, bell(rnd) * a * 0.7)).normalize();
        const twigs = []; for (let i = 0; i < 3; i++) { const d1 = split(dir, 0.55); for (let j = 0; j < 3; j++) twigs.push([d1, split(d1, 0.8)]); }
        for (let f = 0; f < 30; f++) {
          const [d1, d2] = twigs[f % 9], len = far * (0.75 + 0.4 * rnd()), a = c.clone().addScaledVector(split(dir, 0.5), 0.7), b = c.clone().addScaledVector(dir, len * 0.42), m = b.clone().addScaledVector(d1, len * 0.36), e = m.clone().addScaledVector(d2, len * (0.22 + 0.3 * rnd())), j = 0.12 + 0.2 * rnd(), pts = [];
          for (let i = 0; i <= 18; i++) { const t = i / 18; pts.push(bez(a, b.clone().addScaledVector(d1, -0.2), m, e, t, V()).add(V(Math.sin(t * 13 + f) * j * t, Math.cos(t * 11 + f * 2) * j * t, Math.sin(t * 9 + f * 3) * j * t))); }
          rope(pts, 0.06 + 0.12 * rnd(), g, (r * 0.31 + f * 0.017) % 1);
          places[g].push(...[5, 8, 11, 14, 17].map((i) => pts[i]));
          for (let i = 0; i < 9; i++) dots.add(pts[3 + Math.floor(rnd() * 16)].clone().add(V(bell(rnd) * 0.16, bell(rnd) * 0.16, bell(rnd) * 0.16)), WHITE, { tone: 0.14 + 0.6 * rnd() ** 2, g, seed: rnd(), size: 0.08 + 0.06 * rnd() });
        }
      }
      const rad = 0.75 + Math.min(1, Math.sqrt(counts[g]) * 0.05), n = Math.round(620 * rad * rad);
      for (let i = 0; i < n; i++) { const y = 1 - (2 * (i + 0.5)) / n, q = Math.sqrt(1 - y * y), d = V(Math.cos(i * GOLD) * q, y, Math.sin(i * GOLD) * q); dots.add(c.clone().addScaledVector(d, rad), WHITE, { tone: 1.5, g, seed: rnd(), size: 0.12, n: d }); }
      glow.add(c, [0.75, 0.8, 0.9], { tone: 0.3, g, size: rad * 11 });
      const list = groups[g].slice().sort(newest), P = places[g], step = P.length / Math.max(1, list.length);
      P.sort((p, q) => p.distanceToSquared(c) - q.distanceToSquared(c));
      list.forEach((n, i) => seat.set(n, (P[Math.floor((i + 0.5) * step) % P.length]).clone().add(V(bell(rnd) * 0.25, bell(rnd) * 0.25, bell(rnd) * 0.25))));
    });
    for (let i = 0; i < 1300; i++) dots.add(V(bell(rnd) * (X - 1) * spread, bell(rnd) * (Y + 1) * spread, bell(rnd) * 14), WHITE, { tone: 0.05 + 0.3 * rnd() ** 4, seed: rnd(), size: 0.08 + 0.3 * rnd() ** 5 });
    return {
      seat, hub, label: hub.map((h, g) => h.clone().add(V(0, 1.6 + Math.sqrt(counts[g]) * 0.05, 0))), dots, glow, lines,
      fit: ctx.tall ? { w: 42 * spread + 6, h: 74 * spread + 10 } : { w: 70 * spread + 12, h: 46 * spread + 10 }, cam: { theta: Math.PI / 2 - 0.18, phi: 1.47, target: [0, 0, 0] }, turn: 0.32, sway: [0, 0, 1], from: hub[order[0]] || V(), reach: 46 * spread,
      links: { rest: 0.22, idle: 'strong', each: 3, only: (a, b) => a.group === b.group, far: 0.3 }, size: 1.5, heart: V(), deep: 22, close: 32,
      bend: (a, b, mid) => mid.lerp(hub[a.group].clone().add(hub[b.group]).multiplyScalar(0.5), 0.7),
      colour: (n) => mix(ctx.kind(n), WHITE, 0.12),
    };
  },

  // ---------------------------------------------------------- packed clusters in a ring
  clusters(ctx) {
    const { groups, counts, rgb, degree } = ctx, K = groups.length, rnd = random(41);
    const dots = new Cloud(), glow = new Cloud(), seat = new Map();
    const alone = groups.map((l) => l.filter((n) => !degree(n))), inner = groups.map((l) => l.filter((n) => degree(n)));
    const live = filled(counts), r = inner.map((l) => 0.9 + 0.62 * Math.sqrt(l.length)), c = Array.from({ length: K }, () => V()), order = [...r.keys()].filter((k) => live[k]).sort((a, b) => r[b] - r[a]);
    order.forEach((k, i) => { // pack them as close to the middle as they fit, biggest first
      for (let q = 0; ; q += 0.11) { const d = i ? 0.42 * q : 0, p = V(Math.cos(q + 2.6) * d, Math.sin(q + 2.6) * d * 0.96, 0); if (order.slice(0, i).every((o) => c[o].distanceTo(p) > r[o] + r[k] + 1.5)) { c[k] = p; break; } }
    });
    let mx = 0, my = 0, w = 0; order.forEach((k) => { const a = r[k] ** 2; mx += c[k].x * a; my += c[k].y * a; w += a; });
    c.forEach((p) => p.sub(V(mx / w, my / w, 0)));
    const E = Math.max(8, ...c.map((p, k) => (live[k] ? p.length() + r[k] : 0))) + 3;
    groups.forEach((_, g) => {
      if (!live[g]) return;
      const o = c[g], R = r[g], n = inner[g].length, col = rgb(g);
      inner[g].sort(newest).forEach((m, i) => { const a = i * GOLD, d = R * 0.94 * Math.sqrt((i + 0.5) / n); seat.set(m, V(o.x + Math.cos(a) * d, o.y + Math.sin(a) * d, 0.2 + 0.6 * rnd())); });
      for (let i = 0; i < 12 + n * 0.22; i++) { const a = rnd() * 6.283, d = R * 1.02 * Math.sqrt(rnd()); glow.add(V(o.x + Math.cos(a) * d, o.y + Math.sin(a) * d, -0.5), rnd() < 0.25 ? mix(col, rgb((g + 1) % K), 0.5) : col, { tone: 0.07 + 0.13 * rnd(), g, seed: rnd(), size: 1.4 + R * 0.4 * rnd() }); }
      const fine = Math.round(70 * R + 8 * n); // a dusting between and around the entries
      for (let i = 0; i < fine; i++) { const a = rnd() * 6.283, out = rnd() < 0.25, d = out ? R * (1 + 0.3 * rnd() ** 2) : R * Math.sqrt(rnd()); dots.add(V(o.x + Math.cos(a) * d, o.y + Math.sin(a) * d, 0), mix(col, WHITE, rnd() < 0.12 ? 0.8 : 0.08), { tone: (out ? 0.32 : 0.5) * (0.4 + rnd()), g, seed: rnd(), size: 0.11 }); }
    });
    const share = counts.reduce((t, n, k) => t + (live[k] ? n + 6 : 0), 0); let a0 = Math.PI * 0.6; // the ring, one arc per topic
    const ring = (a, row) => V(Math.cos(a) * (E + 0.62 * row), Math.sin(a) * (E + 0.62 * row), 0);
    groups.forEach((_, g) => {
      if (!live[g]) return;
      const span = ((counts[g] + 6) / share) * Math.PI * 2, n = Math.floor((span * 0.94 * E) / 0.56);
      const spots = [];
      for (let row = 0; row < 5; row++) for (let i = 0; i < n; i++) { const a = a0 + span * (0.03 + 0.94 * ((i + (row % 2) * 0.5) / n)); if (row > 1.5 + 3 * Math.sin((i / n) * Math.PI)) continue; spots.push([a, row]); }
      const keep = new Set(alone[g].map((_, i) => Math.floor(((i + 0.5) / alone[g].length) * spots.length)));
      const free = [...keep]; alone[g].forEach((m, i) => seat.set(m, ring(...spots[free[i % free.length]]).setZ(0.2)));
      spots.forEach(([a, row], i) => { if (!keep.has(i)) dots.add(ring(a, row), mix(rgb(g), WHITE, 0.15), { tone: 0.6 + 0.45 * rnd(), g, seed: rnd(), size: 0.17, s: a * E, path: 0.5 }); });
      a0 += span;
    });
    return {
      seat, hub: c, label: c.map((p, g) => V(p.x, p.y + r[g] + 0.7, 0)), dots, glow, flat: true,
      fit: { w: (E + 4) * 2, h: (E + 4) * 2 }, cam: { theta: Math.PI / 2, phi: Math.PI / 2 - 0.015, target: [0, 0, 0] }, turn: 0.03, sway: [0, 0, 1], from: V(), reach: E + 3,
      links: { rest: 0.14, idle: 'share', share: 0.14, far: 1 }, size: 1.3, heart: V(), close: r.map((q) => Math.max(14, q * 2.6)),
      bend: (a, b, mid, len, seed) => (a.group === b.group ? mid.add(V(-(b.pos.y - a.pos.y), b.pos.x - a.pos.x, 0).multiplyScalar(0.18 * (seed > 0.5 ? 1 : -1))) : mid.multiplyScalar(0.45)),
      colour: (n) => mix(rgb(n.group), WHITE, 0.1),
    };
  },

  // ---------------------------------------------------------- bursts around a dense core
  bursts(ctx) {
    const { groups, counts, nodes, rgb, of } = ctx, K = groups.length, rnd = random(53);
    const dots = new Cloud(), glow = new Cloud(), lines = new Lines(), seat = new Map();
    const used = new Set(), near = (n) => (of.get(n.idx) || []).map((l) => nodes[l.a === n.idx ? l.b : l.a]).filter((m) => !used.has(m));
    const found = [];
    for (const n of (ctx.list || nodes).slice().sort((a, b) => (of.get(b.idx)?.length || 0) - (of.get(a.idx)?.length || 0))) {
      if (found.length >= 30 || used.has(n)) continue;
      const first = near(n); if (first.length < 3) continue;
      used.add(n); const kids = [];
      for (const m of first) { used.add(m); kids.push([m, n]); }
      for (const m of first) for (const q of near(m)) { if (kids.length >= 26) break; if (q.group !== n.group && rnd() < 0.5) continue; used.add(q); kids.push([q, m]); }
      found.push({ n, kids });
    }
    const R = 11 + 0.5 * Math.sqrt(nodes.length) * 0.72, OUT = R * 1.62;
    found.sort((a, b) => a.n.group - b.n.group);
    const heads = found.map((b, i) => { const a = (i / Math.max(1, found.length)) * Math.PI * 2 + 0.4, d = R * (i % 2 ? 1.36 : 1.14) + bell(rnd) * 0.5; return { ...b, c: V(Math.cos(a) * d, Math.sin(a) * d, bell(rnd) * 2.5), r: 0.85 + 0.42 * Math.sqrt(b.kids.length) }; });
    heads.forEach((h, hi) => {
      const col = rgb(h.n.group), id = (hi * 0.618) % 1; seat.set(h.n, h.c.clone());
      glow.add(h.c, col, { tone: 0.12, g: h.n.group, size: h.r * 4 });
      h.kids.forEach(([m, from], i) => {
        const y = 1 - (2 * (i + 0.5)) / h.kids.length, q = Math.sqrt(1 - y * y), a = i * GOLD, deep = from !== h.n ? 1 : 0.68, p = h.c.clone().add(V(Math.cos(a) * q, Math.sin(a) * q * 0.4 + y * 0.8, Math.sin(a) * q * 0.7).normalize().multiplyScalar(h.r * deep * (0.9 + 0.2 * rnd())));
        seat.set(m, p); lines.seg(h.c, p, 0.22, 0.42, h.n.group, 0, 3, id);
        for (let t = 0.25; t < 1; t += 0.16) dots.add(h.c.clone().lerp(p, t), col, { tone: 0.26, g: h.n.group, seed: rnd(), size: 0.08 });
      });
    });
    const live = filled(counts), want = counts.map((n, k) => (live[k] ? 2 + n : 0)), total = want.reduce((a, b) => a + b, 0); let a0 = 0.4; const mid = [];
    groups.forEach((list, g) => { // everything else: one swarm, each topic keeping to its own side of it
      const span = (want[g] / total) * Math.PI * 2, core = list.filter((n) => !seat.has(n)).sort(newest); mid.push(a0 + span / 2);
      core.forEach((n, i) => { const a = a0 + span * ((0.5 + i * 0.7548777) % 1), d = R * 0.97 * Math.sqrt((0.5 + i * 0.5698403) % 1) ** 1.15, z = Math.sqrt(Math.max(0, R * R - d * d)) * bell(rnd) * 0.42; seat.set(n, V(Math.cos(a) * d + bell(rnd) * 0.35, Math.sin(a) * d + bell(rnd) * 0.35, z)); });
      for (let i = 0; live[g] && i < 60 + core.length * 5; i++) { const a = a0 + span * rnd(), d = R * 1.04 * Math.sqrt(rnd()) ** 1.1; dots.add(V(Math.cos(a) * d, Math.sin(a) * d, Math.sqrt(Math.max(0, R * R - d * d)) * bell(rnd) * 0.5), mix(rgb(g), WHITE, rnd() < 0.1 ? 0.8 : 0.1), { tone: 0.22 + 0.36 * rnd(), g, seed: rnd(), size: 0.1 }); }
      a0 += span;
    });
    glow.add(V(), [0.3, 0.5, 0.85], { tone: 0.1 * Math.min(1, nodes.length / 700), size: R * 2.6 });
    const n = Math.round((OUT * Math.PI * 2) / 0.56);
    for (let row = 0; row < 5; row++) for (let i = 0; i < n; i++) { const a = ((i + (row % 2) * 0.5) / n) * Math.PI * 2, wave = 0.5 + 0.5 * Math.sin(a * 5 + 1.3); if (row > 2.2 + 2.4 * wave) continue; const d = OUT + row * 0.55; dots.add(V(Math.cos(a) * d, Math.sin(a) * d, 0), mix([0.35, 0.85, 0.85], [0.6, 0.6, 1], wave), { tone: 0.55 + 0.4 * rnd(), seed: rnd(), size: 0.16, s: a * OUT, path: 0.5 }); }
    return {
      seat, hub: mid.map((a) => V(Math.cos(a) * R * 0.6, Math.sin(a) * R * 0.6, 0)), label: mid.map((a) => V(Math.cos(a) * (OUT + 4.6), Math.sin(a) * (OUT + 3.4), 0)), dots, glow, lines, ink: [0.55, 0.62, 0.8],
      fit: { w: (OUT + 8) * 2, h: (OUT + 6) * 2 }, cam: { theta: Math.PI / 2 - 0.12, phi: 1.5, target: [0, 0, 0] }, turn: 0.26, sway: [0, 0, 1], from: V(), reach: OUT + 3,
      links: { rest: 0.14, idle: 'share', share: 0.09, far: 0.5 }, size: 1.2, heart: V(), deep: R * 0.9, close: 36,
      bend: (a, b, mid) => mid.multiplyScalar(0.72),
      colour: (m) => mix(rgb(m.group), WHITE, 0.14),
    };
  },
};

// ------------------------------------------------------------ what the map talks to
export class BrainLooks {
  constructor() { this.list = BRAIN_LOOKS; this.swayed = swayed; this.glsl = SWAY_GLSL; }

  /** Seats every entry for one look and builds its body. ctx: { nodes, groups, counts, links, of, rgb, kind } */
  plan(id, ctx) {
    if (!ctx.groups.length) ctx = { ...ctx, groups: [[]], counts: [0] }; // nothing saved yet: an empty shape
    const B = id === 'nerves' ? (this.brain ||= makeBrain(spineX(9.5))) : null;
    const p = (LOOKS[id] || LOOKS.nerves)({ ...ctx, degree: (n) => ctx.of.get(n.idx)?.length || 0 }, B);
    if (ctx.preview) {
      const { dots, glow, lines, glass, ...rest } = p;
      return { ...rest, id, dots: { p: dots.p, c: dots.c, l: dots.l } };
    }
    const u = sharedUniforms(); u.uFrom.value.copy(p.from); u.uReach.value = p.reach; u.uSway.value.set(...p.sway, 0);
    const body = new THREE.Group(); body.visible = false;
    if (p.lines) body.add(p.lines.mesh(u, p.ink || [0.86, 0.9, 1], p.even));
    if (p.glow) body.add(p.glow.mesh(u, true));
    body.add(p.dots.mesh(u));
    if (p.glass) { const g = p.glass(u); body.add(...g.all); body.skin = g.near; }
    body.u = u; body.shown = 0;
    body.free = () => body.traverse((o) => { o.geometry?.dispose(); o.material?.dispose(); });
    const { dots, glow, lines, glass, ...rest } = p;
    rest.dots = { p: dots.p, c: dots.c, l: dots.l }; // where the desktop's grain gathers on its way in
    rest.size *= THREE.MathUtils.clamp((700 / Math.max(1, ctx.nodes.length)) ** 0.2, 1, 1.6); // few entries: slightly larger points
    return { ...rest, id, body };
  }
}
