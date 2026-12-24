// The brain map. Several ways to look at the same brain:
//   web     — a flat linked graph: a hub per topic, chats and memories joined to it (desktop)
//   galaxy  — topic constellations circling a centre (a ray-traced black hole in the space look)
//   brain   — everything as one living shape, one region per topic; the desktop adds particle layouts (neural.js)
//   threads — a timeline: one thread per topic, every entry at its date
//   strata  — time layers, with the AIs that wrote them above
//   loop    — the idea loop: idea → try → learn, started from a seed
//   rings   — a year wheel, one ring per topic
// Two looks: 'space' (glowing stars, the original) and 'graph' (flat dots on black, the desktop default).
// Every star (and the background dust) has a position and colour in each mode and
// flies between them on the GPU, so selection, pulses and hover carry across modes.
import * as THREE from '../node_modules/three/build/three.module.js';
import { PostFX } from './post.js';
import { relate, linkMaterial, linkGeometry, ballCloud } from './links.js';

const RS = 1.6;               // event-horizon radius in world units
const DISK_IN = 2.6;          // accretion disk, in units of RS
const DISK_OUT = 10.5;
const DAY = 864e5;
const MORPH_SECONDS = 1.9;
const DUST = 4200;
const GRAINS = 52000;          // the fine particles that the planned views are made of, shared out between the entries
const HIDDEN = 20;             // a kind no key shows: what a filtered-out entry counts as

export const MODES = [
  { id: 'galaxy', label: 'Galaxy', n: '01', kicker: 'Topics in space' },
  { id: 'brain', label: 'Brain', n: '02', kicker: 'One region per topic' },
  { id: 'threads', label: 'Threads', n: '03', kicker: 'Topics over time' },
  { id: 'strata', label: 'Strata', n: '04', kicker: 'Layers by date' },
  { id: 'loop', label: 'Loop', n: '05', kicker: 'Ideas to test' },
  { id: 'rings', label: 'Rings', n: '06', kicker: 'Year wheel' },
];
// Desktop only (the phone lists MODES): a node-and-line graph of topics, chats and memories.
export const WEB_MODE = { id: 'web', label: 'Web', n: '00', kicker: 'Linked graph' };

const MODE_CFG = {
  galaxy: { cam: { theta: 0.85, phi: 1.36, radius: 92, target: [0, 0, 0] }, spin: 0.022, limited: false, hole: 1, bg: 1, dust: 1, comets: 1, size: 1 },
  brain: { cam: { theta: 0.16, phi: 1.42, radius: 60, target: [0, -0.5, 0] }, spin: 0.07, limited: false, hole: 0, bg: 0.6, dust: 0.95, comets: 0, size: 1.05 },
  threads: { cam: { theta: Math.PI / 2, phi: Math.PI / 2 - 0.03, radius: 92, target: [0, -2, 0] }, spin: 0, limited: true, hole: 0, bg: 0.32, dust: 0.45, comets: 0, size: 0.95 },
  strata: { cam: { theta: Math.PI / 2 + 0.16, phi: 1.37, radius: 96, target: [0, 1, 0] }, spin: 0, sway: 0.06, limited: true, hole: 0, bg: 0.36, dust: 0.75, comets: 0, size: 0.9 },
  loop: { cam: { theta: Math.PI / 2, phi: Math.PI / 2 - 0.03, radius: 84, target: [8, -1, 0] }, spin: 0, limited: true, hole: 0, bg: 0.34, dust: 0.7, comets: 0, size: 0.9 },
  rings: { cam: { theta: Math.PI / 2, phi: Math.PI / 2 - 0.02, radius: 101, target: [0, -0.5, 0] }, spin: 0, sway: 0.05, limited: true, hole: 0, bg: 0.3, dust: 0.8, comets: 0, size: 1.05 },
  web: { cam: { theta: Math.PI / 2, phi: Math.PI / 2 - 0.015, radius: 110, target: [0, 0, 0] }, spin: 0, sway: 0.035, limited: true, hole: 0, bg: 0, dust: 0, comets: 0, size: 1.2 },
  // the desktop's planned views (forms.js): each plan brings its own camera
  ...Object.fromEntries(['shapes', 'data'].map((id) => [id, { cam: { theta: Math.PI / 2, phi: 1.5, radius: 90, target: [0, 0, 0] }, spin: 0, limited: false, hole: 0, bg: 0.3, dust: 0, comets: 0, size: 1 }])),
};
// The "graph" look: flat black, crisp dots, grey lines, no black hole or Milky Way.
const GRAPH_DUST = { galaxy: 0.32, brain: 0.45, threads: 0.3, strata: 0.5, loop: 0.5, rings: 0.55, web: 0 };
const GREY = [0.78, 0.79, 0.82];
// The Brain's dots. Every view draws its entries and their grain with these: how big they are on the
// screen where Neural is framed (`fit`), how bright the grain is, and how far an entry leans to white.
export const DOT = { size: 0.72, fit: [58, 85], grain: 1.04, tone: 0.86, white: 0.22 };
// How strongly neural links glow at rest in each view; where time is the layout they only light up when you point.
const LINK_REST = { web: 0.26, galaxy: 0.1, brain: 0.42, threads: 0, strata: 0, loop: 0, rings: 0.06 };
// And how many of the related ones show at rest: a few clear lines read better than a haze of all of them.
// The rest are still there and light up when you point at either end.
const LINK_SHARE = { web: 0.6, galaxy: 0.5, brain: 0.14, rings: 0.4 };
// The phone's versions (the `tall` option): the galaxy is seen from higher up, so its disc fills a tall
// screen; the time views are laid out in columns and rows that fit (TALL_BOX: how big each one is).
const TALL_CFG = {
  galaxy: { cam: { theta: 0.85, phi: 0.92, radius: 92, target: [0, 0, 0] } },
  threads: { cam: { theta: Math.PI / 2, phi: Math.PI / 2 - 0.02, radius: 92, target: [0, 0, 0] } },
  strata: { cam: { theta: Math.PI / 2 + 0.1, phi: 1.44, radius: 96, target: [0, 0, 0] }, sway: 0.05 },
  loop: { cam: { theta: Math.PI / 2, phi: Math.PI / 2 - 0.02, radius: 84, target: [0, 0, 0] } },
  rings: { cam: { theta: Math.PI / 2, phi: Math.PI / 2 - 0.02, radius: 101, target: [0, 0, 0] }, sway: 0.03 },
};
// Where the time views put things: `wide` for a window, `tall` for a phone.
const GEO = {
  wide: {
    threads: { x0: -44, x1: 44, top: 15, span: 29, axis: -19, sweep: 18.5 },
    strata: { x0: -38, w: 76, y0: -17, h: 28, src: 22, srcSpan: 56 },
    loop: { C: [0, 10], R: 8, held: [19.5, 10, 5.4], grid: [29, 16.5], dead: [29, 1.2], box: [-23.5, 23.5, -22.8, -6.2], rec: [-22.5, 45, -22, 15] },
    field: [230, 130],
  },
  tall: {
    threads: { x0: -21, x1: 21, top: 29, span: 57, axis: -31, sweep: 32 },
    strata: { x0: -20.5, w: 41, y0: -32, h: 52, src: 27, srcSpan: 34 },
    loop: { C: [0, 22.5], R: 7, held: [-12.6, 4.2, 5], grid: [4.6, 9.6], dead: [4.6, -6.4], box: [-20.5, 20.5, -31.5, -12.4], rec: [-19.8, 39.6, -31, 18] },
    field: [130, 230],
  },
};
const TALL_BOX = { threads: [46, 73], strata: [47, 70], loop: [46, 66] };
const WIDE_ASPECT = { threads: 1.5, strata: 1.45, loop: 1.3 }; // the aspect each flat view was framed for

// One colour per topic, spread around the wheel by the golden angle (used by Rings, the charts and tables).
export function topicRGB(i) {
  const h = ((i * 0.6180339887) + 0.04) % 1;
  return hslRGB(h, 0.72, 0.64);
}
export function topicHex(i) {
  return '#' + topicRGB(i).map((v) => Math.round(Math.min(1, Math.max(0, v)) * 255).toString(16).padStart(2, '0')).join('');
}
// the same colours, stronger: for the Brain view, where fine points of light carry them
export const vividRGB = (i) => hslRGB(((i * 0.6180339887) + 0.04) % 1, 0.92, 0.6);
// a month's colour on the wheel: January red round to December violet
export const monthRGB = (t) => spectral((new Date(t).getMonth() + 0.5) / 12, 0.66);

// The kinds of entry, one colour each. A fixed categorical order, checked for colour-blind
// separation and contrast on a black background.
export const KINDS = [
  { id: 'conversation', label: 'chats', color: '#338ced' },
  { id: 'idea', label: 'ideas', color: '#e76624' },
  { id: 'fact', label: 'facts', color: '#00a888' },
  { id: 'note', label: 'notes', color: '#d28e05' },
  { id: 'question', label: 'questions', color: '#e24d8b' },
  { id: 'decision', label: 'decisions', color: '#0aac23' },
  { id: 'plan', label: 'plans', color: '#9887ef' },
  { id: 'dead_end', label: 'dead ends', color: '#eb6263' },
];
const KIND_INDEX = Object.fromEntries(KINDS.map((k, i) => [k.id, i]));

export function kindKey(kind, item) {
  if (kind === 'chat') return 'conversation';
  if (kind === 'note') return 'note';
  switch (item?.kind) {
    case 'idea': return 'idea';
    case 'question': return 'question';
    case 'decision': return 'decision';
    case 'plan': case 'project': case 'result': return 'plan';
    case 'dead_end': return 'dead_end';
    default: return 'fact';
  }
}

export const SOURCES = {
  you: { label: 'You', color: '#f3d3a0' },
  claude: { label: 'Claude', color: '#ff9f6b' },
  openai: { label: 'ChatGPT', color: '#8ff0c9' },
  gemini: { label: 'Gemini', color: '#91b6ff' },
  apps: { label: 'Other apps', color: '#c9c9d6' },
};
const SOURCE_ORDER = ['you', 'claude', 'openai', 'gemini', 'apps'];
const PROVIDER_COLOR = { claude: [1.0, 0.64, 0.42], openai: [0.6, 0.95, 0.8], gemini: [0.58, 0.74, 1.0] };
const SEED_COLOR = { untested: [1, 0.42, 0.82], testing: [1, 0.85, 0.5], held: [0.45, 1, 0.8], dead_end: [0.5, 0.5, 0.56] };

// ------------------------------------------------------------ small utils
function hashStr(s) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function gauss(r) {
  const u = Math.max(1e-6, r()), v = r();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}
function randDir(r) {
  const z = r() * 2 - 1, a = r() * Math.PI * 2, s = Math.sqrt(1 - z * z);
  return new THREE.Vector3(Math.cos(a) * s, z, Math.sin(a) * s);
}
// Colours are display values (the renderer outputs them untouched), so no colour management here.
function hexRGB(hex) {
  const n = parseInt(hex.slice(1), 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}
function hslRGB(h, s, l) {
  const k = (n) => (n + h * 12) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  return [f(0), f(8), f(4)];
}
const spectral = (t, l = 0.6) => hslRGB(Math.min(Math.max(t, 0), 1) * 0.8, 0.92, l); // red → violet
const scale3 = (c, k) => [c[0] * k, c[1] * k, c[2] * k];
export const KIND_RGB = KINDS.map((k) => hexRGB(k.color));
const SOURCE_RGB = Object.fromEntries(Object.entries(SOURCES).map(([k, v]) => [k, hexRGB(v.color)]));

// Calendar units for axes and strata layers.
const UNITS = [
  {
    id: '3h', approx: 3 * 3600e3,
    floor: (t) => { const d = new Date(t); d.setMinutes(0, 0, 0); d.setHours(d.getHours() - (d.getHours() % 3)); return +d; },
    next: (t) => t + 3 * 3600e3,
    fmt: (t) => new Date(t).toLocaleTimeString([], { hour: 'numeric' }),
  },
  {
    id: 'day', approx: DAY,
    floor: (t) => { const d = new Date(t); d.setHours(0, 0, 0, 0); return +d; },
    next: (t) => { const d = new Date(t); d.setDate(d.getDate() + 1); return +d; },
    fmt: (t) => new Date(t).toLocaleDateString([], { month: 'short', day: 'numeric' }),
  },
  {
    id: 'week', approx: 7 * DAY,
    floor: (t) => { const d = new Date(t); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return +d; },
    next: (t) => { const d = new Date(t); d.setDate(d.getDate() + 7); return +d; },
    fmt: (t) => new Date(t).toLocaleDateString([], { month: 'short', day: 'numeric' }),
  },
  {
    id: 'month', approx: 30.44 * DAY,
    floor: (t) => { const d = new Date(t); return +new Date(d.getFullYear(), d.getMonth(), 1); },
    next: (t) => { const d = new Date(t); return +new Date(d.getFullYear(), d.getMonth() + 1, 1); },
    fmt: (t) => new Date(t).toLocaleDateString([], { month: 'short', year: 'numeric' }),
  },
  {
    id: 'quarter', approx: 91.3 * DAY,
    floor: (t) => { const d = new Date(t); return +new Date(d.getFullYear(), Math.floor(d.getMonth() / 3) * 3, 1); },
    next: (t) => { const d = new Date(t); return +new Date(d.getFullYear(), d.getMonth() + 3, 1); },
    fmt: (t) => { const d = new Date(t); return `Q${Math.floor(d.getMonth() / 3) + 1} ${d.getFullYear()}`; },
  },
  {
    id: 'year', approx: 365.25 * DAY,
    floor: (t) => +new Date(new Date(t).getFullYear(), 0, 1),
    next: (t) => +new Date(new Date(t).getFullYear() + 1, 0, 1),
    fmt: (t) => String(new Date(t).getFullYear()),
  },
];
const pickUnit = (span, maxCount) => UNITS.find((u) => span / u.approx <= maxCount) || UNITS[UNITS.length - 1];
function boundaries(t0, t1, unit) {
  const out = [];
  let t = unit.floor(t0);
  while (t <= t1 && out.length < 500) { out.push(t); t = unit.next(t); }
  return out;
}

// Cluster "slots" for the galaxy: two shells, ordered so consecutive clusters land far apart.
function makeSlots() {
  const shell = (n, R, flat, phase) => {
    const pts = [];
    const ga = Math.PI * (3 - Math.sqrt(5));
    for (let i = 0; i < n; i++) {
      const y = 1 - ((i + 0.5) / n) * 2;
      const r = Math.sqrt(1 - y * y);
      const t = i * ga + phase;
      pts.push(new THREE.Vector3(Math.cos(t) * r * R, y * R * flat, Math.sin(t) * r * R));
    }
    return pts;
  };
  const order = (pts) => {
    const out = [];
    const left = pts.slice();
    left.sort((a, b) => Math.abs(a.y) - Math.abs(b.y));
    out.push(left.shift());
    while (left.length) {
      let best = 0, bestD = -1;
      left.forEach((p, i) => {
        const d = Math.min(...out.map((q) => p.distanceTo(q)));
        if (d > bestD) { bestD = d; best = i; }
      });
      out.push(left.splice(best, 1)[0]);
    }
    return out;
  };
  return [...order(shell(14, 34, 0.72, 0.4)), ...order(shell(22, 56, 0.6, 1.1))];
}
const SLOTS = makeSlots();

// ------------------------------------------------------------ brain shape
// x = left/right, y = up, z = front (+) / back (−). Two hemispheres with a medial
// fissure, a flatter underside, gentle gyri, a cerebellum and a brain stem.
const HEMI = { rx: 8.6, ry: 11.4, rz: 17.4, cx: 7.6, cy: 2.2 };
function cortex(dir, side, depth = 0) {
  const out = dir.x * side;                      // > 0 points away from the midline
  const lx = out < 0 ? out * HEMI.rx * 0.8 : out * HEMI.rx;   // flatter inner face, narrow fissure
  let y = dir.y * HEMI.ry;
  const z = dir.z * HEMI.rz;
  if (y < -6) y = -6 + (y + 6) * 0.45;           // flatter underside
  const temporal = Math.max(0, 1 - Math.abs(z - 2) / 9) * Math.max(0, 1 - Math.abs(y + 3) / 5);
  const gyri = Math.sin(dir.x * 11 + dir.y * 9 + dir.z * 3) * Math.cos(dir.z * 13 - dir.y * 6) * 0.5;
  const k = (1 + gyri * 0.07) * (1 - depth * 0.6);
  return new THREE.Vector3(
    side * (HEMI.cx + (lx + (lx > 0 ? temporal * 1.3 : 0)) * k),
    HEMI.cy + y * k,
    z * k,
  );
}
function cerebellum(r) {
  const d = randDir(r);
  return new THREE.Vector3(d.x * 9.6, -8.4 + d.y * 4.1 + Math.sin(d.z * 16 + d.x * 4) * 0.35, -12.6 + d.z * 5.4);
}
function brainStem(r) {
  const a = r() * Math.PI * 2, h = r();
  return new THREE.Vector3(Math.cos(a) * 1.9 * (1 - h * 0.25), -9.2 - h * 8.5, -6.4 + Math.sin(a) * 1.9 + h * 1.6);
}
// One region per cluster, alternating hemispheres, spread over the outer cortex.
function brainRegions(n) {
  const out = [];
  const ga = Math.PI * (3 - Math.sqrt(5));
  const per = Math.max(1, Math.ceil(n / 2));
  for (let i = 0; i < n; i++) {
    const side = i % 2 === 0 ? -1 : 1;
    const k = Math.floor(i / 2);
    const y = 0.78 - 1.2 * ((k + 0.5) / per);
    const r = Math.sqrt(Math.max(0, 1 - y * y));
    const a = k * ga * 1.3 + 0.9;
    const lateral = new THREE.Vector3(0.35 + Math.abs(Math.cos(a)) * 0.65 * r, y, Math.sin(a) * r).normalize();
    out.push({ side, lateral });
  }
  return out;
}
const toWorld = (lateral, side) => new THREE.Vector3(lateral.x * side, lateral.y, lateral.z);

// ------------------------------------------------------------ shaders
const QUAD_VERT = /* glsl */`
varying vec2 vUv;
void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;

// The black hole, ray traced per pixel. Light paths follow the exact Schwarzschild photon orbit
// equation u'' + u = 1.5 u^2 (u = 1/r, r in horizon radii), integrated with RK4 in the ray's own
// orbital plane, so the shadow, the lensed far side of the disk and the thin photon ring are all
// where they really are. The disk is crossed where the orbit plane meets it (up to 4 images); its
// texture is shaded afterwards with the pixel's true footprint, so fine detail never shimmers.
// Everything is linear light; post.js does bloom and tone mapping.
const HOLE_FRAG = /* glsl */`
precision highp float;
varying vec2 vUv;
uniform vec3 uCamPos;
uniform mat4 uInvProj;
uniform mat4 uCamWorld;
uniform float uTime;
uniform float uCenterDepth;
uniform float uHole;
uniform float uBg;
uniform float uPix;
uniform float uScale;

#define PI 3.14159265359
const float R_IN = ${DISK_IN.toFixed(3)};
const float R_OUT = ${DISK_OUT.toFixed(3)};
const float RS_WORLD = ${RS.toFixed(3)};
const int MAX_STEPS = 260;
const int MAX_HITS = 4;

// ---------------------------------------------------------------- noise
float hash13(vec3 p) { p = fract(p * .1031); p += dot(p, p.zyx + 31.32); return fract((p.x + p.y) * p.z); }
vec3 hash33(vec3 p) { p = fract(p * vec3(.1031, .1030, .0973)); p += dot(p, p.yxz + 33.33); return fract((p.xxy + p.yxx) * p.zyx); }

// 3D simplex noise, after Ashima Arts / Stefan Gustavson (MIT licence)
vec4 perm4(vec4 x) { return mod(((x * 34.) + 1.) * x, 289.); }
float snoise(vec3 v) {
  const vec2 C = vec2(1. / 6., 1. / 3.);
  vec3 i = floor(v + dot(v, C.yyy));
  vec3 x0 = v - i + dot(i, C.xxx);
  vec3 g = step(x0.yzx, x0.xyz);
  vec3 l = 1. - g;
  vec3 i1 = min(g.xyz, l.zxy);
  vec3 i2 = max(g.xyz, l.zxy);
  vec3 x1 = x0 - i1 + C.xxx;
  vec3 x2 = x0 - i2 + C.yyy;
  vec3 x3 = x0 - .5;
  i = mod(i, 289.);
  vec4 p = perm4(perm4(perm4(i.z + vec4(0., i1.z, i2.z, 1.)) + i.y + vec4(0., i1.y, i2.y, 1.)) + i.x + vec4(0., i1.x, i2.x, 1.));
  vec4 j = p - 49. * floor(p / 49.);
  vec4 xq = floor(j / 7.);
  vec4 yq = floor(j - 7. * xq);
  vec4 x = (xq * 2. + .5) / 7. - 1.;
  vec4 y = (yq * 2. + .5) / 7. - 1.;
  vec4 h = 1. - abs(x) - abs(y);
  vec4 b0 = vec4(x.xy, y.xy);
  vec4 b1 = vec4(x.zw, y.zw);
  vec4 s0 = floor(b0) * 2. + 1.;
  vec4 s1 = floor(b1) * 2. + 1.;
  vec4 sh = -step(h, vec4(0.));
  vec4 a0 = b0.xzyw + s0.xzyw * sh.xxyy;
  vec4 a1 = b1.xzyw + s1.xzyw * sh.zzww;
  vec3 g0 = vec3(a0.xy, h.x), g1 = vec3(a0.zw, h.y), g2 = vec3(a1.xy, h.z), g3 = vec3(a1.zw, h.w);
  vec4 nr = 1.79284291400159 - .85373472095314 * vec4(dot(g0, g0), dot(g1, g1), dot(g2, g2), dot(g3, g3));
  g0 *= nr.x; g1 *= nr.y; g2 *= nr.z; g3 *= nr.w;
  vec4 m = max(.6 - vec4(dot(x0, x0), dot(x1, x1), dot(x2, x2), dot(x3, x3)), 0.);
  m = m * m;
  return 42. * dot(m * m, vec4(dot(g0, x0), dot(g1, x1), dot(g2, x2), dot(g3, x3)));
}

// fbm whose octaves fade out once they're finer than the pixel (lod = octaves still resolved)
float fbm(vec3 p, int oct, float lod) {
  float s = 0., a = .5, norm = 0.;
  for (int i = 0; i < 6; i++) {
    if (i >= oct) break;
    float w = clamp(lod - float(i), 0., 1.);
    if (w > 0.) s += a * w * snoise(p);
    norm += a;
    p = p * 2.03 + vec3(11.3, 7.7, 5.1);
    a *= .5;
  }
  return s / norm;
}

// ---------------------------------------------------------------- sky
const vec3 MW_N = vec3(.5547, .7428, -.3753); // Milky Way plane normal, tilted across the disk

vec3 starTint(float h) {
  vec3 c = mix(vec3(1., .58, .32), vec3(1., .9, .78), smoothstep(0., .3, h));
  c = mix(c, vec3(.95, .97, 1.), smoothstep(.3, .7, h));
  return mix(c, vec3(.68, .78, 1.), smoothstep(.72, 1., h));
}

// One layer of point stars. Stars are unresolved, so each is drawn as a point in *screen* space: the
// offset to the star is mapped back through this pixel's lensing Jacobian (jx, jy = change of the
// sky direction per pixel; Gi = inverse of its Gram matrix), and the star brightens by the lensing
// magnification mu. Where a pixel covers a large part of a cell, the layer melts into its average glow.
vec3 starLayer(vec3 d, vec3 jx, vec3 jy, mat2 Gi, float mu, float fpA, float ring, float scale, float density, float flux) {
  float lod = max(smoothstep(.25, .6, fpA * scale), ring);
  float opx = uPix * uScale * scale;                       // one screen pixel, in cells
  float avg = density * flux * (.12 + 2.4 / 8.) * opx * opx;
  vec3 p = d * scale;
  vec3 id = floor(p);
  if (hash13(id + scale * .37) > density) return vec3(avg * lod);
  vec3 h = hash33(id + 11.7);
  vec3 sd = normalize(id + .15 + .7 * h);
  if (any(notEqual(floor(sd * scale), id))) return vec3(avg * lod);
  vec3 dl = sd - d;
  vec2 px = Gi * vec2(dot(jx, dl), dot(jy, dl));          // offset to the star, in render pixels
  float sp = .55 * uScale;                                  // star spread: ~half a screen pixel
  float m = hash13(id * 1.73 + 3.1);
  float bright = flux * (.12 + 2.4 * pow(m, 7.));
  vec3 star = starTint(fract(m * 13.37 + h.x)) * bright * mu * uScale * uScale
            * exp(-.5 * dot(px, px) / (sp * sp)) / (6.2832 * sp * sp);
  return mix(star, vec3(avg), lod);
}

vec3 sky(vec3 d, vec3 jx, vec3 jy) {
  float g00 = dot(jx, jx), g01 = dot(jx, jy), g11 = dot(jy, jy);
  float det = max(g00 * g11 - g01 * g01, 1e-24);
  mat2 Gi = mat2(g11, -g01, -g01, g00) / det;
  float area = sqrt(det);                                   // solid angle of this pixel on the sky
  float muRaw = uPix * uPix / area;                         // lensing magnification
  float mu = min(muRaw, 12.);
  float fpA = sqrt(area);
  float fp = max(sqrt(max(g00, g11)), uPix * .5);           // widest extent, for the clouds' detail
  float lat = dot(d, MW_N);
  float band = exp(-lat * lat * 40.);
  float halo = exp(-lat * lat * 7.);
  float lodN = log2(.16 / max(fp, 1e-6));
  vec3 col = vec3(0.);
  if (halo > .01) { // the band's clouds and dust lanes, only where the band is
    float n = fbm(d * 3.1 + vec3(3.7, 1.3, 8.1), 5, lodN) * 2.;
    float clouds = smoothstep(-.6, .8, n);
    col = vec3(1., .8, .6) * band * (.15 + clouds) * .0085
        + vec3(.75, .8, 1.) * halo * (.3 + .7 * clouds) * .0018;
    if (band > .02) {
      float lane = fbm(d * 7.3 + vec3(n * .4, 0., 0.), 4, lodN - 1.) * 2.;
      col *= 1. - .8 * smoothstep(-.1, .5, lane) * band;
    }
  }
  float w = fbm(d * 1.6 + vec3(9.2, 4.1, 2.7), 3, lodN + 1.) * 2.;
  col += vec3(.5, .52, .62) * pow(max(w, 0.), 2.5) * .0012;
  // past ~6x magnification, star images crowd onto the Einstein ring and blend into its glow
  float ring = smoothstep(5., 16., muRaw);
  col += starLayer(d, jx, jy, Gi, mu, fpA, ring, 36., .2, 2.2);
  col += starLayer(d, jx, jy, Gi, mu, fpA, ring, 88., .16, .42);
  col += starLayer(d, jx, jy, Gi, mu, fpA, ring, 205., .1, .13);
  col += starLayer(d, jx, jy, Gi, mu, fpA, ring, 470., .5 * (.1 + band), .06);
  return col;
}

// ---------------------------------------------------------------- accretion disk
// observed temperature (1 = inner edge, at rest) to colour, linear
vec3 diskColor(float T) {
  vec3 c = vec3(.2, .04, .008);
  c = mix(c, vec3(.92, .25, .05), smoothstep(.16, .4, T));
  c = mix(c, vec3(1., .56, .22), smoothstep(.36, .66, T));
  c = mix(c, vec3(1., .82, .58), smoothstep(.62, 1.02, T));
  return mix(c, vec3(.88, .93, 1.), smoothstep(1.15, 1.9, T));
}

// clumps, orbit-long streaks and fine filaments, each faded by the pixel footprint fp (in Rs)
float diskPattern(float ang, float r, float fp, float seed) {
  vec2 cs = vec2(cos(ang), sin(ang));
  float big = fbm(vec3(cs * 1.5, r * .7) + seed, 4, log2(.9 / fp)) * 2.;
  float str = fbm(vec3(cs * 2.4, r * 6.2) + vec3(seed * 1.31) + big * .45, 5, log2(.15 / fp)) * 2.;
  float lodF = log2(.05 / fp);
  float fil = fbm(vec3(cs * 3.6, r * 18.) + vec3(seed * .77) + str * .3, 3, lodF) * 2.;
  float ridge = 1. - abs(fil);
  ridge = mix(.4, ridge * ridge * ridge, clamp(lodF, 0., 1.));
  float b = clamp(.5 + .5 * big, 0., 1.);
  float s = clamp(.5 + .5 * str, 0., 1.);
  return (.3 + 1.6 * b * b) * (.3 + 1.4 * s * s) + .55 * ridge * s;
}

// The disk turns differentially (inner gas faster). Two pattern layers each wind up for one period
// and cross-fade, so the texture flows forever without winding into ever-finer grooves.
float diskDensity(vec2 xz, float r, float fp) {
  float phi = atan(xz.y, xz.x);
  float om = 1.7 / (r * sqrt(r));
  const float P = 14.;
  float t = uTime / P;
  float c0 = floor(t), c1 = floor(t + .5);
  float f0 = t - c0, f1 = t + .5 - c1;
  float w0 = 1. - abs(2. * f0 - 1.);
  float w1 = 1. - w0;
  float d0 = 0., d1 = 0.;
  if (w0 > .002) d0 = diskPattern(phi - om * f0 * P - c0 * 2.39996, r, fp, fract(c0 * .61803) * 89.);
  if (w1 > .002) d1 = diskPattern(phi - om * f1 * P - c1 * 2.39996, r, fp, fract(c1 * .61803 + .5) * 89.);
  const float mean = .95;
  return max(mean + ((d0 - mean) * w0 + (d1 - mean) * w1) / sqrt(w0 * w0 + w1 * w1), 0.);
}

// emitted light (premultiplied) and opacity where a ray crosses the disk.
// g = observed / emitted frequency: gravitational redshift and Doppler shift of the orbiting gas.
vec4 shadeDisk(vec2 xz, float r, float cosT, float fp, float ell) {
  float x = r / R_IN;
  float prof = smoothstep(1., 1.04, x) * (1. - smoothstep(R_OUT * .34, R_OUT * .95, r));
  if (prof <= 0.) return vec4(0.);
  float dens = diskDensity(xz, r, fp);
  float om = sqrt(.5 / (r * r * r));
  float g = clamp(sqrt(max(1. - 1.5 / r, .02)) / max(1. - om * ell, .05), .25, 3.);
  vec3 col = diskColor(1.12 * pow(x, -.62) * pow(g, .6));
  float I = 3.2 * pow(x, -2.7) * pow(g, 1.7) * (1. + 1.3 * exp(-(x - 1.) * 26.));
  float tau = (.4 + 1.1 * dens) * prof / max(cosT, .07);
  float a = 1. - exp(-tau);
  return vec4(col * I * (.2 + .8 * dens) * a, a);
}

void main() {
  vec2 ndc = vUv * 2. - 1.;
  vec4 v = uInvProj * vec4(ndc, 1., 1.);
  vec3 rd = normalize((uCamWorld * vec4(normalize(v.xyz / v.w), 0.)).xyz);

  vec4 hA[MAX_HITS];   // disk crossings: x, z, r, |cos| to the disk normal
  float hD[MAX_HITS];  // path length from the camera to each crossing
  for (int k = 0; k < MAX_HITS; k++) { hA[k] = vec4(0.); hD[k] = 1.; }
  int nh = 0;
  bool captured = false;
  float glow = 0.;
  float ell = 0.;
  vec3 dir = rd;

  if (uHole > .01) {
    vec3 ro = uCamPos / RS_WORLD;
    float r0 = max(length(ro), 1.6);
    vec3 e1 = ro / length(ro);
    float c = dot(rd, e1);
    vec3 nv = cross(e1, rd);
    float s = length(nv);
    if (s < 1e-5) {
      captured = c < 0.;
    } else {
      // orbital plane basis: e1 toward the camera, e2 along the ray's sense of motion
      vec3 n = nv / s;
      vec3 e2 = cross(n, e1);
      float u = 1. / r0;
      float lapse = sqrt(max(1. - u, 1e-4));
      float b = s / (u * lapse);            // impact parameter
      ell = b * n.y;                        // photon angular momentum about the disk axis
      float du = -u * lapse * c / s;
      float phi = 0.;
      float phiN = atan(-e1.y, e2.y);       // where the orbit plane crosses the disk plane
      if (phiN < 1e-4) phiN += PI;
      if (phiN < 1e-4) phiN += PI;
      float uEsc = 1. / max(r0 * 1.05, 45.);
      float path = 0.;
      bool done = false;
      for (int i = 0; i < MAX_STEPS; i++) {
        float h = mix(.2, .05, smoothstep(.04, .5, u));
        vec2 st = vec2(u, du);
        vec2 k1 = vec2(st.y, 1.5 * st.x * st.x - st.x);
        vec2 q = st + .5 * h * k1;
        vec2 k2 = vec2(q.y, 1.5 * q.x * q.x - q.x);
        q = st + .5 * h * k2;
        vec2 k3 = vec2(q.y, 1.5 * q.x * q.x - q.x);
        q = st + h * k3;
        vec2 k4 = vec2(q.y, 1.5 * q.x * q.x - q.x);
        vec2 sn = st + h / 6. * (k1 + 2. * k2 + 2. * k3 + k4);
        float rr = 1. / max(u, 1e-3);
        float seg = h * rr * sqrt(1. + du * du / max(u * u, 1e-6));
        if (phiN <= phi + h) {
          float t = (phiN - phi) / h;
          float t2 = t * t, t3 = t2 * t;
          float uc = (2. * t3 - 3. * t2 + 1.) * st.x + (t3 - 2. * t2 + t) * h * st.y
                   + (3. * t2 - 2. * t3) * sn.x + (t3 - t2) * h * sn.y;
          if (uc > 0. && nh < MAX_HITS) {
            float rc = 1. / uc;
            if (rc > R_IN * .98 && rc < R_OUT) {
              float duc = mix(st.y, sn.y, t);
              vec3 er = cos(phiN) * e1 + sin(phiN) * e2;
              vec3 dl = normalize(-duc * er + uc * cross(n, er));
              vec3 P = rc * er;
              hA[nh] = vec4(P.x, P.z, rc, abs(dl.y));
              hD[nh] = path + seg * t;
              nh++;
            }
          }
          phiN += PI;
        }
        float dr = rr - 1.5;
        glow += h * rr * exp(-dr * dr * 60.);   // light trapped near the photon sphere
        path += seg;
        phi += h;
        u = sn.x;
        du = sn.y;
        if (u >= 1.) { captured = true; done = true; break; }
        if (u < uEsc && du < 0.) { done = true; break; }
      }
      if (!done) captured = true;             // still circling the photon sphere
      // keep the shadow truly black: only rays that skim the photon sphere keep their glow
      if (captured) glow *= exp(-pow((b - 2.5981) / .045, 2.));
      if (!captured) {
        vec3 er = cos(phi) * e1 + sin(phi) * e2;
        dir = normalize(-du * er + max(u, 0.) * cross(n, er));
        // the small remaining bend out to infinity (weak field)
        float sA = dot(er, dir) / max(u, 1e-4);
        float al = (1. - sA / sqrt(sA * sA + b * b)) / max(b, 1e-3);
        dir = normalize(dir * cos(al) + cross(n, dir) * sin(al));
      }
    }
  }

  // pixel footprints, taken in uniform control flow
  float fp0 = max(length(dFdx(hA[0].xy)), length(dFdy(hA[0].xy)));
  float fp1 = max(length(dFdx(hA[1].xy)), length(dFdy(hA[1].xy)));
  float fp2 = max(length(dFdx(hA[2].xy)), length(dFdy(hA[2].xy)));
  float fp3 = max(length(dFdx(hA[3].xy)), length(dFdy(hA[3].xy)));
  vec3 jx = dFdx(dir), jy = dFdy(dir);       // how the (lensed) sky direction changes per pixel
  vec3 rx = dFdx(rd), ry = dFdy(rd);

  vec3 col;
  float T = 1.;
  if (uHole > .01) {
    vec3 acc = vec3(0.);
    for (int k = 0; k < MAX_HITS; k++) {
      if (k >= nh) break;
      float fd = k == 0 ? fp0 : k == 1 ? fp1 : k == 2 ? fp2 : fp3;
      float fb = uPix * hD[k] / max(hA[k].w, .12);
      vec4 dsk = shadeDisk(hA[k].xy, hA[k].z, hA[k].w, clamp(fd, fb * .5, fb * 30.), ell);
      acc += T * dsk.rgb;
      T *= 1. - dsk.a;
      if (T < .002) break;
    }
    if (!captured) acc += T * sky(dir, jx, jy);
    acc += T * vec3(1., .8, .58) * glow * .05;
    col = uHole < .99 ? mix(sky(rd, rx, ry), acc, uHole) : acc;
  } else {
    col = sky(rd, rx, ry);
  }
  gl_FragColor = vec4(col * uBg, 1.);
  gl_FragDepth = (uHole > .5 && (captured || T < .55)) ? uCenterDepth : 1.;
}`;

const STAR_VERT = /* glsl */`
attribute vec3 aFrom;
attribute vec3 aColor;
attribute vec3 aColFrom;
attribute float aSize;
attribute float aSeed;
attribute float aBorn;
attribute float aPulse;
attribute float aIdx;
attribute float aGroup;
attribute float aT;
attribute float aKind;
attribute float aLit;
attribute float aNear;      // 1 for the entry you point at and everything linked to it
uniform float uTime;
uniform float uLit;
uniform float uHush;
uniform vec2 uDepth;        // camera distance and scene radius, for shading the far side (0 = off)
uniform float uLitFloor;
uniform float uGhost;       // what is left of an entry whose kind is hidden
uniform float uPR;
uniform float uHover;
uniform float uFocus;
uniform float uMorph;
uniform float uReveal;
uniform float uKindMask;
uniform float uAlpha;
uniform float uSizeMul;
uniform float uScale;
uniform float uFlat;
uniform float uBall;       // 1 while the 3D web is up: dots on the far side of a ball fall into shade
uniform vec4 uBalls[64];   // each topic's ball: centre and radius
/*SWAY*/
varying vec3 vColor;
varying float vAlpha;
varying float vHot;
varying float vSmall;
varying float vSeed;
varying float vDetail;
float bit(float mask, float k) { return mod(floor(mask / exp2(k) + .001), 2.); }
void main() {
  // fly between layouts, staggered per star, on a gentle arc
  float m = clamp((uMorph - aSeed * .35) / .65, 0., 1.);
  float e = m * m * (3. - 2. * m);
  vec3 pos = mix(aFrom, position, e);
  pos.y += sin(e * 3.14159) * (aSeed - .5) * min(7., distance(position, aFrom) * .12);
  // new entries stream out of the centre
  float age = clamp((uTime - aBorn) / 2.6, 0., 1.);
  float be = 1. - pow(1. - age, 3.);
  pos *= be;
  float sw = (1. - be) * 4.;
  pos.xz = mat2(cos(sw), -sin(sw), sin(sw), cos(sw)) * pos.xz;
  /*MOVE*/
  vec4 mv = modelViewMatrix * vec4(pos, 1.);
  float tw = mix(.8 + .2 * sin(uTime * (.8 + aSeed * 2.2) + aSeed * 40.), 1., uFlat);
  float dtp = uTime - aPulse;
  float pulse = dtp >= 0. ? exp(-dtp * .55) : 0.;
  float hov = abs(aIdx - uHover) < .5 ? 1. : 0.;
  float dim = (uFocus >= 0. && aGroup > -5. && abs(aGroup - uFocus) > .5) ? .28 : 1.;
  // replay: entries ignite as the sweep passes their date
  float rv = 1., flash = 0.;
  if (aT >= 0.) { rv = clamp((uReveal - aT) / .012, 0., 1.); flash = rv * exp(-max(uReveal - aT, 0.) * 28.); }
  float kindOn = aKind >= 0. ? mix(uGhost, 1., bit(uKindMask, aKind)) : 1.;
  // a lit selection: chosen entries glow brighter and larger, everything else steps back
  float litK = mix(1., aLit > .75 ? 1.3 : aLit > .25 ? .6 : uLitFloor, uLit);
  float size = aSize * uSizeMul * (1. + pulse * 2.4 + hov * 1.6 + (1. - age) * 3. + flash * 2.5 + uLit * aLit * .5);
  // uPR includes supersampling; sprites under ~1.5 screen pixels are drawn as a soft dot instead
  float ps = size * uPR * 300. / -mv.z;
  float minPs = 1.5 * uScale;
  gl_PointSize = clamp(max(ps, minPs), 0., 90. * uPR);
  vSmall = clamp((minPs - ps) / (.5 * minPs), 0., 1.);
  gl_Position = projectionMatrix * mv;
  // what you point at, and what a search lit up, is never hidden behind the brain
  if (uDepth.y > 0. && max(max(hov, aNear * step(.02, uHush)), uLit * aLit) > .5) gl_Position.z = -gl_Position.w * .98;
  vSeed = aSeed;
  vDetail = smoothstep(12., 30., gl_PointSize / uScale); // too small to shade? keep the plain colour
  vHot = max(max(pulse, hov), flash);
  vec3 col = mix(aColFrom, aColor, e);
  vColor = mix(col, mix(vec3(1., .95, .82), vec3(1.), uFlat), max(vHot * mix(.5, .35, uFlat), uLit * aLit * .18));
  dim = mix(dim, aNear > .5 ? 1. : dim * .42, uHush);
  vAlpha = tw * (.4 + .6 * age) * dim * rv * kindOn * uAlpha * litK;
  if (uDepth.y > 0.) {
    float back = smoothstep(uDepth.x - uDepth.y * .25, uDepth.x + uDepth.y * .85, -mv.z) * (1. - max(vHot, aNear * uHush));
    vColor *= mix(1., .42, back);
    vAlpha *= mix(1., .6, back);
  }
  if (uBall > 0. && aGroup >= 0. && aGroup < 63.5) {
    vec4 ball = uBalls[int(aGroup + .5)];
    vec3 outward = (pos - ball.xyz) / max(ball.w, .001);
    float facing = dot(outward, normalize(cameraPosition - ball.xyz));
    float shade = mix(.3, 1.08, smoothstep(-.85, .55, facing));
    vAlpha *= mix(1., min(shade + .12, 1.), uBall);
    vColor *= mix(1., shade, uBall * (1. - vHot));
  }
}`;

// The 3D web's balls: a clear shell that only catches light along its edge, from the upper left.
const ORB_VERT = /* glsl */`
attribute vec3 aTint;
attribute float aG;
uniform float uFocus;
varying vec3 vN;
varying vec3 vV;
varying vec3 vTint;
void main() {
  vec4 mv = modelViewMatrix * instanceMatrix * vec4(position, 1.);
  vN = normalize(mat3(modelViewMatrix) * normal);
  vV = normalize(-mv.xyz);
  vTint = aTint * ((uFocus >= 0. && abs(aG - uFocus) > .5) ? .25 : 1.);
  gl_Position = projectionMatrix * mv;
}`;
const ORB_FRAG = /* glsl */`
uniform float uFade;
varying vec3 vN;
varying vec3 vV;
varying vec3 vTint;
void main() {
  vec3 n = normalize(vN);
  float nv = clamp(dot(n, normalize(vV)), 0., 1.);
  float light = .5 + .5 * dot(n, normalize(vec3(-.55, .75, .4)));
  float edge = pow(1. - nv, 2.6) * smoothstep(0., .16, nv); // fades out right at the silhouette, so no hard outline
  gl_FragColor = vec4(vTint * (edge * .44 * light * light + .012 * light) * uFade, 1.);
}`;

// uFlat = 1 is the graph look: a crisp disc with a faint rim of light, alpha-blended so dense
// clusters stay readable instead of adding up to white.
const STAR_FRAG = /* glsl */`
uniform float uFlat;
uniform float uGlow;
varying vec3 vColor;
varying float vAlpha;
varying float vHot;
varying float vSmall;
varying float vSeed;
varying float vDetail;
void main() {
  vec2 c = gl_PointCoord - .5;
  float d = length(c) * 2.;
  if (d > 1.) discard;
  if (uFlat > .5 && uGlow > .5) {
    // a grain of light: a small solid centre, a touch brighter in the middle, in a soft faint glow.
    // No shading and no shine, so it never looks like a ball.
    float core = 1. - smoothstep(.24, .42, d);
    float halo = exp(-d * d * 5.5) * (1. - d * d);
    vec3 tint = pow(max(vColor * (.88 + .2 * vSeed), vec3(0.)), vec3(2.2));
    vec3 col = mix(tint, vec3(1.), .34 * (1. - smoothstep(0., .34, d))) * core * 1.15 + tint * halo * (.34 + 1.1 * vHot);
    // smaller than a pixel: one soft point with the same light
    float dot = exp(-d * d * 5.);
    float a = clamp(mix(core, min(1., 1.7 * dot), vSmall) * vAlpha, 0., 1.);
    gl_FragColor = vec4(mix(col, tint * 2.1 * dot, vSmall) * vAlpha, a);
    return;
  }
  if (uFlat > .5) {
    // a flat matte dot: one even tone with a clean edge, no highlight and no glow of its own.
    // Only the dot you point at (or that was just recalled) gets a thin ring of light around it.
    float disc = 1. - smoothstep(.36, .46, d);
    float ring = vHot * .5 * exp(-d * d * 5.);
    float a = clamp((disc + ring * (1. - disc)) * vAlpha, 0., 1.);
    a = mix(a, clamp(2.2 * exp(-d * d * 5.) * vAlpha, 0., 1.), vSmall);
    if (a < .004) discard;
    // neighbours differ a little in tone, so a group of one colour still has some grain to it
    vec3 col = vColor * (.84 + .2 * vSeed) * (1. + vHot * .25);
    gl_FragColor = vec4(pow(max(col, vec3(0.)), vec3(2.2)), a);
    return;
  }
  float core = smoothstep(.24, 0., d);
  float halo = exp(-d * d * 7.) * .5;
  float rays = vHot * (exp(-abs(c.x) * 38.) + exp(-abs(c.y) * 38.)) * (1. - d) * .7;
  // a tiny star keeps the light of a one-pixel dot, spread smoothly (no flicker as it moves)
  float prof = mix(core * 1.25 + halo + rays, 4. * exp(-d * d * 5.), vSmall);
  vec3 col = vColor * prof * vAlpha;
  gl_FragColor = vec4(pow(max(col, vec3(0.)), vec3(2.2)), 1.); // designed for the display, written as linear light
}`;

const LINE_VERT = /* glsl */`
attribute vec3 aCol;
attribute float aPhase;
attribute float aAlpha;
attribute float aBorn;
attribute float aGroup;
attribute float aT;
uniform float uTime;
uniform float uFocus;
uniform float uFade;
uniform float uReveal;
uniform float uLit;
uniform vec4 uRush;        // light along the lines: speed, length ahead of its peak and behind it, brightness
/*SWAY*/
varying vec3 vC;
varying float vA;
void main() {
  float age = clamp((uTime - aBorn) / 2.6, 0., 1.);
  float e = 1. - pow(1. - age, 3.);
  vec3 pos = position * e;
  float sw = (1. - e) * 4.;
  pos.xz = mat2(cos(sw), -sin(sw), sin(sw), cos(sw)) * pos.xz;
  float dim = (uFocus >= 0. && aGroup > -5. && abs(aGroup - uFocus) > .5) ? .2 : 1.;
  float rv = aT >= 0. ? clamp((uReveal - aT) / .012, 0., 1.) : 1.;
  float ahead = fract(aPhase - uTime * uRush.x) - .5;
  float wave = aPhase < 0. ? 0. : 1. - smoothstep(.0, ahead > 0. ? uRush.y : uRush.z, abs(ahead));
  vA = aAlpha * (1. + uRush.w * wave) * age * dim * uFade * rv * mix(1., .22, uLit);
  vC = aCol;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(sway(pos), 1.);
}`;

const RUSH = [0.145, 0.047, 0.047, 2.65]; // how light travels along a view's lines, unless its plan says otherwise

// uGain keeps a 1-pixel line equally bright when the scene is supersampled
const LINE_FRAG = /* glsl */`
uniform float uGain;
varying vec3 vC;
varying float vA;
void main() { gl_FragColor = vec4(pow(max(vC * vA, vec3(0.)), vec3(2.2)) * uGain, 1.); }`;

// ------------------------------------------------------------ geometry helpers
function pointsGeometry(n) {
  const g = new THREE.BufferGeometry();
  const f3 = () => new THREE.BufferAttribute(new Float32Array(Math.max(n, 1) * 3), 3);
  const f1 = (v) => new THREE.BufferAttribute(new Float32Array(Math.max(n, 1)).fill(v), 1);
  g.setAttribute('position', f3());
  g.setAttribute('aFrom', f3());
  g.setAttribute('aColor', f3());
  g.setAttribute('aColFrom', f3());
  g.setAttribute('aSize', f1(0));
  g.setAttribute('aSeed', f1(0));
  g.setAttribute('aBorn', f1(-1000));
  g.setAttribute('aPulse', f1(-1e5));
  g.setAttribute('aIdx', f1(-5));
  g.setAttribute('aGroup', f1(-9));
  g.setAttribute('aT', f1(-1));
  g.setAttribute('aKind', f1(-1));
  g.setAttribute('aLit', f1(0));
  g.setAttribute('aNear', f1(0));
  g.setDrawRange(0, n);
  return g;
}

const WHITE = [1, 0.96, 0.9];
function linesGeometry(segs) {
  const M = Math.max(segs.length, 1);
  const pos = new Float32Array(M * 6), col = new Float32Array(M * 6), alpha = new Float32Array(M * 2);
  const born = new Float32Array(M * 2).fill(-1000), grp = new Float32Array(M * 2).fill(-9), t = new Float32Array(M * 2).fill(-1);
  const phase = new Float32Array(M * 2).fill(-1);
  segs.forEach((s, i) => {
    if (s.phase != null) { phase[i * 2] = s.phase; phase[i * 2 + 1] = s.endPhase; }
    pos.set(s.a, i * 6);
    pos.set(s.b, i * 6 + 3);
    col.set(s.col || WHITE, i * 6);
    col.set(s.col2 || s.col || WHITE, i * 6 + 3);
    alpha[i * 2] = s.alpha;
    alpha[i * 2 + 1] = s.alpha2 ?? s.alpha;
    if (s.born != null) born[i * 2] = born[i * 2 + 1] = s.born;
    if (s.group != null) grp[i * 2] = grp[i * 2 + 1] = s.group;
    if (s.t != null) t[i * 2] = t[i * 2 + 1] = s.t;
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('aCol', new THREE.BufferAttribute(col, 3));
  g.setAttribute('aPhase', new THREE.BufferAttribute(phase, 1));
  g.setAttribute('aAlpha', new THREE.BufferAttribute(alpha, 1));
  g.setAttribute('aBorn', new THREE.BufferAttribute(born, 1));
  g.setAttribute('aGroup', new THREE.BufferAttribute(grp, 1));
  g.setAttribute('aT', new THREE.BufferAttribute(t, 1));
  g.setDrawRange(0, segs.length * 2);
  return g;
}
const v3 = (p) => (Array.isArray(p) ? p : [p.x, p.y, p.z]);
const seg = (a, b, alpha, col, extra = {}) => ({ a: v3(a), b: v3(b), alpha, col, ...extra });

// ------------------------------------------------------------ Galaxy
export class Galaxy {
  constructor(canvas, { onHover, onSelect, onCluster, onFps, onMode, onReplay, onSelectSeed, onPart, labelsEl, maxDpr = 2, maxScale = null, minScale = 0.6, fpsCap = 0, fitPortrait = false, look = 'space', web3d = false, links = null, brain = null, brainLook = null, forms = null, formLooks = {}, tall = false, frame = null, grains = GRAINS } = {}) {
    // the looks of the Brain view (brainlooks.js), on the desktop; without them the older shape is used
    this.grainMax = grains; // phones on battery saver draw fewer
    this.brains = links !== null ? forms?.brain || brain : null;
    // views laid out by a plan: the looks of the Brain and, on the desktop, everything in forms.js
    this.forms = links !== null && forms ? forms : null;
    this.families = { ...(this.brains && { brain: this.brains }), ...this.forms };
    this.looks = {};
    for (const [id, f] of Object.entries(this.families)) { const want = id === 'brain' ? brainLook ?? formLooks.brain : formLooks[id]; this.looks[id] = f.list.some((l) => l.id === want) ? want : f.list[0].id; }
    this.opts = {};          // choices the planned views share: what to group, colour and sort by
    this.filter = null;      // which entries are shown at all (setFilter)
    this.rev = 0;
    this.tune = { grain: 1, density: 1, glow: 1, links: 1, near: 0, speed: 1, turn: 'gentle', calm: false }; // setTune
    this.plans = new Map(); this.plan = null; this.bodies = [];
    this.swayNow = new THREE.Vector4(0, 0, 1, 0);
    this.canvas = canvas;
    // 'space' (the black hole and its stars) or 'graph' (flat black, crisp dots, grey lines)
    this.look = look === 'graph' ? 'graph' : 'space';
    this.starMats = [];
    this.ballData = Array.from({ length: 64 }, () => new THREE.Vector4(0, 0, 0, 1));
    this.ballMix = 0;
    this.web3d = !!web3d; // the Web view as spheres in space instead of a flat map
    // neural links between entries: true / false; left out (the phone), the engine draws none of it
    this.neural = links != null;
    this.linksOn = !!links;
    this.holdId = null; this.hush = 0; this.hushDots = 0;
    this.dots = 1; // how big entries are drawn, as a share of their full size (setDots)
    // phones pass a lower pixel-ratio cap and resolution ceiling, and a frame-rate cap for when
    // nobody is touching the map (full refresh rate while you are)
    this.maxDpr = maxDpr;
    this.scaleCap = maxScale;
    this.fpsCap = fpsCap;
    this.fitPortrait = fitPortrait; // on a tall phone screen, stand back so the constellations fit across
    // the phone's own arrangement of every view: taller than wide, names kept on the screen, and a
    // finger slides the flat views instead of tilting them. `frame` is how much of the top and
    // bottom of the map is covered by controls, so each view sits in what is left.
    this.tall = !!tall;
    this.frame = { top: 0, bottom: 0, ...(frame || {}) };
    this.cb = { onHover, onSelect, onCluster, onFps, onMode, onReplay, onSelectSeed, onPart };
    this.labelsEl = labelsEl;
    // The scene renders into an HDR buffer at `scale` × the screen's pixels (above 1 = supersampled),
    // then post.js blooms, tone maps and resolves it. The scale follows what the GPU can hold at the
    // display's refresh rate, measured with GPU timer queries.
    this.dpr = Math.min(window.devicePixelRatio || 1, this.maxDpr);
    try { this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: false, depth: false, stencil: false, powerPreference: 'high-performance' }); } catch {
      // no 3D on this machine: nothing is drawn, and everything around the map keeps working
      this.blind = true;
      this.renderer = { setPixelRatio() {}, setClearColor() {}, setSize() {}, setAnimationLoop() {}, compileAsync: async () => {} };
    }
    this.renderer.setPixelRatio(this.dpr);
    this.renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
    this.renderer.setClearColor(0x000000, 1);
    this.renderer.autoClear = false;
    this.post = new PostFX(this.renderer);
    this.minScale = minScale;
    this.maxScale = this.scaleCap ?? Math.max(1, Math.min(1.5, 2.25 / this.dpr)); // 1.5× (2.25 samples per pixel) on ordinary screens
    this.post.setScale(this.maxScale);
    this.frameMs = 1000 / 60;
    this.intervals = [];
    this.adaptAt = 0;
    // in the background, draw at 30 fps; when hidden, not at all
    this.throttled = !document.hasFocus();
    this.activeAt = performance.now();
    window.addEventListener('blur', () => { this.throttled = true; });
    window.addEventListener('focus', () => { this.throttled = false; this.activeAt = performance.now(); });
    for (const ev of ['pointermove', 'pointerdown', 'wheel', 'keydown']) {
      window.addEventListener(ev, () => { this.activeAt = performance.now(); }, { passive: true, capture: true });
    }
    document.addEventListener('visibilitychange', () => {
      this.lastFrame = performance.now();
      this.renderer.setAnimationLoop(document.hidden || this.suspended ? null : () => this._frame());
    });

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(48, 1, 0.1, 5000);
    const c0 = MODE_CFG.galaxy.cam;
    this.view = { theta: c0.theta, phi: c0.phi, radius: c0.radius, target: new THREE.Vector3(...c0.target) };
    this.goal = { theta: c0.theta, phi: c0.phi, radius: c0.radius, target: new THREE.Vector3(...c0.target) };
    this.inset = 0; this.insetGoal = 0;

    this.time = 0;          // world time (pauses)
    this.paused = false;
    this.lastInteract = -10;
    this.hoverIdx = -1;
    this.focusGroup = -1;
    this.nodes = [];
    this.nodeMap = new Map();
    this.clusterInfo = [];
    this.labelEls = new Map();
    this.modeLabelEls = [];

    this.mode = 'galaxy';
    this.extrasMode = 'galaxy';
    this.morph = 1;
    this.fade = 1; this.fadeGoal = 1; this.pendingSwap = false;
    this.mix = { hole: 1, bg: 1, dust: 1, comets: 1 };
    this.reveal = 1.1; this.replaying = null;
    this.kindMask = 255;
    this.seeds = []; this.selectedSeed = null; this.decorItems = [];
    this.domain = { t0: Date.now() - 7 * DAY, t1: Date.now() };
    this.dustCache = {};
    this.lit = 0; this.litGoal = 0; this.litIds = null;      // a lit selection (from charts, search or your AI)
    this.tractSpec = null; this.tractDraw = 0;               // lines from a hub out to the entries it rests on
    this.words = { on: true, list: [], next: performance.now() + 6000 }; // words surfacing on the map

    this._buildHole();
    this._buildDust();
    this._buildComets();
    this._buildExtras();
    if (this.forms) this._buildGrains();
    this._bindInput();
    this._applyLook();
    if (this.look === 'graph') Object.assign(this.mix, { hole: 0, bg: 0, comets: 0 }); // no black hole flash on start
    this._resize();
    window.addEventListener('resize', () => this._resize());
    // the map can sit in a panel that changes size without the window resizing
    if (typeof ResizeObserver !== 'undefined') new ResizeObserver(() => this._resize()).observe(canvas);

    this.lastFrame = performance.now();
    this.frames = 0; this.fpsT = 0;
    this.renderer.setAnimationLoop(() => this._frame());
  }

  /** The family of looks behind the current view, if it is laid out by a plan. */
  get fam() { return this.families[this.mode] || null; }
  get brainLook() { return this.looks.brain; }
  get spinal() { return !!this.forms && this.mode === 'brain' && (this.brainLook === 'neural' || this.brainLook === 'drift'); }
  get inkMode() { return this.spinal && this.opts.flow !== false ? 'flow' : this.opts.colour || 'topic'; }
  get levelCamera() { return this.spinal && (this.tune.camera || 'level') === 'level'; }

  // ---------------------------------------------------------- scene pieces
  _buildHole() {
    this.holeMat = new THREE.ShaderMaterial({
      vertexShader: QUAD_VERT,
      fragmentShader: HOLE_FRAG,
      uniforms: {
        uCamPos: { value: new THREE.Vector3() },
        uInvProj: { value: new THREE.Matrix4() },
        uCamWorld: { value: new THREE.Matrix4() },
        uTime: { value: 0 },
        uCenterDepth: { value: 0.5 },
        uHole: { value: 1 },
        uBg: { value: 1 },
        uPix: { value: 0.001 },
        uScale: { value: 1 },
      },
      depthTest: true,
      depthWrite: true,
      depthFunc: THREE.AlwaysDepth,
    });
    const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.holeMat);
    quad.frustumCulled = false;
    quad.renderOrder = -100;
    this.holeQuad = quad;
    this.scene.add(quad);
  }

  _starMaterial() {
    const m = new THREE.ShaderMaterial({
      vertexShader: this.brains ? STAR_VERT.replace('/*SWAY*/', this.brains.glsl).replace('/*MOVE*/', 'pos = sway(pos);') : STAR_VERT,
      fragmentShader: STAR_FRAG,
      uniforms: {
        uTime: { value: 0 }, uLit: { value: 0 }, uLitFloor: { value: 0.07 }, uGhost: { value: 0.06 },
        uPR: { value: this.dpr }, uScale: { value: 1 }, uHover: { value: -1 }, uFocus: { value: -1 },
        uMorph: { value: 1 }, uReveal: { value: 1.1 }, uKindMask: { value: 255 }, uAlpha: { value: 1 }, uSizeMul: { value: 1 },
        uFlat: { value: this.look === 'graph' ? 1 : 0 },
        uBall: { value: 0 }, uBalls: { value: this.ballData }, uHush: { value: 0 }, uDepth: { value: new THREE.Vector2(0, 0) },
        uGlow: { value: this.neural ? 1 : 0 }, uSway: { value: new THREE.Vector4(0, 0, 1, 0) },
      },
      blending: this.look === 'graph' ? THREE.NormalBlending : THREE.AdditiveBlending, transparent: true, depthWrite: false, depthTest: true,
    });
    this.starMats.push(m);
    return m;
  }

  /** Switch between the 'space' and 'graph' looks; the layouts stay, colours and rendering change. */
  setLook(look) {
    const next = look === 'graph' ? 'graph' : 'space';
    if (next === this.look) return;
    this.look = next;
    this.dustCache = {};
    this._applyLook();
    if (this.starGeo) this._snap(this.starGeo, this._layoutData(this.mode));
    if (this.grainGeo) this._snap(this.grainGeo, this._layoutGrains(this.mode));
    this._snap(this.dustGeo, this._layoutDust(this.mode));
    this.morph = 1;
    this._rebuildExtras();
    this._rebuildClusterLabels();
  }

  /** Show the Web view flat (false) or as a sphere per topic in 3D (true). */
  setWeb3D(on) {
    on = !!on;
    if (on === this.web3d) return;
    this.web3d = on;
    delete this.dustCache.web;
    this._webSync();
    if (this.mode !== 'web') return;
    this._flyTo(this.starGeo, this._layoutData('web'));
    if (this.grainGeo) this._flyTo(this.grainGeo, this._layoutGrains('web'));
    this._flyTo(this.dustGeo, this._layoutDust('web'));
    this.morph = 0;
    this.fadeGoal = 0;
    this.pendingSwap = true;
    this.setFocus(null);
    this._cameraTo(this._cfg('web').cam);
  }

  /** Point each topic's web centre at where its hub is drawn now (flat or 3D). */
  _webSync() {
    const W = this._webCache;
    if (!W) return;
    for (const h of W.hubs) {
      const info = this.clusterInfo[h.g];
      if (info) {
        info.webCenter = this.web3d ? h.c3.clone() : new THREE.Vector3(h.x, h.y, 0);
        info.webBall = h.r3;
      }
      if (h.g < 64) this.ballData[h.g].set(h.c3.x, h.c3.y, h.c3.z, h.r3);
    }
    if (this.web3d) this._buildOrbs(W);
  }

  _buildOrbs(W) {
    if (this.neural) {
      // each topic's ball is a dusting of grains, like the brain
      if (this.balls) { this.scene.remove(this.balls); this.balls.geometry.dispose(); this.balls.material.dispose(); }
      this.balls = ballCloud(W.hubs.map((h) => ({ c: h.c3, r: h.r3, g: h.g })));
      this.scene.add(this.balls);
      return;
    }
    if (this.orbs) { this.scene.remove(this.orbs); this.orbs.geometry.dispose(); this.orbs.dispose(); this.orbs = null; }
    const n = W.hubs.length;
    if (!n) return;
    const geo = new THREE.SphereGeometry(1, 48, 32);
    const tint = new Float32Array(n * 3), gs = new Float32Array(n);
    this.orbs = new THREE.InstancedMesh(geo, this.orbMat, n);
    const m = new THREE.Matrix4();
    W.hubs.forEach((h, i) => {
      const r = h.r3 * 1.1;
      m.makeScale(r, r, r).setPosition(h.c3);
      this.orbs.setMatrixAt(i, m);
      // mostly white, leaning toward the colour the topic holds most of
      const tally = new Map();
      for (const nd of this.nodes) if (nd.group === h.g) tally.set(nd.kindIdx, (tally.get(nd.kindIdx) || 0) + 1);
      const top = [...tally.entries()].sort((a, b) => b[1] - a[1])[0];
      const k = top ? KIND_RGB[top[0]] : [1, 1, 1];
      tint.set(k.map((v) => 0.42 + 0.58 * v), i * 3);
      gs[i] = h.g;
    });
    geo.setAttribute('aTint', new THREE.InstancedBufferAttribute(tint, 3));
    geo.setAttribute('aG', new THREE.InstancedBufferAttribute(gs, 1));
    this.orbs.frustumCulled = false;
    this.orbs.renderOrder = -5;
    this.orbs.visible = false;
    this.scene.add(this.orbs);
  }

  _applyLook() {
    const graph = this.look === 'graph';
    for (const m of this.starMats) {
      m.uniforms.uFlat.value = graph ? 1 : 0;
      if (m === this.grainMat) { m.blending = THREE.AdditiveBlending; m.needsUpdate = true; continue; }
      m.blending = !graph ? THREE.AdditiveBlending : this.neural ? THREE.CustomBlending : THREE.NormalBlending;
      if (graph && this.neural) { m.blendSrc = THREE.OneFactor; m.blendDst = THREE.OneMinusSrcAlphaFactor; } // the glow adds, the centre covers
      m.needsUpdate = true;
    }
    const u = this.post.comp.uniforms;
    u.uCA.value = graph ? 0 : 0.0035;
    const matte = graph && this.neural; // the phone keeps its black map for now
    u.uGrain.value = graph ? 0.016 : 0.012;
    u.uVignette.value = matte ? 0.9 : graph ? 0.72 : 0.66;
    u.uLift.value = graph && !matte ? 1 : 0;
    u.uBase.value = matte ? 0.004 : 0;
    this.post.down.uniforms.uThreshold.value = graph ? 0.4 : 0.32;
    if (this.labelsEl) this.labelsEl.classList.toggle('graph-look', graph);
  }

  /** A mode's settings in the current look (the web camera fits the graph it laid out). */
  _cfg(mode = this.mode) {
    const cfg = this._frameOf(mode);
    // however far back a view stands, its dots come out the size the Brain's are (a little bigger while there are few)
    if (this.fine) cfg.size = (DOT.size * THREE.MathUtils.clamp((600 / Math.max(1, this.nodes.length)) ** 0.22, 1, 2.2) * cfg.cam.radius) / (this._fitBox(...DOT.fit) * 1.06);
    return cfg;
  }
  /** Whether entries are drawn as the Brain's grains of light (everywhere but in the older space look). */
  get fine() { return !!this.forms && this.look === 'graph'; }

  _frameOf(mode) {
    const base = this.tall ? { ...MODE_CFG[mode] || MODE_CFG.galaxy, ...TALL_CFG[mode] } : MODE_CFG[mode] || MODE_CFG.galaxy;
    let cfg = { ...base };
    if (this.look === 'graph') cfg = { ...base, hole: 0, bg: 0, comets: 0, dust: GRAPH_DUST[mode] ?? base.dust * 0.5 };
    if (mode === 'brain' && this.forms) cfg = { ...cfg, bg: 0 };
    if (mode === 'web' && this._webCache) cfg = { ...cfg, cam: { ...base.cam, radius: this._webFitRadius() } };
    if (this.families[mode]) { // each look draws its own body and is framed to fit
      const p = this.plan;
      cfg = { ...cfg, dust: 0, spin: p?.spin || 0, sway: p?.turn || 0, limited: !!p?.flat, size: p?.size || 1 };
      if (p) {
        cfg.cam = { ...p.cam, radius: this._fitBox(p.fit.w, p.fit.h) * 1.06 };
      }
    }
    // in 3D the web is spheres in space: orbit freely and drift slowly, like the galaxy
    if (mode === 'web' && this.web3d) cfg = { ...cfg, limited: false, sway: 0, spin: 0.03, dust: this.neural ? 0 : 0.3, size: 1.35, cam: { ...cfg.cam, theta: Math.PI / 2 - 0.42, phi: Math.PI / 2 - 0.24 } };
    if (this.tall) {
      if (mode === 'web' || mode === 'brain') return cfg;
      const target = mode === 'rings' ? [0, -this._rings().key.h / 2, 0] : cfg.cam.target;
      return { ...cfg, cam: { ...cfg.cam, target, radius: this._tallRadius(mode, cfg) } };
    }
    // the wide, flat views step back when the map is narrower than they were framed for
    const wide = WIDE_ASPECT[mode];
    const aspect = Math.max(this.camera?.aspect || 1, 0.3);
    if (wide && aspect < wide) cfg = { ...cfg, cam: { ...cfg.cam, radius: cfg.cam.radius * Math.min(1.9, wide / aspect) } };
    return cfg;
  }

  /** How far back to stand so a box this big fills the part of the map you can see. */
  _fitBox(w, h) {
    const t = Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2)), aspect = Math.max(this.camera.aspect || 1, 0.3);
    return Math.max(h / 2 / (t * this._freeH), w / 2 / (t * aspect));
  }
  /** The share of the map's height that nothing covers. */
  get _freeH() {
    const h = this.canvas.clientHeight || window.innerHeight || 1;
    return THREE.MathUtils.clamp((h - this._top - this.frame.bottom) / h, 0.3, 1);
  }
  /** Where the drawing may start. The flat web also leaves room for the highest topic's name. */
  get _top() { return this.frame.top + (this.tall && this.mode === 'web' && !this.web3d ? 30 : 0); }
  /** What the phone's controls cover at the top and bottom of the map, in pixels. */
  setFrame(frame) {
    const f = { ...this.frame, ...frame };
    if (f.top === this.frame.top && f.bottom === this.frame.bottom) return;
    this.frame = f;
    this._resize();
  }
  _tallRadius(mode, cfg) {
    if (mode === 'galaxy') { // the disc, seen from well above, is as wide as its outermost topic
      const out = Math.max(26, ...this.clusterInfo.filter((c) => c.count).map((c) => Math.hypot(c.center.x, c.center.z) + 7));
      return this._fitBox(out * 2.04, out * 2.04 * Math.max(Math.cos(cfg.cam.phi), 0.5));
    }
    const box = mode === 'rings' ? [66, 66 + this._rings().key.h] : TALL_BOX[mode];
    return box ? this._fitBox(...box) : cfg.cam.radius;
  }

  _zoomRange() {
    if (this.mode === 'galaxy') return [9, 280];
    if (this.mode === 'web') return [10, Math.max(220, this._webFitRadius() * 2.2)];
    if (this.fam?.live) return [4, Math.max(200, this._cfg().cam.radius * 2.2)];
    return [this.brains && this.mode === 'brain' ? 10 : 18, 200];
  }

  _lineMaterial() {
    return new THREE.ShaderMaterial({
      vertexShader: LINE_VERT.replace('/*SWAY*/', this.brains?.glsl || 'vec3 sway(vec3 p) { return p; }'), fragmentShader: LINE_FRAG,
      uniforms: { uSway: { value: new THREE.Vector4(0, 0, 1, 0) }, uRush: { value: new THREE.Vector4(...RUSH) }, uTime: { value: 0 }, uFocus: { value: -1 }, uFade: { value: 1 }, uReveal: { value: 1.1 }, uGain: { value: 1 }, uLit: { value: 0 } },
      blending: THREE.AdditiveBlending, transparent: true, depthWrite: false,
    });
  }

  _buildDust() {
    const g = pointsGeometry(DUST);
    const r = rng(42);
    const size = g.attributes.aSize.array, seed = g.attributes.aSeed.array;
    for (let i = 0; i < DUST; i++) {
      size[i] = 0.45 + Math.pow(r(), 3) * 1.4;
      seed[i] = r();
    }
    const lay = this._layoutDust('galaxy');
    g.attributes.position.array.set(lay.pos);
    g.attributes.aFrom.array.set(lay.pos);
    g.attributes.aColor.array.set(lay.col);
    g.attributes.aColFrom.array.set(lay.col);
    this.dustGeo = g;
    this.dustMat = this._starMaterial();
    const pts = new THREE.Points(g, this.dustMat);
    pts.frustumCulled = false;
    this.scene.add(pts);
  }

  _buildComets() {
    const r = rng(7);
    this.comets = [];
    this.cometLineMat = new THREE.ShaderMaterial({
      vertexShader: /* glsl */`attribute float aAlpha; varying float vA; void main(){ vA = aAlpha; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.); }`,
      fragmentShader: /* glsl */`uniform float uFade; uniform float uGain; varying float vA; void main(){ gl_FragColor = vec4(pow(vec3(1., .97, .93) * vA * uFade, vec3(2.2)) * uGain, 1.); }`,
      uniforms: { uFade: { value: 1 }, uGain: { value: 1 } },
      blending: THREE.AdditiveBlending, transparent: true, depthWrite: false,
    });
    for (let i = 0; i < 7; i++) {
      const T = 160;
      const g = new THREE.BufferGeometry();
      const a = new Float32Array(T);
      for (let j = 0; j < T; j++) a[j] = Math.pow(1 - j / (T - 1), 2.2) * 0.8;
      g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(T * 3), 3));
      g.setAttribute('aAlpha', new THREE.BufferAttribute(a, 1));
      const line = new THREE.Line(g, this.cometLineMat);
      line.frustumCulled = false;
      this.scene.add(line);
      const q = new THREE.Quaternion().setFromEuler(new THREE.Euler((r() - 0.5) * 1.6, r() * Math.PI * 2, (r() - 0.5) * 1.2));
      this.comets.push({
        line, T, q,
        a: 62 + r() * 80, e: 0.15 + r() * 0.35,
        phase: r() * Math.PI * 2, speed: (0.035 + r() * 0.05) * (r() < 0.5 ? -1 : 1),
        trail: 0.32 + r() * 0.3, // short, bright tails read as meteors, not scratches
      });
    }
    const hg = pointsGeometry(7);
    for (let i = 0; i < 7; i++) {
      hg.attributes.aColor.array.set([1, 1, 1], i * 3);
      hg.attributes.aColFrom.array.set([1, 1, 1], i * 3);
      hg.attributes.aSize.array[i] = 2.6;
      hg.attributes.aSeed.array[i] = i / 7;
    }
    this.cometHeads = new THREE.Points(hg, this._starMaterial());
    this.cometHeads.frustumCulled = false;
    this.scene.add(this.cometHeads);
  }

  // The grain: thousands of fine particles, the same number for every entry, that fly from one
  // planned view to the next. In the other views they rest unseen on the entry they belong to.
  _buildGrains() {
    this.grainMat = this._starMaterial();
    this.grainMat.blending = THREE.AdditiveBlending;
    this.grainGeo = pointsGeometry(0);
    this.grains = new THREE.Points(this.grainGeo, this.grainMat);
    this.grains.frustumCulled = false; this.grains.visible = false; this.grains.renderOrder = -3;
    this.grainPer = 0; this.grainMix = 0;
    this.scene.add(this.grains);
  }

  _rebuildGrains() {
    if (!this.forms) return;
    const N = this.nodes.length, per = N ? THREE.MathUtils.clamp(Math.floor((this.grainMax * this.tune.density) / N), 1, 980) : 0;
    const was = this.grainAt && { at: this.grainAt, per: this.grainPer, ...this._morphState(this.grainGeo) };
    const g = pointsGeometry(N * per), a = g.attributes;
    this.grainPer = per; this.grainAt = new Map();
    this.nodes.forEach((n, i) => {
      const r = rng(hashStr(n.id) ^ 0x51ed);
      this.grainAt.set(n.id, i);
      for (let j = 0, k = i * per; j < per; j++, k++) {
        a.aSize.array[k] = 0.09 + 0.07 * r() ** 2;
        a.aSeed.array[k] = r();
        a.aBorn.array[k] = n.born; a.aIdx.array[k] = i; a.aGroup.array[k] = n.group; a.aT.array[k] = n.u; a.aKind.array[k] = this._kindOf(n);
      }
    });
    this.grains.geometry.dispose();
    this.grains.geometry = this.grainGeo = g;
    this._snap(g, this._layoutGrains(this.mode));
    if (was) for (const n of this.nodes) { // the ones that were already here start from where they were
      const o = was.at.get(n.id);
      if (o != null && was.per) for (let j = 0; j < per; j++) for (let c = 0; c < 3; c++) { const k = (n.idx * per + j) * 3 + c, q = (o * was.per + (j % was.per)) * 3 + c; a.aFrom.array[k] = was.pos[q]; a.aColFrom.array[k] = was.col[q]; }
    }
    this._markGrains();
  }

  /** Copies what is lit and what is near the pointer from the entries to their grain. */
  _markGrains() {
    if (!this.grainGeo || !this.starGeo) return;
    const per = this.grainPer;
    for (const name of ['aLit', 'aNear', 'aKind']) {
      const from = this.starGeo.attributes[name].array, to = this.grainGeo.attributes[name];
      for (let i = 0; i < this.nodes.length; i++) to.array.fill(from[i], i * per, (i + 1) * per);
      to.needsUpdate = true;
    }
  }

  _layoutGrains(mode, preview = null) {
    const per = this.grainPer, total = this.nodes.length * per, pos = new Float32Array(Math.max(total, 1) * 3), col = new Float32Array(Math.max(total, 1) * 3);
    const p = preview || (this.families[mode] ? this.plan : null), own = this.starGeo.attributes.aColor.array;
    const o = { x: 0, y: 0, z: 0, r: 0, g: 0, b: 0 };
    if (p?.dots && !p.bag) { p.bag = []; for (let i = 0; i < p.dots.l.length / 4; i++) (p.bag[Math.max(0, p.dots.l[i * 4 + 1] + 1)] ||= []).push(i); } // a look with a body of its own: its dots, by topic
    const near = p ? null : this._grainNear(mode, per);
    this.nodes.forEach((n, i) => {
      const r = rng(hashStr(n.id) ^ 0x2f6b), seated = p?.grain && p.seat.has(n.id), bag = p?.bag && (p.bag[n.group + 1] || p.bag.find((x) => x));
      for (let j = 0, k = i * per * 3; j < per; j++, k += 3) {
        o.x = n.pos.x; o.y = n.pos.y; o.z = n.pos.z; o.r = own[i * 3]; o.g = own[i * 3 + 1]; o.b = own[i * 3 + 2];
        if (near) near(n, j, r, o);
        else if (seated) p.grain(n, j, per, r, o);
        else if (bag) { const q = bag[Math.floor(r() * bag.length)] * 3; o.x = p.dots.p[q]; o.y = p.dots.p[q + 1]; o.z = p.dots.p[q + 2]; o.r = p.dots.c[q]; o.g = p.dots.c[q + 1]; o.b = p.dots.c[q + 2]; }
        pos[k] = o.x; pos[k + 1] = o.y; pos[k + 2] = o.z; col[k] = o.r; col[k + 1] = o.g; col[k + 2] = o.b;
      }
    });
    return { pos, col };
  }

  /** In the views without a plan an entry's grain lies close around it, inside its own layer or slice. */
  _grainNear(mode, per) {
    per = Math.min(per, 110); // a small brain has grain to spare: past this it would only be a smudge
    const far = this._frameOf(mode).cam.radius / 92, wide = far * THREE.MathUtils.clamp(0.62 * Math.cbrt(per / 11), 0.62, 1.9), dim = THREE.MathUtils.clamp((40 / per) ** 0.45, 0.3, 1);
    const bell = (r) => r() + r() + r() - 1.5;
    const layered = mode === 'strata' || mode === 'loop', { L } = layered ? this._strata(mode === 'loop' ? 10 : 14) : {};
    const tall = layered ? Math.min(wide, (0.08 * (mode === 'loop' ? this._geo.loop.rec[3] : this._geo.strata.h)) / L) : 0;
    const flat = mode === 'rings' || (mode === 'web' && !this.web3d);
    return (n, j, r, o) => {
      if (j >= per) { o.r = o.g = o.b = 0; return; }
      // in Galaxy and Web some of it runs along the way to the middle of the topic
      const c = mode === 'galaxy' ? this.clusterInfo[n.group].center : mode === 'web' && !this.web3d ? this.clusterInfo[n.group].webCenter : null;
      const w = mode === 'rings' ? Math.min(wide, 0.045 * Math.hypot(o.x, o.y)) : wide, t = c && r() < 0.42 ? 0.75 * r() ** 1.6 : 0, tone = dim * (0.3 + 1.3 * r() ** 2) * (1 - t), s = t ? 0.12 * far : w;
      if (t) { o.x += (c.x - o.x) * t; o.y += (c.y - o.y) * t; o.z += (c.z - o.z) * t; }
      o.x += s * bell(r); o.y += (tall || s) * bell(r); if (!flat) o.z += s * bell(r);
      o.r *= tone; o.g *= tone; o.b *= tone;
    };
  }

  _buildExtras() {
    this.lineMat = this._lineMaterial();
    this.lines = new THREE.LineSegments(linesGeometry([]), this.lineMat);
    this.guideMat = this._lineMaterial();
    this.guides = new THREE.LineSegments(linesGeometry([]), this.guideMat);
    this.sweepMat = this._lineMaterial();
    this.sweep = new THREE.LineSegments(linesGeometry([]), this.sweepMat);
    this.decorMat = this._starMaterial();
    this.decor = new THREE.Points(pointsGeometry(0), this.decorMat);
    this.tractMat = this._lineMaterial();
    this.tracts = new THREE.LineSegments(linesGeometry([]), this.tractMat);
    this.hubMat = this._starMaterial();
    this.hub = new THREE.Points(pointsGeometry(1), this.hubMat);
    this.hub.visible = false;
    for (const o of [this.lines, this.guides, this.sweep, this.decor, this.tracts, this.hub]) { o.frustumCulled = false; this.scene.add(o); }
    if (this.neural) {
      this.linkMat = linkMaterial(this.brains?.glsl);
      this.linkMesh = new THREE.Mesh(linkGeometry([]), this.linkMat);
      this.linkMesh.frustumCulled = false;
      this.scene.add(this.linkMesh);
    }
    this.starMat = this._starMaterial();
    this.orbMat = new THREE.ShaderMaterial({
      vertexShader: ORB_VERT, fragmentShader: ORB_FRAG, uniforms: { uFade: { value: 0 }, uFocus: { value: -1 } },
      blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, depthTest: false,
    });
    this.starGeo = pointsGeometry(0);
    this.stars = new THREE.Points(this.starGeo, this.starMat);
    this.stars.frustumCulled = false;
    this.scene.add(this.stars);
  }

  _orbit(c, ang, out) {
    const rr = (c.a * (1 - c.e * c.e)) / (1 + c.e * Math.cos(ang));
    out.set(Math.cos(ang) * rr, 0, Math.sin(ang) * rr).applyQuaternion(c.q);
    return out;
  }

  _updateComets() {
    const v = new THREE.Vector3();
    const heads = this.cometHeads.geometry.attributes.position;
    const headsFrom = this.cometHeads.geometry.attributes.aFrom;
    const headSize = this.cometHeads.geometry.attributes.aSize;
    const cam = this.camera.position;
    this.comets.forEach((c, i) => {
      const head = c.phase + this.time * c.speed;
      const pos = c.line.geometry.attributes.position;
      const alpha = c.line.geometry.attributes.aAlpha;
      // An orbit whose plane passes near the camera is seen edge-on and collapses into a
      // straight streak; segments passing close to the camera do the same. Fade both.
      if (!c.normal) c.normal = new THREE.Vector3(0, 1, 0).applyQuaternion(c.q);
      const vis = THREE.MathUtils.smoothstep(Math.abs(c.normal.dot(cam)) / cam.length(), 0.18, 0.45);
      for (let j = 0; j < c.T; j++) {
        this._orbit(c, head - Math.sign(c.speed) * (j / (c.T - 1)) * c.trail, v);
        pos.setXYZ(j, v.x, v.y, v.z);
        const near = THREE.MathUtils.smoothstep(v.distanceTo(cam), 25, 70);
        alpha.array[j] = Math.pow(1 - j / (c.T - 1), 2.2) * 0.8 * vis * near;
      }
      pos.needsUpdate = true;
      alpha.needsUpdate = true;
      this._orbit(c, head, v);
      heads.setXYZ(i, v.x, v.y, v.z);
      headsFrom.setXYZ(i, v.x, v.y, v.z);
      headSize.array[i] = 2.6 * vis;
    });
    heads.needsUpdate = true;
    headsFrom.needsUpdate = true;
    headSize.needsUpdate = true;
  }

  // ---------------------------------------------------------- data
  setData({ clusters, memories, chats, notes = [], seeds = [] }, { animate = true } = {}) {
    this.scrubbing = false;
    const now = this.time;
    const order = clusters.slice().sort((a, b) => a.createdAt - b.createdAt);
    const counts = new Map();
    for (const m of memories) counts.set(m.clusterId, (counts.get(m.clusterId) || 0) + 1);
    for (const c of chats) if (c.clusterId) counts.set(c.clusterId, (counts.get(c.clusterId) || 0) + 1);
    for (const n of notes) if (n.clusterId) counts.set(n.clusterId, (counts.get(n.clusterId) || 0) + 1);

    const fallback = order.find((c) => c.name === 'Reference notes') || order[0];
    const groupIndex = new Map();
    const regions = brainRegions(order.length);
    this.clusterInfo = order.map((c, i) => {
      groupIndex.set(c.id, i);
      const reg = regions[i];
      const brainCenter = cortex(toWorld(reg.lateral, reg.side), reg.side, 0);
      brainCenter.add(new THREE.Vector3(reg.side * 2.6, 2.2, 0));
      return { id: c.id, name: c.name, folder: c.folder, center: SLOTS[i % SLOTS.length].clone(), brainCenter, region: reg, count: counts.get(c.id) || 0, index: i, summary: c.summary };
    });

    const chatsById = new Map(chats.map((c) => [c.id, c]));
    const prov = (p) => ({ claude: 'claude', openai: 'openai', chatgpt: 'openai', gemini: 'gemini' }[p] || null);
    const sourceOf = (kind, item) => {
      if (kind === 'chat') return prov(item.provider) || prov(item.source) || (item.source === 'nexus' ? 'you' : 'apps');
      if (kind === 'note') return !item.source || item.source === 'you' ? 'you' : prov(item.source) || 'apps';
      const src = chatsById.get(item.sources?.[0]);
      return prov(item.origin) || prov(src?.provider) || prov(src?.source) || (item.origin === 'manual' ? 'you' : 'apps');
    };

    const prev = this.nodeMap;
    const nodes = [];
    const add = (item, kind) => {
      const gid = groupIndex.has(item.clusterId) ? item.clusterId : fallback?.id;
      const info = this.clusterInfo[groupIndex.get(gid)];
      if (!info) return;
      const r = rng(hashStr(item.id));
      const old = prev.get(item.id);
      let gpos;
      if (old && old.clusterId === gid) gpos = old.gpos;
      else {
        const spread = kind === 'chat' ? 5.5 * Math.pow(r(), 0.7) + 1 : 10 * Math.pow(r(), 0.6) + 1.2;
        gpos = info.center.clone().add(randDir(r).multiplyScalar(spread));
      }
      let color, size;
      if (kind === 'chat') {
        color = PROVIDER_COLOR[item.provider || item.source] || [0.85, 0.88, 1.0];
        size = 3.6 + Math.min(2.2, Math.log2(1 + (item.messageCount || 1)) * 0.35);
      } else if (kind === 'note') {
        color = item.pinned ? [0.78, 0.9, 1.0] : [0.62, 0.78, 1.0];
        size = 3.2 + Math.min(1.6, (item.body || '').length / 2500);
      } else {
        const w = r();
        color = item.pinned ? [1, 0.82, 0.5] : [1, 0.9 + w * 0.08, 0.78 + (1 - w) * 0.2];
        size = 1.5 + (item.importance || 3) * 0.42;
      }
      const born = old ? old.born : (animate ? now : -1000);
      const kk = kindKey(kind, item);
      nodes.push({
        id: item.id, kind, item, clusterId: gid, group: info.index, gpos, pos: gpos.clone(), color, size, born,
        seed: r(), rand: [r(), r(), r(), r()], t: item.createdAt || item.updatedAt || Date.now(),
        kindKey: kk, kindIdx: KIND_INDEX[kk], source: sourceOf(kind, item),
      });
      if (this.filter) nodes[nodes.length - 1].off = !this.filter(nodes[nodes.length - 1]);
    };
    for (const c of chats) add(c, 'chat');
    for (const n of notes) add(n, 'note');
    for (const m of memories) add(m, 'memory');

    // stagger new arrivals a little so a burst of memories streams out of the centre
    if (animate) {
      const fresh = nodes.filter((n) => !prev.has(n.id));
      const gap = this.tall ? Math.min(0.12, 2.6 / fresh.length) : 0.12; // a phone gets its whole brain at once when it links
      fresh.forEach((n, i) => { n.born = now + i * gap; });
    }

    this.nodes = nodes;
    this._relFresh = false;
    this.nodeMap = new Map(nodes.map((n, i) => { n.idx = i; return [n.id, n]; }));
    this.seeds = seeds.slice();
    if (this.selectedSeed && !this.seeds.some((s) => s.id === this.selectedSeed)) this.selectedSeed = null;

    // the record's time span: first entry → now (at least a day)
    const t1 = nodes.reduce((t, n) => Math.max(t, n.t), Date.now());
    const t0 = nodes.reduce((t, n) => Math.min(t, n.t), t1 - DAY);
    this.domain = { t0, t1 };
    for (const n of nodes) n.u = (n.t - t0) / (t1 - t0);

    this.rev++;
    if (this.brains) { if (this.fam) this._planBrain(); else this.plan = null; }
    if (this.fam && this.plan) { // the shape may have grown or shrunk: keep it framed unless you zoomed yourself
      const r = this._cfg().cam.radius;
      if (this._fitR && Math.abs(this.goal.radius - this._fitR) < 0.5) this._fitR = this.goal.radius = r;
    }
    const was = this.forms && this.starGeo && { at: new Map([...prev].map(([id, n]) => [id, n.idx])), ...this._morphState(this.starGeo) };
    this._rebuildStars();
    const moved = was && this.mode !== 'brain' && this.fam ? this._carry(was) : false;
    this._rebuildGrains();
    // dust layouts for strata/loop depend on the record; refresh without a flight
    if (this.mode === 'strata' || this.mode === 'loop' || this.mode === 'rings') {
      const lay = this._layoutDust(this.mode);
      this._snap(this.dustGeo, lay);
    }
    this.morph = moved ? 0 : 1;
    this.pendingSwap = moved;
    this.fade = 1; this.fadeGoal = moved ? 0 : 1;
    if (!moved) this._rebuildExtras();
    this._rebuildClusterLabels();
  }

  /** After new data in a planned view: entries fly from where they were. True if any has to move. */
  _carry(was) {
    const a = this.starGeo.attributes;
    let far = 0;
    for (const n of this.nodes) {
      const o = was.at.get(n.id);
      if (o == null) continue;
      for (let c = 0; c < 3; c++) { const k = n.idx * 3 + c, q = o * 3 + c; far = Math.max(far, Math.abs(was.pos[q] - a.position.array[k])); a.aFrom.array[k] = was.pos[q]; a.aColFrom.array[k] = was.col[q]; }
    }
    return far > 0.05;
  }

  /** Seats every entry for the chosen look of a planned view, and builds what surrounds them. */
  _planBrain(mode = this.fam ? this.mode : 'brain') {
    const fam = this.families[mode];
    if (!fam) return null;
    const rel = this._relations();
    const sig = `${rel.sig}|${this.clusterInfo.map((c) => c.id).join()}`;
    if (this.planSig !== sig) { // the entries changed: the old shapes make way
      for (const p of this.plans.values()) if (p.body && !p.body.lasting) p.body.stale = true;
      this.plans.clear(); this.planSig = sig;
    }
    const look = this.looks[mode], key = fam.live ? `${mode}|${look}|${this.rev}|${this.kindMask}|${JSON.stringify(this.opts)}` : `${mode}|${look}`;
    let p = this.plans.get(key);
    if (!p) {
      // Each layout can retain many thousands of particles and curves. Bound live variants.
      if (fam.live) for (const [k, old] of this.plans) if (k.startsWith(`${mode}|`)) {
        if (old.body && !old.body.lasting) old.body.stale = true;
        this.plans.delete(k);
      }
      const shown = fam.live ? (n) => !n.off && (this.kindMask >> n.kindIdx) & 1 : () => true;
      const groups = this.clusterInfo.map(() => []), list = this.nodes.filter(shown);
      for (const n of list) groups[n.group].push(n);
      const ctx = { nodes: this.nodes, list, groups, counts: groups.map(g => g.length), links: rel.links, of: rel.of, rgb: vividRGB, kind: n => KIND_RGB[n.kindIdx], tall: this.tall, topics: this.clusterInfo, domain: this.domain, opts: this.opts };
      p = fam.plan(look, ctx);
      if (fam.live) p.preview = other => this.families[other].plan(this.looks[other], { ...ctx, preview: true });
      p.seat = new Map([...p.seat].map(([n, at]) => [n.id, at]));
      this.plans.set(key, p);
      if (p.body && !this.bodies.includes(p.body)) this._addBody(p.body);
    }
    this.plan = p;
    this.clusterInfo.forEach((c, i) => { c.brainCenter = p.hub?.[i] || null; c.brainLabel = p.label?.[i] || null; });
    return p;
  }

  _addBody(body) {
    const same = this.plan && this.mode === 'brain' && this.plan.body?.stale && this.plan.id === this.brainLook;
    if (same) body.shown = this.plan.body.shown; // new entries arrived: swap the shape without growing it again
    this.bodies.push(body);
    const ready = () => { body.ready = true; };
    this.renderer.compileAsync(body, this.camera, this.scene).then(ready, ready);
    this.scene.add(body);
  }

  /** Which way out of the brain a place faces, where that matters (null elsewhere). */
  _outward(p) { return (this.fam && this.plan?.facing?.(p)) || null; }
  /** True for an entry hidden behind the brain. */
  _behind(n) {
    const out = this.plan?.solid ? this._outward(n.pos) : null;
    return !!out && out.dot(this.camera.position.clone().sub(n.pos).normalize()) < -0.08;
  }
  /** Where a place is right now, with the current that some looks move in. */
  _live(p) { return this.brains && this.swayNow.x > 0.001 ? this.brains.swayed(p, this.swayNow) : p; }

  /** Choose how the Brain view is drawn. */
  setBrainLook(id) { this.setLookOf('brain', id); }
  /** Choose the look of any planned view. */
  setLookOf(mode, id) {
    if (id === this.looks[mode] || !this.families[mode]?.list.some((l) => l.id === id)) return;
    this.looks[mode] = id;
    if (this.mode === mode) this._refly(true);
  }
  /** Choices the planned views share, such as { colour: 'kind' }. */
  setOpts(o) {
    this.opts = { ...this.opts, ...o };
    if (!this.fam?.live) return;
    // Appearance changes keep the camera and every particle in place.
    if (this.mode === 'brain' && this.morph >= 1 && !this.scrubbing && this.plan?.grain) {
      this._snap(this.starGeo, this._layoutData(this.mode));
      this._snap(this.grainGeo, this._layoutGrains(this.mode));
      this._rebuildExtras();
    } else this._refly();
  }
  /** Show only the entries this says yes to; null shows them all. */
  setFilter(fn) {
    this.filter = fn || null; this.rev++;
    for (const n of this.nodes) n.off = fn ? !fn(n) : false;
    this._markKinds();
    if (this.fam?.live) this._refly(); else if (!this.pendingSwap) this._buildLinks();
  }
  get shownCount() { return this.nodes.filter((n) => !n.off && ((this.kindMask >> n.kindIdx) & 1)).length; }
  _kindOf(n) { return n.off ? HIDDEN : n.kindIdx; }
  _markKinds() {
    const a = this.starGeo.attributes.aKind;
    for (const n of this.nodes) a.array[n.idx] = this._kindOf(n);
    a.needsUpdate = true;
    this._markGrains();
  }
  /** How the map is drawn: grain size and density, glow, link strength, speed, turning, calm. */
  setTune(t) {
    const old = this.tune;
    this.tune = { ...old, ...t };
    if (this.forms && this.tune.density !== old.density && this.starGeo) {
      this._rebuildGrains(); this._snap(this.grainGeo, this._layoutGrains(this.mode));
      if (this.spinal && !this.pendingSwap) this._rebuildExtras();
    }
    if (this.tune.near !== old.near && !this.pendingSwap && this.starGeo) this._buildLinks();
  }
  // While the user drags, the shader reads a second set of seats. Only upload
  // the endpoints once, then move the same particles with one uniform per frame.
  scrub(other, fraction) {
    if (!this.plan?.preview || !this.fam?.live || !this.nodes.length) return;
    if (!this.scrubbing) {
      const p = this.plan.preview(other);
      p.seat = new Map([...p.seat].map(([n, at]) => [n.id, at]));
      const grains = this._layoutGrains(other, p);
      const ratio = this._fitBox(this.plan.fit.w, this.plan.fit.h) / this._fitBox(p.fit.w, p.fit.h);
      const src = p.cam.target, dst = this.plan.cam.target;
      const put = (geo, pos, col) => {
        const { aFrom, aColFrom } = geo.attributes;
        for (let j = 0; j < pos.length; j++) aFrom.array[j] = (pos[j] - src[j % 3]) * ratio + dst[j % 3];
        aColFrom.array.set(col);
        aFrom.needsUpdate = aColFrom.needsUpdate = true;
      };
      const pos = new Float32Array(this.nodes.length * 3), col = new Float32Array(pos.length);
      for (const n of this.nodes) {
        (p.seat.get(n.id) || n.pos).toArray(pos, n.idx * 3);
        col.set(p.colour(n), n.idx * 3);
      }
      put(this.starGeo, pos, col);
      put(this.grainGeo, grains.pos, grains.col);
      this._setHover(-1, null);
      this.scrubbing = true;
    }
    this.fade = this.fadeGoal = 0;
    this.morph = THREE.MathUtils.clamp(fraction, 0, 1);
  }
  endScrub() {
    this.scrubbing = false;
    this.fadeGoal = 1;
  }

  /** The current view, laid out again: everything flies to its new place. */
  _refly(aim = false) {
    if (!this.starGeo) return;
    this.scrubbing = false;
    this._flyTo(this.starGeo, this._layoutData(this.mode));
    if (this.grainGeo) this._flyTo(this.grainGeo, this._layoutGrains(this.mode));
    this.morph = 0;
    this.fadeGoal = 0;
    this.pendingSwap = true;
    if (aim) this.setFocus(null);
    this._setHover(-1, null);
    const cam = this._cfg().cam;
    if (aim || (this._fitR != null && Math.abs(this.goal.radius - this._fitR) < 0.5)) this._cameraTo(cam);
  }

  _frameBodies(dt, scale) {
    // made ready ahead of time, in a quiet moment, so opening the view is smooth
    if (!this.forms && !this.plan && this.nodes.length && this.time > 3 && this.time - this.lastInteract > 1.5 && this.morph >= 1) this._planBrain();
    const at = this.fam && this.plan?.sway && !this.tune.calm ? this.plan.sway : [0, this.swayNow.y, this.swayNow.z];
    const k = 1 - Math.exp(-dt * 2.4);
    this.swayNow.set(this.swayNow.x + (at[0] - this.swayNow.x) * k, at[1], at[2], this.time);
    for (const b of this.bodies) {
      const on = !!this.fam && this.plan?.body === b && !this.scrubbing && (!b.lasting || this.morph > 0.62);
      if (b.ready) b.shown += ((on ? 1 : 0) - b.shown) * (1 - Math.exp(-dt * (on ? 1.5 : 7)));
      if (!on && b.shown < 0.01) b.shown = 0;
      const warm = b.ready && !b.warm;  // drawn once while still invisible: that loads it
      if (warm) b.warm = true;
      b.visible = warm || (b.ready && b.shown > 0.005);
      if (!b.visible) continue;
      b.tick?.(on ? this.plan : null, k);
      if (b.skin) b.skin.visible = warm || b.shown > 0.45;
      const u = b.u;
      u.uFade.value = on ? Math.min(1, b.shown * 1.03) : b.shown;
      u.uPR.value = this.dpr * scale;
      u.uFocus.value = this.focusGroup;
      u.uStep.value = (1 - 0.5 * this.hushDots) * (1 - 0.6 * this.lit);
      u.uPulse.value = this.linksOn ? 1 : 0.5;
      u.uSway.value.copy(this.swayNow);
    }
    if (this.bodies.some((b) => b.stale && !b.shown && this.plan?.body !== b)) {
      this.bodies = this.bodies.filter((b) => { const keep = !b.stale || b.shown || this.plan?.body === b; if (!keep) { this.scene.remove(b); b.free(); } return keep; });
    }
  }

  _rebuildStars() {
    const N = this.nodes.length;
    const g = pointsGeometry(N);
    const a = g.attributes;
    this.nodes.forEach((n, i) => {
      a.aSize.array[i] = n.size;
      a.aSeed.array[i] = n.seed;
      a.aBorn.array[i] = n.born;
      a.aIdx.array[i] = i;
      a.aGroup.array[i] = n.group;
      a.aT.array[i] = n.u;
      a.aLit.array[i] = this.litIds?.has(n.id) ? 1 : 0;
      a.aKind.array[i] = this._kindOf(n);
      if (n.pulseAt != null) a.aPulse.array[i] = n.pulseAt;
    });
    const lay = this._layoutData(this.mode);
    a.position.array.set(lay.pos);
    a.aFrom.array.set(lay.pos);
    a.aColor.array.set(lay.col);
    a.aColFrom.array.set(lay.col);
    this.stars.geometry.dispose();
    this.stars.geometry = g;
    this.starGeo = g;
  }

  _snap(geo, lay) {
    const a = geo.attributes;
    a.position.array.set(lay.pos); a.aFrom.array.set(lay.pos);
    a.aColor.array.set(lay.col); a.aColFrom.array.set(lay.col);
    for (const k of ['position', 'aFrom', 'aColor', 'aColFrom']) a[k].needsUpdate = true;
  }

  // Where each star is right now, mid-flight included.
  _morphState(geo) {
    const a = geo.attributes;
    const n = a.aSeed.count;
    const pos = new Float32Array(n * 3), col = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      const m = THREE.MathUtils.clamp((this.morph - a.aSeed.array[i] * 0.35) / 0.65, 0, 1);
      const e = m * m * (3 - 2 * m);
      for (let j = 0; j < 3; j++) {
        const k = i * 3 + j;
        pos[k] = a.aFrom.array[k] + (a.position.array[k] - a.aFrom.array[k]) * e;
        col[k] = a.aColFrom.array[k] + (a.aColor.array[k] - a.aColFrom.array[k]) * e;
      }
    }
    return { pos, col };
  }

  _flyTo(geo, lay) {
    const cur = this._morphState(geo);
    const a = geo.attributes;
    a.aFrom.array.set(cur.pos); a.aColFrom.array.set(cur.col);
    a.position.array.set(lay.pos); a.aColor.array.set(lay.col);
    for (const k of ['position', 'aFrom', 'aColor', 'aColFrom']) a[k].needsUpdate = true;
  }

  // ---------------------------------------------------------- layouts
  get _geo() { return this.tall ? GEO.tall : GEO.wide; }
  _timeX(u) { const { x0, x1 } = this._geo.threads; return x0 + (x1 - x0) * u; }

  _lanes() {
    const used = [...new Set(this.nodes.map((n) => n.group))].sort((a, b) => a - b);
    const L = used.length;
    const { top, span } = this._geo.threads;
    const gap = L === 1 ? span : span / (L - 1);
    const yOf = new Map(used.map((g, i) => [g, L === 1 ? 0 : top - i * gap]));
    return { used, yOf, gap };
  }

  _strata(maxLayers = 14) {
    const { t0, t1 } = this.domain;
    const unit = pickUnit(t1 - t0, maxLayers);
    const bounds = boundaries(t0, t1, unit);
    const layerOf = (t) => {
      let lo = 0, hi = bounds.length - 1;
      while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (bounds[mid] <= t) lo = mid; else hi = mid - 1; }
      return lo;
    };
    return { unit, bounds, L: bounds.length, layerOf };
  }

  // Rings: a year wheel. Time runs from the middle (oldest) out to the rim (newest); each topic
  // owns a slice sized by how much it holds, and a few threads grow outward through each slice.
  _rings() {
    if (this._ringsCache && this._ringsCache.nodes === this.nodes) return this._ringsCache;
    const counts = new Map();
    for (const n of this.nodes) counts.set(n.group, (counts.get(n.group) || 0) + 1);
    const groups = [...counts.keys()].sort((a, b) => a - b);
    const G = groups.length;
    const weight = (g) => Math.max(counts.get(g), 4);
    const total = groups.reduce((s, g) => s + weight(g), 0) || 1;
    const gap = G > 1 ? 0.055 : 0;
    const avail = Math.PI * 2 - gap * G;
    const slices = new Map();
    let a = Math.PI / 2 - gap / 2; // from 12 o'clock, clockwise
    for (const g of groups) {
      const span = (avail * weight(g)) / total;
      const lanes = THREE.MathUtils.clamp(Math.round(Math.sqrt(counts.get(g)) / 1.6), 1, 6);
      slices.set(g, { a0: a, a1: a - span, mid: a - span / 2, span, lanes });
      a -= span + gap;
    }
    const { t0, t1 } = this.domain;
    const unit = pickUnit(t1 - t0, 7);
    const R0 = 3.6, R1 = 30;
    const rOf = (u) => R0 + (R1 - R0) * Math.pow(THREE.MathUtils.clamp(u, 0, 1), 0.62); // roughly equal area per span of time
    // on a phone the topics are named in a key under the wheel instead of around it
    const named = groups.slice().sort((p, q) => counts.get(q) - counts.get(p)).slice(0, 24);
    const key = { list: named, cols: 3, x: -31, dx: 20.9, dy: 3.7, y: -(R1 + 5), h: this.tall ? 3 + Math.ceil(named.length / 3) * 3.7 : 0 };
    this._ringsCache = { key, nodes: this.nodes, slices, rOf, R0, R1, unit, bounds: boundaries(t0, t1, unit), gap };
    return this._ringsCache;
  }

  // A record under ~14 months is coloured oldest-to-newest across the spectrum; a longer one by month.
  get ringsByMonth() { return this.domain.t1 - this.domain.t0 >= 425 * DAY; }
  _ringColor(t) {
    const { t0, t1 } = this.domain;
    return this.ringsByMonth ? monthRGB(t) : spectral((t - t0) / Math.max(t1 - t0, 1), 0.66);
  }

  _ringPos(n) {
    const { slices, rOf } = this._rings();
    const s = slices.get(n.group);
    if (!s) return new THREE.Vector3();
    const [a, b, c, d] = n.rand;
    const lane = Math.min(s.lanes - 1, Math.floor(a * s.lanes));
    const pad = Math.min(0.025, s.span * 0.1);
    const f = (lane + 0.5 + (b - 0.5) * 0.62) / s.lanes;
    const ang = s.a0 - pad - (s.span - 2 * pad) * f;
    const r = rOf(n.u) + (c - 0.5) * 0.55;
    n.lane = lane;
    return new THREE.Vector3(Math.cos(ang) * r, Math.sin(ang) * r, (d - 0.5) * 1.4);
  }

  _sources() {
    const counts = new Map();
    for (const n of this.nodes) counts.set(n.source, (counts.get(n.source) || 0) + 1);
    const list = SOURCE_ORDER.filter((s) => counts.has(s));
    const { src, srcSpan } = this._geo.strata;
    const span = this.tall ? (list.length - 1) * (srcSpan / 4) : Math.min(srcSpan, Math.max(14, list.length * 14));
    return list.map((id, i) => ({
      id, count: counts.get(id),
      pos: new THREE.Vector3(list.length === 1 ? 0 : -span / 2 + (span * i) / (list.length - 1), src, 0),
    }));
  }

  // Web: an Obsidian-style graph. Each topic is a hub; chats hang off their hub, memories off the
  // chat they came from (or the hub), notes off the hub. A force layout spreads it out: springs
  // along those links, short-range repulsion between dots, topics kept apart by their size.
  // Positions are kept between refreshes, so new entries settle in without reshuffling the rest.
  _web() {
    if (this._webCache && this._webCache.nodes === this.nodes) return this._webCache;
    const prev = this._webCache || null;
    const nodes = this.nodes;
    const N = nodes.length;
    const counts = new Map();
    for (const n of nodes) counts.set(n.group, (counts.get(n.group) || 0) + 1);
    const groups = [...counts.keys()].sort((a, b) => a - b);
    const H = groups.length;
    const hubOf = new Map(groups.map((g, i) => [g, N + i]));
    const M = N + H;
    const x = new Float64Array(M), y = new Float64Array(M);
    const R = groups.map((g) => 3 + 1.1 * Math.sqrt(counts.get(g)));    // each topic's radius (measured as it settles)
    const mass = new Float64Array(M).fill(1);

    // links: [a, b, rest, stiffness]
    const links = [];
    const cross = new Map(); // "ga|gb" -> how many memories link to a chat in another topic
    for (let i = 0; i < N; i++) {
      const n = nodes[i];
      const hub = hubOf.get(n.group);
      let parent = -1;
      if (n.kind === 'memory') {
        for (const sid of n.item.sources || []) {
          const c = this.nodeMap.get(sid);
          if (!c || c.kind !== 'chat') continue;
          if (c.group === n.group) { parent = c.idx; break; }
          const key = n.group < c.group ? `${n.group}|${c.group}` : `${c.group}|${n.group}`;
          cross.set(key, (cross.get(key) || 0) + 1);
        }
      }
      if (parent >= 0) links.push([i, parent, 1.6, 0.5]);
      else links.push([i, hub, n.kind === 'chat' ? 4.4 : 3.4, n.kind === 'chat' ? 0.3 : 0.2]);
    }
    groups.forEach((g, gi) => { mass[N + gi] = 4 + Math.sqrt(counts.get(g)); });
    const hubLinks = [...cross.entries()].map(([k, w]) => { const [a, b] = k.split('|').map(Number); return [groups.indexOf(a), groups.indexOf(b), w]; })
      .filter(([a, b]) => a >= 0 && b >= 0);

    // start: earlier positions where we have them, else hubs on a sunflower and entries near their parent
    const total = Math.sqrt(N + 1);
    let warm = 0;
    groups.forEach((g, gi) => {
      const id = this.clusterInfo[g]?.id;
      const old = prev?.hubPos.get(id);
      if (old) { x[N + gi] = old[0]; y[N + gi] = old[1]; return; }
      const a = gi * 2.39996, r = 6 + 3.4 * total * Math.sqrt((gi + 0.5) / Math.max(H, 1));
      x[N + gi] = Math.cos(a) * r * (this.tall ? 0.66 : 1); y[N + gi] = Math.sin(a) * r * (this.tall ? 1.2 : 1);
    });
    const placed = new Uint8Array(M);
    for (let gi = 0; gi < H; gi++) placed[N + gi] = 1;
    const seedAround = (i, j, rad) => { const r = rng(hashStr(nodes[i].id) ^ 0x5bd1); const a = r() * Math.PI * 2, d = rad * (0.4 + r() * 0.6); x[i] = x[j] + Math.cos(a) * d; y[i] = y[j] + Math.sin(a) * d; };
    for (let i = 0; i < N; i++) { const old = prev?.prevRaw?.get(nodes[i].id); if (old) { x[i] = old[0]; y[i] = old[1]; placed[i] = 1; warm++; } }
    for (const pass of [0, 1]) {
      for (const [a, b, rest] of links) {
        if (placed[a] || (!placed[b] && pass === 0)) continue;
        seedAround(a, b, rest * (b >= N ? 2 : 1.2));
        placed[a] = 1;
      }
    }
    const warmStart = warm > N * 0.85;
    const iters = warmStart ? 45 : N > 4000 ? 160 : 240;

    // the simulation: position-based, so it stays stable at any size.
    // Inside a topic: springs along the links and short-range repulsion between dots.
    // Between topics: each topic moves as one piece, so its hub stays in the middle of its dots.
    const members = groups.map(() => []);
    for (let i = 0; i < N; i++) members[hubOf.get(nodes[i].group) - N].push(i);
    const CELL = 2.2, REP = 2.2;
    const grid = new Map();
    const keyOf = (cx, cy) => cx * 73856093 ^ cy * 19349663;
    const sx = new Float64Array(H), sy = new Float64Array(H);
    const reach = () => {
      for (let gi = 0; gi < H; gi++) {
        const hx = x[N + gi], hy = y[N + gi];
        let s2 = 0;
        for (const i of members[gi]) s2 += (x[i] - hx) ** 2 + (y[i] - hy) ** 2;
        R[gi] = 1.5 + 1.55 * Math.sqrt(s2 / Math.max(members[gi].length, 1));
      }
    };
    const shiftGroups = () => {
      for (let gi = 0; gi < H; gi++) {
        if (!sx[gi] && !sy[gi]) continue;
        x[N + gi] += sx[gi]; y[N + gi] += sy[gi];
        for (const i of members[gi]) { x[i] += sx[gi]; y[i] += sy[gi]; }
        sx[gi] = 0; sy[gi] = 0;
      }
    };
    for (let it = 0; it < iters; it++) {
      const alpha = 0.6 * (1 - it / iters) + 0.05;
      // springs
      for (const [a, b, rest, k] of links) {
        const dx = x[b] - x[a], dy = y[b] - y[a];
        const d = Math.hypot(dx, dy) || 1e-3;
        const f = ((d - rest) / d) * k * Math.min(1, alpha * 1.6);
        const wa = mass[b] / (mass[a] + mass[b]), wb = 1 - wa;
        x[a] += dx * f * wa; y[a] += dy * f * wa;
        x[b] -= dx * f * wb; y[b] -= dy * f * wb;
      }
      // short-range repulsion between entries (a hashed grid keeps this linear)
      grid.clear();
      for (let i = 0; i < N; i++) {
        const k = keyOf(Math.floor(x[i] / CELL), Math.floor(y[i] / CELL));
        let cell = grid.get(k);
        if (!cell) grid.set(k, (cell = []));
        cell.push(i);
      }
      for (let i = 0; i < N; i++) {
        const cx = Math.floor(x[i] / CELL), cy = Math.floor(y[i] / CELL);
        for (let ox = -1; ox <= 1; ox++) for (let oy = -1; oy <= 1; oy++) {
          const cell = grid.get(keyOf(cx + ox, cy + oy));
          if (!cell) continue;
          for (const j of cell) {
            if (j <= i) continue;
            let dx = x[j] - x[i], dy = y[j] - y[i];
            let d2 = dx * dx + dy * dy;
            if (d2 >= REP * REP) continue;
            if (d2 < 1e-6) { dx = (i % 7) * 0.01 + 0.01; dy = (j % 5) * 0.01; d2 = dx * dx + dy * dy; }
            const d = Math.sqrt(d2);
            const push = ((REP - d) / d) * 0.3 * (0.35 + alpha);
            x[i] -= dx * push; y[i] -= dy * push;
            x[j] += dx * push; y[j] += dy * push;
          }
        }
        // entries keep a little room around their own hub
        const hi = hubOf.get(nodes[i].group);
        const hx = x[i] - x[hi], hy = y[i] - y[hi];
        const hd = Math.hypot(hx, hy) || 1e-3;
        if (hd < 2.4) { const f = (2.4 - hd) / hd * 0.5; x[i] += hx * f; y[i] += hy * f; }
      }
      if (it % 6 === 0) reach();
      // topics keep their distance; linked topics drift together; everything drifts to the middle
      let px = 1, py = 1;
      if (this.tall) { // a phone is taller than it is wide: pull in whichever way it sticks out
        let ax = 1, ay = 1;
        for (let a = 0; a < H; a++) { ax = Math.max(ax, Math.abs(x[N + a]) + R[a]); ay = Math.max(ay, Math.abs(y[N + a]) + R[a]); }
        const off = THREE.MathUtils.clamp((ax / ay / 0.62) ** 2, 0.2, 5);
        px = 1.5 * off; py = 1.5 / off;
      }
      for (let a = 0; a < H; a++) {
        sx[a] -= x[N + a] * 0.006 * alpha * px; sy[a] -= y[N + a] * 0.006 * alpha * py;
        for (let b = a + 1; b < H; b++) {
          const dx = x[N + b] - x[N + a], dy = y[N + b] - y[N + a];
          const d = Math.hypot(dx, dy) || 1e-3;
          const want = R[a] + R[b] + 3.5;
          if (d < want) {
            const f = ((want - d) / d) * 0.25 * Math.min(1, alpha * 2 + 0.25);
            sx[a] -= dx * f; sy[a] -= dy * f;
            sx[b] += dx * f; sy[b] += dy * f;
          }
        }
      }
      for (const [a, b, w] of hubLinks) {
        const dx = x[N + b] - x[N + a], dy = y[N + b] - y[N + a];
        const d = Math.hypot(dx, dy) || 1e-3;
        const rest = R[a] + R[b] + 5;
        if (d <= rest) continue;
        const f = ((d - rest) / d) * Math.min(0.05, 0.01 * w) * alpha;
        sx[a] += dx * f; sy[a] += dy * f;
        sx[b] -= dx * f; sy[b] -= dy * f;
      }
      shiftGroups();
    }

    // centre it, keep a slight depth for parallax, and remember what we did
    let mx = 0, my = 0;
    for (let i = 0; i < M; i++) { mx += x[i]; my += y[i]; }
    mx /= Math.max(M, 1); my /= Math.max(M, 1);
    const pos = new Map();
    let ex = 1, ey = 1;
    for (let i = 0; i < N; i++) {
      const px = x[i] - mx, py = y[i] - my;
      ex = Math.max(ex, Math.abs(px)); ey = Math.max(ey, Math.abs(py));
      pos.set(nodes[i].id, [px, py, (rng(hashStr(nodes[i].id) ^ 0x77)() - 0.5) * 1.6]);
    }
    const hubs = [];
    const hubPos = new Map();
    groups.forEach((g, gi) => {
      const info = this.clusterInfo[g];
      if (!info) return;
      const hx = x[N + gi] - mx, hy = y[N + gi] - my;
      // how far its own entries reach, for focusing and labels
      let reach = 2;
      for (let i = 0; i < N; i++) if (nodes[i].group === g) reach = Math.max(reach, Math.hypot(x[i] - mx - hx, y[i] - my - hy));
      info.webR = reach;
      hubs.push({ g, x: hx, y: hy, count: counts.get(g), id: info.id });
      hubPos.set(info.id, [hx + mx, hy + my]);
      ex = Math.max(ex, Math.abs(hx)); ey = Math.max(ey, Math.abs(hy));
    });
    const { pos3, bound } = this._webBalls(hubs, links);
    // keep un-centred positions for the next warm start
    const raw = new Map();
    for (let i = 0; i < N; i++) raw.set(nodes[i].id, [x[i], y[i]]);
    // pos is centred for drawing; prevRaw is what the next layout starts from
    this._webCache = { nodes, pos, pos3, bound, prevRaw: raw, hubPos, hubs, links, extent: [ex, ey], groups };
    this._webSync();
    return this._webCache;
  }

  /** The 3D web: each topic is a ball of evenly spread dots, and the balls pack together in space. */
  _webBalls(hubs, links) {
    const nodes = this.nodes, N = nodes.length;
    const kids = new Map(); // chat index -> its memories
    const childOf = new Set();
    for (const l of links) if (l[1] < N) { if (!kids.has(l[1])) kids.set(l[1], []); kids.get(l[1]).push(l[0]); childOf.add(l[0]); }
    const members = new Map(hubs.map((h) => [h.g, []]));
    for (let i = 0; i < N; i++) members.get(nodes[i].group)?.push(i);
    const GOLD = Math.PI * (3 - Math.sqrt(5));
    const shell = (n, turn) => Array.from({ length: n }, (_, i) => {
      const y = n === 1 ? 0 : 1 - (2 * (i + 0.5)) / n, r = Math.sqrt(1 - y * y), a = i * GOLD + turn;
      return new THREE.Vector3(Math.cos(a) * r, y, Math.sin(a) * r);
    });
    const dir = new Map(), rad = new Map();
    for (const h of hubs) {
      const all = members.get(h.g);
      const turn = rng(hashStr(String(h.id)))() * Math.PI * 2;
      // chats that hold memories sit inside the ball; everything else is spread over its surface
      const inner = all.filter((i) => kids.has(i)), outer = all.filter((i) => !kids.has(i));
      h.r3 = Math.max(1.5, 1.75 * Math.sqrt(outer.length / (4 * Math.PI)));
      shell(inner.length, turn).forEach((d, k) => { dir.set(inner[k], d); rad.set(inner[k], h.r3 * 0.6); });
      const slots = shell(outer.length, turn + 1);
      const free = new Set(slots.keys());
      const take = (i, k) => { free.delete(k); dir.set(i, slots[k]); rad.set(i, h.r3 * (0.97 + 0.06 * rng(hashStr(nodes[i].id))())); };
      // a chat's memories take the nearest open places, so each little family stays together
      for (const c of inner) {
        const d = dir.get(c);
        const near = [...free].map((k) => [k, slots[k].dot(d)]).sort((p, q) => q[1] - p[1]);
        kids.get(c).forEach((i, j) => { if (near[j]) take(i, near[j][0]); });
      }
      const rest = free.values();
      for (const i of [...outer].filter((i) => !childOf.has(i) || !dir.has(i))) { const k = rest.next(); if (!k.done) take(i, k.value); }
    }
    // pack the balls: start from the flat map (so neighbours stay neighbours), add depth, then settle
    const H = hubs.length;
    const total = Math.cbrt(hubs.reduce((t, h) => t + (h.r3 + 2) ** 3, 0)) * 1.5;
    const span = Math.max(1, ...hubs.map((h) => Math.hypot(h.x, h.y)));
    for (const h of hubs) h.c3 = new THREE.Vector3(h.x / span * total, h.y / span * total, (rng(hashStr(String(h.id)) ^ 0x3d3d)() - 0.5) * total * 1.5);
    const d = new THREE.Vector3();
    for (let it = 0; it < 260; it++) {
      let kx = 0.992, ky = 0.988, kz = 0.972;
      if (this.tall) {
        let ax = 1, ay = 1;
        for (const h of hubs) { ax = Math.max(ax, Math.hypot(h.c3.x, h.c3.z * 0.7) + h.r3); ay = Math.max(ay, Math.abs(h.c3.y) + h.r3); }
        const off = THREE.MathUtils.clamp(ax / ay / 0.6, 0.3, 3);
        kx = 1 - 0.014 * off; ky = 1 - 0.014 / off; kz = Math.min(kx, 0.974);
      }
      for (const h of hubs) { h.c3.x *= kx; h.c3.y *= ky; h.c3.z *= kz; }
      for (let i = 0; i < H; i++) for (let j = i + 1; j < H; j++) {
        const p = hubs[i], q = hubs[j];
        const want = (p.r3 + q.r3) * 1.12 + 4;
        d.subVectors(q.c3, p.c3);
        let len = d.length();
        if (len >= want) continue;
        if (len < 1e-3) { d.set(1, 0.3 * (i + 1), 0.2 * (j + 1)); len = d.length(); }
        const push = (want - len) / len, mp = p.r3 ** 2, mq = q.r3 ** 2;
        p.c3.addScaledVector(d, -push * mq / (mp + mq));
        q.c3.addScaledVector(d, push * mp / (mp + mq));
      }
    }
    const lo = new THREE.Vector3(Infinity, Infinity, Infinity), hi = new THREE.Vector3(-Infinity, -Infinity, -Infinity);
    for (const h of hubs) { lo.min(h.c3.clone().subScalar(h.r3)); hi.max(h.c3.clone().addScalar(h.r3)); }
    const mid = H ? lo.clone().add(hi).multiplyScalar(0.5) : new THREE.Vector3();
    const bound = { across: 4, up: 4 };
    const at = new Map();
    for (const h of hubs) {
      h.c3.sub(mid);
      at.set(h.g, h);
      bound.across = Math.max(bound.across, Math.hypot(h.c3.x, h.c3.z) + h.r3);
      bound.up = Math.max(bound.up, Math.abs(h.c3.y) + h.r3);
    }
    const pos3 = new Map();
    for (let i = 0; i < N; i++) {
      const h = at.get(nodes[i].group);
      if (!h || !dir.has(i)) { pos3.set(nodes[i].id, h ? v3(h.c3) : [0, 0, 0]); continue; }
      const v = dir.get(i), r = rad.get(i);
      pos3.set(nodes[i].id, [h.c3.x + v.x * r, h.c3.y + v.y * r, h.c3.z + v.z * r]);
    }
    return { pos3, bound };
  }

  /** How far back the camera stands so the whole web fits the map's current shape. */
  _webFitRadius() {
    const W = this._webCache;
    if (!W) return MODE_CFG.web.cam.radius;
    const [ex, ey] = W.extent;
    const t = Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2));
    const aspect = Math.max(this.camera.aspect || 1, 0.3);
    if (this.tall) return THREE.MathUtils.clamp(this.web3d ? this._fitBox(W.bound.across * 2, W.bound.up * 2.2) + W.bound.across * 0.3 : this._fitBox(ex * 2 + 5, ey * 2 + 7), 24, 900);
    if (this.web3d) return THREE.MathUtils.clamp(Math.max(W.bound.up * 1.15 / t, W.bound.across / (t * aspect)) * 1.04 + W.bound.across * 0.3, 24, 900);
    return THREE.MathUtils.clamp(Math.max(ey / t, ex / (t * aspect)) * 1.12 + 6, 30, 900);
  }

  _webSegments() {
    const W = this._web();
    const segs = [];
    const meta = (a, b) => ({ born: Math.max(a.born, b?.born ?? -1000), group: a.group, t: Math.max(a.u, b?.u ?? 0) });
    const N = this.nodes.length;
    const hubPos = new Map(W.hubs.map((h) => [h.g, this.web3d ? h.c3.clone() : new THREE.Vector3(h.x, h.y, 0)]));
    const thin = this.web3d ? 0.6 : !this.linksOn ? 1 : this.tall ? 0.7 : 1.35; // spokes overlap inside a ball, so they step back
    for (const [a, b] of W.links) {
      const na = this.nodes[a];
      if (!na) continue;
      if (b >= N) {
        const hp = hubPos.get(na.group);
        if (hp) segs.push(seg(na.pos, hp, (na.kind === 'chat' ? 0.2 : 0.11) * thin, GREY, meta(na)));
      } else {
        const nb = this.nodes[b];
        if (nb && !this.linksOn) segs.push(seg(na.pos, nb.pos, 0.17, GREY, meta(na, nb)));
      }
    }
    // memories whose chat sits in another topic: the threads that tie topics together
    for (const n of this.nodes) {
      if (n.kind !== 'memory' || this.linksOn) continue;
      for (const sid of n.item.sources || []) {
        const c = this.nodeMap.get(sid);
        if (c && c.kind === 'chat' && c.group !== n.group) segs.push(seg(n.pos, c.pos, this.web3d ? 0.15 : 0.06, GREY, { ...meta(n, c), group: -9 }));
      }
    }
    return segs;
  }

  /** A colour as bright as the Brain's and leaning a little to white; the hue, and what it stands for, stays. */
  _tint(c, white = DOT.white) { const top = Math.max(...c, 0.01); return this.fine ? c.map((v) => v / top + (1 - v / top) * white) : c; }

  _layoutData(mode) {
    const N = this.nodes.length;
    const pos = new Float32Array(Math.max(N, 1) * 3), col = new Float32Array(Math.max(N, 1) * 3);
    const put = (n, p, c) => {
      n.pos = p instanceof THREE.Vector3 ? p.clone() : new THREE.Vector3(...p);
      pos.set(v3(n.pos), n.idx * 3);
      col.set(this.families[mode] ? c : this._tint(c), n.idx * 3);
    };
    if (mode === 'galaxy') {
      // the graph look colours every dot by its kind; the space look by who it came from
      const graph = this.look === 'graph';
      for (const n of this.nodes) put(n, n.gpos, graph ? KIND_RGB[n.kindIdx] : n.color);
    } else if (mode === 'web') {
      const W = this._web();
      const P = this.web3d ? W.pos3 : W.pos;
      for (const n of this.nodes) put(n, P.get(n.id) || [0, 0, 0], KIND_RGB[n.kindIdx]);
    } else if (this.families[mode]) {
      const p = this._planBrain(mode);
      for (const n of this.nodes) put(n, p.seat.get(n.id) || (this.families[mode].live ? n.pos : [0, 0, 0]), p.colour(n)); // a hidden entry waits where it was
    } else if (mode === 'brain') {
      for (const n of this.nodes) {
        const info = this.clusterInfo[n.group];
        const r = rng(hashStr(n.id) ^ 0x9e37);
        const jitter = randDir(r).multiplyScalar(this.neural ? THREE.MathUtils.clamp(0.28 + 1.25 * Math.sqrt(info.count / this.nodes.length), 0.36, 0.98) : 0.62);
        const lateral = info.region.lateral.clone().add(jitter).normalize();
        lateral.x = Math.max(lateral.x, -0.15);
        // a memory settles beside the chat it came from, like a nerve cell and its branches
        const chat = this.neural && n.kind === 'memory' && (n.item.sources || []).map((s) => this.nodeMap.get(s)).find((c) => c?.kind === 'chat' && c.group === n.group);
        if (chat && chat.lateral) lateral.copy(chat.lateral).add(randDir(r).multiplyScalar(0.1 + 0.16 * r())).normalize();
        n.lateral = lateral;
        const p = cortex(toWorld(lateral, info.region.side), info.region.side, r() * 0.18);
        put(n, p, scale3(KIND_RGB[n.kindIdx], 1.05));
      }
    } else if (mode === 'threads') {
      const { yOf, gap } = this._lanes();
      const tame = this.tall ? THREE.MathUtils.clamp(gap / 7, 0.3, 1) : 1; // close lanes stay clear of each other
      for (const n of this.nodes) {
        const [a, b, c] = n.rand;
        const ly = yOf.get(n.group) ?? 0;
        const wave = 1.25 * Math.sin(n.u * Math.PI * 3 + n.group * 1.7) + 0.55 * Math.sin(n.u * Math.PI * 9.3 + n.group);
        put(n, [this._timeX(n.u), ly + (wave + gauss(rng(hashStr(n.id) ^ 7)) * 0.45) * tame, (c - 0.5) * 4 + (a - 0.5)], KIND_RGB[n.kindIdx]);
        void b;
      }
    } else if (mode === 'strata') {
      const { L, layerOf } = this._strata();
      const g = this._geo.strata, h = g.h / L;
      for (const n of this.nodes) {
        const [a, b, c] = n.rand;
        const li = layerOf(n.t);
        put(n, [g.x0 + g.w * a, g.y0 + (li + 0.12 + 0.76 * b) * h, (c - 0.5) * 10], spectral(L === 1 ? 0.5 : li / (L - 1), 0.62));
      }
    } else if (mode === 'loop') {
      const { L, layerOf } = this._strata(10);
      const g = this._geo.loop.rec, h = g[3] / L;
      for (const n of this.nodes) {
        const [a, b, c] = n.rand;
        const li = layerOf(n.t);
        put(n, [g[0] + g[1] * a, g[2] + (li + 0.12 + 0.76 * b) * h, (c - 0.5) * 3], spectral(L === 1 ? 0.5 : li / (L - 1), 0.62));
      }
    } else if (mode === 'rings') {
      for (const n of this.nodes) put(n, this._ringPos(n), this._ringColor(n.t));
    }
    return { pos, col };
  }

  _layoutDust(mode) {
    const cacheable = mode === 'galaxy' || mode === 'brain' || mode === 'threads' || mode === 'web';
    if (cacheable && this.dustCache[mode]) return this.dustCache[mode];
    const pos = new Float32Array(DUST * 3), col = new Float32Array(DUST * 3);
    const r = rng(mode === 'galaxy' ? 42 : hashStr(mode));
    const set = (i, p, c) => { pos.set(v3(p), i * 3); col.set(c, i * 3); };
    // a deep, faint field behind the flat layouts
    const field = (i, dim = 1) => {
      const b = (0.12 + r() * 0.25) * dim;
      set(i, [(r() - 0.5) * this._geo.field[0], (r() - 0.5) * this._geo.field[1], -35 - r() * 70], [b, b * 0.97, b * 0.92]);
    };
    if (mode === 'galaxy') {
      for (let i = 0; i < DUST; i++) {
        let p;
        const k = r();
        if (k < 0.42) {
          const rad = 14 + Math.abs(gauss(r)) * 30;
          const a = r() * Math.PI * 2;
          p = new THREE.Vector3(Math.cos(a) * rad, gauss(r) * (2 + rad * 0.12), Math.sin(a) * rad);
        } else if (k < 0.78) {
          const s = SLOTS[Math.floor(r() * 14)];
          p = s.clone().add(randDir(r).multiplyScalar(Math.abs(gauss(r)) * 9));
        } else {
          p = randDir(r).multiplyScalar(30 + r() * 110);
          p.y *= 0.7;
        }
        const warm = r();
        const b = 0.25 + r() * 0.55;
        set(i, p, [b, b * (0.92 + warm * 0.06), b * (0.8 + (1 - warm) * 0.25)]);
      }
    } else if (mode === 'brain') {
      for (let i = 0; i < DUST; i++) {
        const k = r();
        let p;
        if (k < 0.8) {
          const side = r() < 0.5 ? -1 : 1;
          p = cortex(randDir(r), side, Math.pow(r(), 2.2) * 0.75);
        } else if (k < 0.93) p = cerebellum(r);
        else if (k < 0.97) p = brainStem(r);
        else { field(i, 0.8); continue; }
        const hgt = THREE.MathUtils.clamp((13 - p.y) / 30, 0, 1);
        const fb = THREE.MathUtils.clamp((p.z + 19) / 38, 0, 1);
        const hue = (hgt * 0.62 + (1 - fb) * 0.38 + (r() - 0.5) * 0.16 + 1) % 1;
        set(i, p, scale3(spectral(hue, 0.56), 0.42 + r() * 0.32));
      }
    } else if (mode === 'web' && this.web3d) {
      const R = this._webFitRadius();
      for (let i = 0; i < DUST; i++) {
        const b = 0.1 + r() * 0.3;
        set(i, randDir(r).multiplyScalar(R * (0.5 + r() * 1.3)), [b, b, b * 1.05]);
      }
    } else if (mode === 'threads' || mode === 'web') {
      for (let i = 0; i < DUST; i++) field(i, mode === 'web' ? 0.6 : 1);
    } else if (mode === 'strata') {
      const { L } = this._strata();
      const g = this._geo.strata, h = g.h / L;
      for (let i = 0; i < DUST; i++) {
        if (i < 1500) {
          // the fabric of each layer: faint and fine, so real entries stand out
          const li = Math.floor(r() * L);
          set(i, [g.x0 + g.w * r(), g.y0 + (li + 0.1 + 0.8 * r()) * h, (r() - 0.5) * 10], scale3(spectral(L === 1 ? 0.5 : li / (L - 1), 0.55), 0.16 + r() * 0.12));
        } else field(i);
      }
    } else if (mode === 'loop') {
      const { L } = this._strata(10);
      const { grid, held, rec } = this._geo.loop;
      const h = rec[3] / L;
      let i = 0;
      for (let row = 0; row < 7; row++) for (let colI = 0; colI < 7; colI++, i++) {
        set(i, [grid[0] + colI * 1.9, grid[1] - row * 1.9, 0], [0.55, 0.55, 0.6]);        // untested grid
      }
      for (; i < 49 + 140; i++) {                                                 // what held
        const a = r() * Math.PI * 2, rr = Math.sqrt(r()) * (held[2] - 0.8);
        set(i, [held[0] + Math.cos(a) * rr, held[1] + Math.sin(a) * rr, 0], [0.42, 0.42, 0.46]);
      }
      for (; i < 49 + 140 + 900; i++) {                                           // the record's fabric
        const li = Math.floor(r() * L);
        set(i, [rec[0] + rec[1] * r(), rec[2] + (li + 0.1 + 0.8 * r()) * h, (r() - 0.5) * 3], scale3(spectral(L === 1 ? 0.5 : li / (L - 1), 0.55), 0.16 + r() * 0.1));
      }
      for (; i < DUST; i++) field(i);
    } else if (mode === 'rings') {
      // the wheel's grain: faint points coloured by the month at their radius
      const { rOf, R1 } = this._rings();
      const { t0, t1 } = this.domain;
      for (let i = 0; i < DUST; i++) {
        if (i < 1900) {
          const u = r();
          const ang = r() * Math.PI * 2;
          const rad = rOf(u) + (r() - 0.5) * 0.7;
          set(i, [Math.cos(ang) * rad, Math.sin(ang) * rad, (r() - 0.5) * 1.6], scale3(this._ringColor(t0 + u * (t1 - t0)), 0.13 + r() * 0.12));
        } else if (i < 2300) {
          const ang = r() * Math.PI * 2, rad = R1 + 1.2 + Math.abs(gauss(r)) * 2.2;  // a soft halo at the rim
          set(i, [Math.cos(ang) * rad, Math.sin(ang) * rad, (r() - 0.5) * 2], [0.16, 0.15, 0.14]);
        } else field(i, 0.8);
      }
    }
    if (this.look === 'graph') {
      // grey grain: in the graph look only the entries themselves carry colour
      for (let i = 0; i < DUST; i++) {
        const k = i * 3;
        const l = col[k] * 0.3 + col[k + 1] * 0.59 + col[k + 2] * 0.11;
        for (let j = 0; j < 3; j++) col[k + j] = (col[k + j] * 0.12 + l * 0.88) * 0.75;
      }
    }
    const out = { pos, col };
    if (cacheable) this.dustCache[mode] = out;
    return out;
  }

  // ---------------------------------------------------------- per-mode lines, guides, decor, labels
  _dataSegments(mode) {
    const segs = [];
    const byGroup = new Map();
    for (const n of this.nodes) {
      if (!byGroup.has(n.group)) byGroup.set(n.group, []);
      byGroup.get(n.group).push(n);
    }
    const meta = (a, b) => ({ born: Math.max(a.born, b.born), group: a.group, t: Math.max(a.u, b.u) });
    const LINE = this.look === 'graph' ? GREY : WHITE;
    if (mode === 'web') return this._webSegments();
    if (this.families[mode]) return this.plan?.lines || segs; // its body and the neural links say enough
    if (mode === 'galaxy' || mode === 'brain') {
      const base = mode === 'galaxy' ? (this.fine ? 0.04 : 0.11) : 0.075;
      for (const list of byGroup.values()) {
        for (const n of list) {
          let best = null, bd = Infinity, second = null, sd = Infinity;
          for (const o of list) {
            if (o === n) continue;
            const d = n.pos.distanceToSquared(o.pos);
            if (d < bd) { second = best; sd = bd; best = o; bd = d; } else if (d < sd) { second = o; sd = d; }
          }
          if (best) segs.push(seg(n.pos, best.pos, base, LINE, meta(n, best)));
          if (second && n.seed > 0.6 && sd < 40) segs.push(seg(n.pos, second.pos, base * 0.55, LINE, meta(n, second)));
          if (mode === 'galaxy' && n.kind === 'memory' && !this.linksOn) {
            for (const s of n.item.sources || []) {
              const chat = this.nodeMap.get(s);
              if (chat && chat.group === n.group && chat !== best && n.pos.distanceToSquared(chat.pos) < 64) segs.push(seg(n.pos, chat.pos, 0.035, LINE, meta(n, chat)));
            }
          }
        }
      }
    } else if (mode === 'threads') {
      // each topic is one thread through time
      for (const list of byGroup.values()) {
        const sorted = list.slice().sort((a, b) => a.t - b.t);
        for (let i = 1; i < sorted.length; i++) {
          const a = sorted[i - 1], b = sorted[i];
          segs.push(seg(a.pos, b.pos, 0.3, KIND_RGB[a.kindIdx], { ...meta(a, b), col2: KIND_RGB[b.kindIdx] }));
        }
      }
    } else if (mode === 'rings') {
      // threads grow outward through each slice, oldest to newest
      for (const list of byGroup.values()) {
        const lanes = new Map();
        for (const n of list) { if (!lanes.has(n.lane)) lanes.set(n.lane, []); lanes.get(n.lane).push(n); }
        for (const lane of lanes.values()) {
          lane.sort((a, b) => a.t - b.t);
          for (let i = 1; i < lane.length; i++) {
            const a = lane[i - 1], b = lane[i];
            segs.push(seg(a.pos, b.pos, 0.16, this._ringColor(a.t), { ...meta(a, b), col2: this._ringColor(b.t) }));
          }
        }
      }
    }
    return segs;
  }

  _guideSegments(mode) {
    if (this.families[mode]) return this.plan?.guides || [];
    const segs = [];
    const G = (a, b, alpha, col) => segs.push(seg(a, b, alpha, col || (this.look === 'graph' ? GREY : undefined)));
    const circle = (r, alpha, n = 144, dashed = false) => {
      for (let i = 0; i < n; i += dashed ? 2 : 1) {
        const a0 = (i / n) * Math.PI * 2, a1 = ((i + 1) / n) * Math.PI * 2;
        G([Math.cos(a0) * r, Math.sin(a0) * r, 0], [Math.cos(a1) * r, Math.sin(a1) * r, 0], alpha);
      }
    };
    if (mode === 'rings') {
      const { slices, rOf, R0, R1, bounds, gap } = this._rings();
      const { t0, t1 } = this.domain;
      for (const t of bounds) if (t > t0) circle(rOf((t - t0) / (t1 - t0)), 0.075);
      if (this.tall) { // the rim carries each topic's colour, the one beside its name in the key
        for (const [g, s] of slices) {
          const col = topicRGB(g), n = Math.max(2, Math.ceil(s.span / 0.05));
          for (let i = 0; i < n; i++) {
            const a0 = s.a0 - (s.span * i) / n, a1 = s.a0 - (s.span * (i + 1)) / n, r = R1 + 1.1;
            segs.push(seg([Math.cos(a0) * r, Math.sin(a0) * r, 0], [Math.cos(a1) * r, Math.sin(a1) * r, 0], 0.85, col, { group: g }));
          }
        }
      } else circle(R1 + 0.9, 0.22);
      circle(R0 - 0.9, 0.16, 72, true);
      for (const s of slices.values()) {
        const a = s.a0 + gap / 2;
        G([Math.cos(a) * (R0 - 0.4), Math.sin(a) * (R0 - 0.4), 0], [Math.cos(a) * (R1 + 1.6), Math.sin(a) * (R1 + 1.6), 0], 0.07);
      }
      return segs;
    }
    if (mode === 'threads') {
      const { t0, t1 } = this.domain;
      const { x0, x1, axis } = this._geo.threads;
      G([x0, axis, 0], [x1, axis, 0], 0.32);
      const unit = pickUnit(t1 - t0, this.tall ? 5 : 8);
      for (const t of boundaries(t0, t1, unit)) {
        if (t < t0) continue;
        const x = this._timeX((t - t0) / (t1 - t0));
        G([x, axis, 0], [x, axis - 0.9, 0], 0.4);
      }
      for (const y of this._lanes().yOf.values()) G([x0, y, -1], [x1, y, -1], 0.035);
    } else if (mode === 'strata') {
      const { L } = this._strata();
      const g = this._geo.strata, h = g.h / L, x0 = g.x0 - 0.6, x1 = g.x0 + g.w + 0.6;
      for (let i = 0; i <= L; i++) G([x0, g.y0 + i * h, 5.2], [x1, g.y0 + i * h, 5.2], i === 0 ? 0.3 : 0.06);
      if (!this.tall) G([x0 - 1, g.y0, 5.2], [x0 - 1, g.y0 + g.h, 5.2], 0.25);
      for (const s of this._sources()) {
        const c = SOURCE_RGB[s.id];
        for (const n of this.nodes) {
          if (n.source !== s.id) continue;
          segs.push(seg([s.pos.x, s.pos.y - 1.2, s.pos.z], n.pos, 0.055, c, { t: n.u, born: n.born }));
        }
      }
    } else if (mode === 'loop') {
      const geo = this._geo.loop, C = [...geo.C, 0], R = geo.R, [hx, hy, hr] = geo.held, [bx0, bx1, by0, by1] = geo.box;
      for (let i = 0; i < 72; i++) {
        const a0 = (i / 72) * Math.PI * 2, a1 = ((i + 1) / 72) * Math.PI * 2;
        G([C[0] + Math.cos(a0) * R, C[1] + Math.sin(a0) * R, 0], [C[0] + Math.cos(a1) * R, C[1] + Math.sin(a1) * R, 0], 0.5);
      }
      for (let i = 0; i < 48; i += 2) {                                   // the dashed "held" circle
        const a0 = (i / 48) * Math.PI * 2, a1 = ((i + 1) / 48) * Math.PI * 2;
        G([hx + Math.cos(a0) * hr, hy + Math.sin(a0) * hr, 0], [hx + Math.cos(a1) * hr, hy + Math.sin(a1) * hr, 0], 0.32);
      }
      const box = [[bx0, by0], [bx1, by0], [bx1, by1], [bx0, by1]];
      for (let i = 0; i < 4; i++) G([...box[i], 0], [...box[(i + 1) % 4], 0], 0.32);
      const log = [C[0] + Math.cos(Math.PI * 7 / 6) * R, C[1] + Math.sin(Math.PI * 7 / 6) * R];
      for (let y = log[1] - 0.6; y > by1 + 0.6; y -= 1.4) G([log[0], y, 0], [log[0], Math.max(y - 0.7, by1), 0], 0.35); // written back
      if (this.tall) G([log[0] - 0.6, log[1] - 0.8, 0], [hx + 1.6, hy + hr + 0.6, 0], 0.18);
      else G([C[0] + R, C[1], 0], [hx - hr, hy, 0], 0.18);
      // a selected seed: arcs from the entries it grew from up to the centre of the loop
      const s = this.seeds.find((x) => x.id === this.selectedSeed);
      if (s) {
        const magenta = [1, 0.38, 0.8];
        for (const id of (s.sources || []).slice(0, 12)) {
          const n = this.nodeMap.get(id);
          if (!n) continue;
          const a = n.pos, b = new THREE.Vector3(...C);
          const ctrl = new THREE.Vector3((a.x + b.x) / 2 - 6, Math.max(a.y, b.y) + 4, 0);
          let prev = a.clone();
          for (let k = 1; k <= 24; k++) {
            const t = k / 24;
            const p = new THREE.Vector3()
              .addScaledVector(a, (1 - t) * (1 - t)).addScaledVector(ctrl, 2 * (1 - t) * t).addScaledVector(b, t * t);
            segs.push(seg(prev, p, 0.55, magenta));
            prev = p;
          }
        }
      }
    }
    return segs;
  }

  _decorItems(mode) {
    if (this.families[mode]) return this.plan?.decor || [];
    const items = [];
    if (mode === 'web') {
      // one white hub per topic, sized by how much it holds
      const W = this._web();
      for (const h of W.hubs) items.push({ pos: this.web3d ? h.c3.clone() : new THREE.Vector3(h.x, h.y, 0.4), col: [1, 1, 1], size: 2.6 + Math.log2(1 + h.count) * 0.55 });
    } else if (mode === 'galaxy' && this.look === 'graph') {
      items.push({ pos: new THREE.Vector3(0, 0, 0), col: [1, 1, 1], size: 3.4 }); // the centre everything circles
    } else if (mode === 'strata') {
      for (const s of this._sources()) items.push({ pos: s.pos, col: SOURCE_RGB[s.id], size: 4.6 });
    } else if (mode === 'loop') {
      const { C, R, grid, held, dead } = this._geo.loop;
      for (const a of [Math.PI / 2, -Math.PI / 6, Math.PI * 7 / 6]) items.push({ pos: new THREE.Vector3(C[0] + Math.cos(a) * R, C[1] + Math.sin(a) * R, 0), col: [1, 1, 1], size: 2.6 });
      items.push({ pos: new THREE.Vector3(C[0], C[1], 0), col: [1, 0.85, 0.6], size: 3.2 });                  // the seed at the centre
      items.push({ pos: new THREE.Vector3(C[0], C[1] + R, 0), col: [1, 0.42, 0.82], size: 3.4, runner: true }); // a turn of the loop
      const untested = this.seeds.filter((s) => s.status === 'untested' || s.status === 'testing')
        .sort((a, b) => (a.status === 'testing' ? -1 : 0) - (b.status === 'testing' ? -1 : 0));
      untested.slice(0, 49).forEach((s, i) => {
        const p = new THREE.Vector3(grid[0] + (i % 7) * 1.9, grid[1] - Math.floor(i / 7) * 1.9, 0.3);
        items.push({ pos: p, col: SEED_COLOR[s.status], size: s.status === 'testing' ? 4.2 : 3.3, seed: s });
      });
      this.seeds.filter((s) => s.status === 'held').forEach((s) => {
        const r = rng(hashStr(s.id));
        const a = r() * Math.PI * 2, rr = Math.sqrt(r()) * (held[2] - 1.2);
        items.push({ pos: new THREE.Vector3(held[0] + Math.cos(a) * rr, held[1] + Math.sin(a) * rr, 0.3), col: SEED_COLOR.held, size: 3.4, seed: s });
      });
      this.seeds.filter((s) => s.status === 'dead_end').slice(0, 14).forEach((s, i) => {
        items.push({ pos: new THREE.Vector3(dead[0] + (i % 7) * 1.9, dead[1] - Math.floor(i / 7) * 1.9, 0.3), col: SEED_COLOR.dead_end, size: 2.6, seed: s });
      });
      for (const it of items) if (it.seed && it.seed.id === this.selectedSeed) it.size *= 1.6;
    }
    return items;
  }

  _modeLabelList(mode) {
    const L = [];
    const add = (text, pos, opts = {}) => L.push({ text, pos: new THREE.Vector3(...v3(pos)), align: 'center', cls: '', ...opts });
    if (this.families[mode]) { for (const t of this.plan?.ticks || []) add(t.text, t.at, { ...t, onClick: t.ids ? () => this.cb.onPart?.(t) : undefined }); return L; }
    if (mode === 'rings') {
      const { slices, rOf, R1, bounds, unit } = this._rings();
      const { t0, t1 } = this.domain;
      // ring dates along the top, skipping any too close to the last one shown
      let lastR = -9;
      for (const t of bounds) {
        if (t <= t0) continue;
        const r = rOf((t - t0) / (t1 - t0));
        if (r - lastR < 2.6) continue;
        lastR = r;
        add(unit.fmt(t), [0.5, r, 0.2], { cls: 'tick ring' });
      }
      add('oldest', [0, -0.2, 0.2], { cls: 'tick dim' });
      if (this.tall) {
        const { key } = this._rings();
        key.list.forEach((g, i) => {
          const c = this.clusterInfo[g];
          if (!c) return;
          const count = this.nodes.filter((n) => n.group === g).length;
          add(c.name, [key.x + (i % key.cols) * key.dx, key.y - Math.floor(i / key.cols) * key.dy, 0], { align: 'left', cls: 'lane key', sub: String(count), dot: topicHex(g), onClick: () => this.cb.onCluster?.(c.id) });
        });
        return L;
      }
      for (const [g, s] of slices) {
        const c = this.clusterInfo[g];
        if (!c) continue;
        const cx = Math.cos(s.mid), cy = Math.sin(s.mid);
        const align = cx > 0.25 ? 'left' : cx < -0.25 ? 'right' : 'center';
        const count = this.nodes.filter((n) => n.group === g).length;
        add(c.name, [cx * (R1 + 2.8), cy * (R1 + 2.8) + (Math.abs(cx) <= 0.25 ? Math.sign(cy) * 1 : 0), 0], { align, cls: 'lane', sub: String(count), dot: topicHex(g), onClick: () => this.cb.onCluster?.(c.id) });
      }
      return L;
    }
    if (mode === 'threads') {
      const { t0, t1 } = this.domain;
      const unit = pickUnit(t1 - t0, this.tall ? 5 : 8);
      const { x0, x1, axis } = this._geo.threads;
      for (const t of boundaries(t0, t1, unit)) {
        if (t < t0 || (this.tall && (t - t0) / (t1 - t0) > 0.9)) continue;
        add(unit.fmt(t), [this._timeX((t - t0) / (t1 - t0)), axis - 2.3, 0], { cls: 'tick' });
      }
      add('now', [x1 - (this.tall ? 1 : 0), axis - 2.3, 0], { cls: 'tick dim' });
      const { yOf, gap } = this._lanes();
      for (const [g, y] of yOf) {
        const c = this.clusterInfo[g];
        const count = this.nodes.filter((n) => n.group === g).length;
        // a phone has no room for a column of names: each one sits just above its own thread
        add(c.name, this.tall ? [x0, y + Math.min(gap * 0.42, 2), 0] : [x0 - 1.5, y, 0], { align: this.tall ? 'left' : 'right', cls: 'lane', sub: String(count), onClick: () => this.cb.onCluster?.(c.id) });
      }
    } else if (mode === 'strata') {
      const { bounds, L: n, unit } = this._strata();
      const g = this._geo.strata, h = g.h / n;
      const every = Math.ceil(n / (this.tall ? 14 : 9));
      bounds.forEach((t, i) => { if (i % every === 0 || i === n - 1) add(unit.fmt(t), this.tall ? [g.x0 + 0.2, g.y0 + (i + 1) * h - 1.2, 5.2] : [g.x0 - 2.6, g.y0 + (i + 0.5) * h, 5.2], { align: this.tall ? 'left' : 'right', cls: this.tall ? 'tick in' : 'tick' }); });
      for (const s of this._sources()) add(SOURCES[s.id].label, [s.pos.x, s.pos.y + 2.6, s.pos.z], { cls: 'src', sub: String(s.count), dot: SOURCES[s.id].color });
      if (this.tall) return L;
      add('where each entry came from', [-38.6, 27, 0], { align: 'left', cls: 'cap' });
      add('newest layer on top', [38.6, 13.2, 5.2], { align: 'right', cls: 'cap' });
    } else if (mode === 'loop') {
      const { C, R, held, grid, dead, box, rec } = this._geo.loop;
      const gx = grid[0] + 5.7; // the middle of the grid
      const at = (a, d) => [C[0] + Math.cos(a) * (R + d), C[1] + Math.sin(a) * (R + d), 0];
      add('Idea', at(Math.PI / 2, 2.2), { cls: 'cap' });
      add('Try', at(-Math.PI / 6, 2.6), { align: 'left', cls: 'cap' });
      add('Learn', at(Math.PI * 7 / 6, 2.6), { align: 'right', cls: 'cap' });
      add('Start', [C[0] + 2.4, C[1], 0], { align: 'left', cls: 'cap dim' });
      add('Kept', [held[0], held[1] + held[2] + 2, 0], { cls: 'cap' });
      add('Not tried yet', [gx, grid[1] + (this.tall ? 2.4 : 2.9), 0], { cls: 'cap' });
      if (this.seeds.some((s) => s.status === 'dead_end')) add('Dead ends', [gx, dead[1] + 2.1, 0], { cls: 'cap dim' });
      add('Your brain', this.tall ? [box[1], box[3] + 1.4, 0] : [box[0], box[3] + 1.6, 0], { align: this.tall ? 'right' : 'left', cls: 'cap' });
      add('saved back', this.tall ? [-7, -7.4, 0] : [-8.4, -1.6, 0], { align: 'right', cls: 'cap dim' });
      const { bounds, unit } = this._strata(10);
      if (bounds.length) {
        const [x, align, cls] = this.tall ? [rec[0] + 0.4, 'left', 'tick in'] : [box[0] - 1.1, 'right', 'tick'];
        add(unit.fmt(bounds[0]), [x, rec[2] + (this.tall ? 1.2 : 0.4), 0], { align, cls });
        add(unit.fmt(bounds[bounds.length - 1]), [x, rec[2] + rec[3] - 0.4, 0], { align, cls });
      }
      if (this.selectedSeed && !this.tall) add('picked from your brain', [-15.5, -2.6, 0], { align: 'right', cls: 'cap hot' });
      if (!this.seeds.length) add('no ideas yet', [gx, grid[1] - 5.7, 0], { cls: 'tick dim' });
    }
    return L;
  }

  _rebuildExtras() {
    const mode = this.mode;
    this.extrasMode = mode;
    this.lines.geometry.dispose();
    this.lines.geometry = linesGeometry(this._dataSegments(mode));
    this.guides.geometry.dispose();
    this.guides.geometry = linesGeometry(this._guideSegments(mode));
    // decor points (sources, loop nodes, seeds)
    this.runnerIdx = null;
    this.decorItems = this._decorItems(mode);
    // A narrow filter may have only a few dozen grains left. Fill in
    // the silhouette by sampling only the entries still on the map.
    const visible = this.spinal ? this.plan?.seat.size : 0;
    const extra = visible ? Math.max(0, Math.round(21000 * this.tune.density) - visible * this.grainPer) : 0;
    const g = pointsGeometry(this.decorItems.length + extra);
    if (extra) {
      const a = g.attributes, r = rng(12737), out = {};
      const nodes = this.nodes.filter(n => this.plan.seat.has(n.id));
      const per = Math.ceil(extra / nodes.length);
      for (let j = 0; j < extra; j++) {
        const i = this.decorItems.length + j, n = nodes[j % nodes.length];
        this.plan.grain(n, Math.floor(j / nodes.length) + this.grainPer, per + this.grainPer, r, out);
        a.position.setXYZ(i, out.x, out.y, out.z);
        a.aFrom.setXYZ(i, out.x, out.y, out.z);
        a.aColor.setXYZ(i, out.r, out.g, out.b);
        a.aSize.setX(i, 0.09 + 0.07 * r() ** 2);
        a.aSeed.setX(i, r());
        a.aGroup.setX(i, n.group);
        a.aT.setX(i, n.u);
      }
    }
    this.decorItems.forEach((it, i) => {
      g.attributes.position.array.set(v3(it.pos), i * 3);
      g.attributes.aFrom.array.set(v3(it.pos), i * 3);
      g.attributes.aColor.array.set(it.col, i * 3);
      g.attributes.aColFrom.array.set(it.col, i * 3);
      g.attributes.aSize.array[i] = it.size;
      g.attributes.aSeed.array[i] = (i * 0.37) % 1;
      if (it.group != null) g.attributes.aGroup.array[i] = it.group;
      if (it.runner) this.runnerIdx = i;
    });
    this.decor.geometry.dispose();
    this.decor.geometry = g;
    this._rebuildModeLabels();
    if (this.tractSpec) this._buildTracts();
    this._buildLinks();
  }

  _rebuildModeLabels() {
    for (const el of this.modeLabelEls) el.el.remove();
    this.modeLabelEls = [];
    if (!this.labelsEl) return;
    for (const l of this._modeLabelList(this.mode)) {
      const el = document.createElement(l.onClick ? 'button' : 'div');
      el.className = `ml ${l.cls}`;
      el.innerHTML = `${l.dot ? `<i style="background:${l.dot}"></i>` : ''}<span class="t"></span>${l.sub ? '<span class="s"></span>' : ''}`;
      el.querySelector('.t').textContent = l.text;
      if (l.sub) el.querySelector('.s').textContent = l.sub;
      if (l.onClick) el.addEventListener('click', (e) => { e.stopPropagation(); l.onClick(); });
      this.labelsEl.appendChild(el);
      this.modeLabelEls.push({ el, pos: l.pos, align: l.align });
    }
  }

  _rebuildClusterLabels() {
    if (!this.labelsEl) return;
    const seen = new Set();
    for (const c of this.clusterInfo) {
      seen.add(c.id);
      let el = this.labelEls.get(c.id);
      if (!el) {
        el = document.createElement('button');
        el.className = 'cl-label';
        el.innerHTML = '<span class="n"></span><span class="c"></span>';
        el.addEventListener('click', (e) => { e.stopPropagation(); this.cb.onCluster?.(c.id); });
        this.labelsEl.appendChild(el);
        this.labelEls.set(c.id, el);
      }
      el.querySelector('.n').textContent = c.name;
      el.title = c.name; c.half = null;
      el.querySelector('.c').textContent = `${c.count} ${c.count === 1 ? 'entry' : 'entries'}`;
      el.dataset.empty = c.count ? '0' : '1';
      el.style.setProperty('--tint', `rgb(${vividRGB(c.index).map((v) => Math.round(v * 255)).join()})`);
    }
    for (const [id, el] of this.labelEls) if (!seen.has(id)) { el.remove(); this.labelEls.delete(id); }
    if (!this.homeEl) {
      this.homeEl = document.createElement('button');
      this.homeEl.className = 'core-label';
      this.homeEl.textContent = 'Home';
      this.homeEl.addEventListener('click', (e) => { e.stopPropagation(); this.home(); });
      this.labelsEl.appendChild(this.homeEl);
    }
  }

  // ---------------------------------------------------------- public controls
  get modeId() { return this.mode; }

  setMode(mode, initial = false) {
    if (!MODE_CFG[mode] || mode === this.mode) return;
    this.scrubbing = false;
    this.mode = mode;
    this._flyTo(this.starGeo, this._layoutData(mode));
    if (this.grainGeo) this._flyTo(this.grainGeo, this._layoutGrains(mode));
    this._flyTo(this.dustGeo, this._layoutDust(mode));
    this.morph = 0;
    this.fadeGoal = 0;
    this.pendingSwap = true;
    this.setFocus(null);
    this._setHover(-1, null);
    if (initial && this.fam?.live) {
      // There is no previous layout on launch. Start at the finished positions
      // instead of flying up from Galaxy with an unrelated camera angle.
      this.morph = this.fade = this.fadeGoal = 1;
      this.grainMix = this.plan?.grain ? 1 : 0;
      this.pendingSwap = false;
      this._rebuildExtras();
      this.home(true);
    } else this._cameraTo(this._cfg(mode).cam);
    this.cb.onMode?.(mode);
  }

  _cameraTo(cam) {
    this.goal.theta = this.view.theta + this._shortest(this.view.theta, cam.theta);
    this.goal.phi = cam.phi;
    this.goal.radius = cam.radius;
    this.goal.target.set(...cam.target);
    this.lastInteract = this.time;
    this._fitR = cam.radius; // until you zoom, a resize keeps the view framed
  }

  setKindMask(mask) { const was = this.kindMask; this.kindMask = mask; if (was !== mask && this.fam?.live) this._refly(); }

  selectSeed(id) {
    this.selectedSeed = id || null;
    if (this.mode === 'loop' && !this.pendingSwap) this._rebuildExtras();
  }

  replay(seconds = 9) {
    if (!this.nodes.length) return false;
    this.replaying = { start: this.time, dur: seconds };
    this.reveal = 0;
    return true;
  }

  stopReplay() {
    this.replaying = null;
    this.reveal = 1.1;
    this.sweep.geometry.setDrawRange(0, 0);
    this.cb.onReplay?.(null);
  }

  get replayingNow() { return !!this.replaying; }

  pulse(ids) {
    if (!this.starGeo) return 0;
    const attr = this.starGeo.attributes.aPulse;
    let hit = 0;
    for (const id of ids) {
      const n = this.nodeMap.get(id);
      if (!n) continue;
      n.pulseAt = this.time + hit * 0.06;
      attr.array[n.idx] = n.pulseAt;
      hit++;
    }
    attr.needsUpdate = true;
    return hit;
  }

  home(now = false) {
    this._cameraTo(this._cfg().cam);
    this.setFocus(null);
    if (now) { const g = this.goal, v = this.view; v.theta = g.theta; v.phi = g.phi; v.radius = g.radius; v.target.copy(g.target); }
  }

  _shortest(from, to) {
    let d = (to - from) % (Math.PI * 2);
    if (d > Math.PI) d -= Math.PI * 2;
    if (d < -Math.PI) d += Math.PI * 2;
    return d;
  }

  _lookAt(point, radius) {
    const cfg = this._cfg();
    if (cfg.limited) {
      // flat layouts: slide over to the point instead of swinging around it
      this.goal.target.set(point.x, point.y, 0);
      this.goal.radius = radius * 1.6;
      this.goal.theta = this.view.theta + this._shortest(this.view.theta, cfg.cam.theta);
      this.goal.phi = cfg.cam.phi;
    } else if (this.fam) {
      const out = this._outward(point);
      this.goal.target.copy(point);
      if (out && this.plan.heart) this.goal.target.lerp(this.plan.heart, 0.3);
      this.goal.theta = this.view.theta + this._shortest(this.view.theta, out ? Math.atan2(out.z, out.x) : cfg.cam.theta);
      this.goal.phi = out ? THREE.MathUtils.clamp(Math.acos(THREE.MathUtils.clamp(out.y, -1, 1)), 0.85, 1.75) : cfg.cam.phi;
      this.goal.radius = radius;
    } else if (this.mode === 'brain') {
      const dir = point.clone().normalize();
      this.goal.target.copy(point).multiplyScalar(0.35);
      this.goal.theta = this.view.theta + this._shortest(this.view.theta, Math.atan2(dir.z, dir.x));
      this.goal.phi = THREE.MathUtils.clamp(Math.acos(THREE.MathUtils.clamp(dir.y, -1, 1)), 0.6, 2.2);
      this.goal.radius = radius * 2;
    } else if (this.mode === 'web') {
      // 3D web: move in on the point and keep the angle you are already looking from
      this.goal.target.copy(point);
      this.goal.radius = radius;
    } else {
      this.goal.target.copy(point);
      // look from outside, swung to one side so the black hole sits beside it, not behind it
      const ang = Math.atan2(point.z, point.x) + 0.62;
      this.goal.theta = this.view.theta + this._shortest(this.view.theta, ang);
      this.goal.phi = THREE.MathUtils.clamp(Math.acos(THREE.MathUtils.clamp(point.y / Math.max(point.length(), 1e-3), -1, 1)), 0.5, 2.6);
      this.goal.radius = radius;
    }
    this.lastInteract = this.time + 30;
  }

  focusCluster(id) {
    const c = this.clusterInfo.find((x) => x.id === id);
    if (!c) return;
    if (this.mode === 'galaxy') this._lookAt(c.center, 34);
    else if (this.mode === 'web' && c.webCenter) this._lookAt(c.webCenter, this.web3d ? Math.max(14, (c.webBall || 5) * 3.6) : this.tall ? this._fitBox((c.webR || 10) * 2.2, (c.webR || 10) * 2.6) / 1.6 : Math.max(16, (c.webR || 10) * 1.5));
    else if (this.fam) { const at = c.brainCenter || this.clusterAnchor(id); if (at) this._lookAt(at, this.plan.close?.[c.index] ?? this.plan.close ?? 36); }
    else if (this.mode === 'brain') this._lookAt(c.brainCenter, 26);
    else if (this.mode === 'threads') {
      const y = this._lanes().yOf.get(c.index);
      if (y != null) this._lookAt(new THREE.Vector3(0, y, 0), 34);
    } else if (this.mode === 'rings') {
      const s = this._rings().slices.get(c.index);
      if (s) this._lookAt(new THREE.Vector3(Math.cos(s.mid) * 18, Math.sin(s.mid) * 18, 0), 30);
    }
    this.setFocus(id);
  }

  /** Where a topic sits in the current layout (for hubs and tracts). */
  clusterAnchor(id) {
    const c = this.clusterInfo.find((x) => x.id === id);
    if (!c) return null;
    if (this.mode === 'galaxy') return c.center.clone().add(new THREE.Vector3(0, 6, 0));
    if (this.mode === 'web' && c.webCenter) return c.webCenter.clone().add(new THREE.Vector3(0, 0, 1));
    if (this.fam && c.brainLabel) return c.brainLabel.clone();
    if (this.mode === 'brain' && !this.brains) return c.brainCenter.clone().multiplyScalar(1.18);
    if (this.mode === 'rings') {
      const s = this._rings().slices.get(c.index);
      if (s) return new THREE.Vector3(Math.cos(s.mid) * (this._rings().R1 + 6), Math.sin(s.mid) * (this._rings().R1 + 6), 2);
    }
    const list = this.nodes.filter((n) => n.group === c.index && !n.off);
    if (!list.length) return null;
    const p = list.reduce((acc, n) => acc.add(n.pos), new THREE.Vector3()).multiplyScalar(1 / list.length);
    return p.add(new THREE.Vector3(0, 9, 3));
  }

  // ---------------------------------------------------------- neural links
  /** What every entry is linked to; worked out again only when the entries themselves change. */
  _relations() {
    if (this._relFresh) return this._relCache;
    let sig = this.nodes.length;
    for (const n of this.nodes) sig = Math.imul(sig ^ hashStr(`${n.id}|${n.clusterId}|${n.item.updatedAt || 0}|${(n.item.sources || []).length}`), 16777619) >>> 0;
    if (this._relCache?.sig !== sig) this._relCache = { sig, ...relate(this.nodes, this.nodeMap) };
    this._relFresh = true;
    return this._relCache;
  }

  relations() { return this.neural ? this._relations().links : []; }

  /** What an entry connects to: { linked: [node], related: [{ node, why }] }, strongest first. */
  connectionsOf(id) {
    const out = { linked: [], related: [] };
    const n = this.nodeMap.get(id);
    if (!n || !this.neural) return out;
    for (const l of this._relations().of.get(n.idx) || []) {
      const node = this.nodes[l.a === n.idx ? l.b : l.a];
      if (l.type === 'linked') out.linked.push(node); else out.related.push({ node, why: l.why, s: l.s });
    }
    out.related.sort((a, b) => b.s - a.s);
    return out;
  }

  get linkCount() { return this.neural ? this._relations().links.length : 0; }

  /** How big the dots are: 1 is full size. */
  setDots(k) { this.dots = THREE.MathUtils.clamp(Number(k) || 1, 0.25, 1.5); }
  get _dotMul() {
    if (this.look !== 'graph') return 0.5 + 0.5 * this.dots; // stars in the space look shrink less
    return this.dots;
  }

  setLinks(on) {
    if (!this.neural || !!on === this.linksOn) return;
    this.linksOn = !!on;
    if (!this.pendingSwap) this._rebuildExtras();
    this._markNear();
  }

  /** Keep one entry's links lit (the one open in the side card); null lets go. */
  hold(id) {
    this.holdId = id || null;
    this._markNear();
  }

  /** Mark the entry you point at (or have open) and its neighbours, so the rest can step back. */
  _markNear() {
    if (!this.neural || !this.starGeo) return;
    const held = this.holdId ? this.nodeMap.get(this.holdId) : null;
    const from = this.hoverIdx >= 0 ? this.hoverIdx : held ? held.idx : -1;
    const a = this.starGeo.attributes.aNear;
    if (!this.linksOn || from < 0) { this.nearIdx = -1; return; } // the old marks fade out with uHush
    if (this.nearIdx === from && this.nearGeo === this.starGeo) return;
    this.nearIdx = from; this.nearGeo = this.starGeo;
    a.array.fill(0);
    a.array[from] = 1;
    for (const l of this._relations().of.get(from) || []) a.array[l.a === from ? l.b : l.a] = 1;
    a.needsUpdate = true;
    this._markGrains();
  }

  /** Where a link bows to on its way from a to b, so it reads as a nerve and not a ruler line. */
  _linkBend(na, nb, seed) {
    const a = na.pos, b = nb.pos;
    const mid = a.clone().add(b).multiplyScalar(0.5);
    const along = b.clone().sub(a);
    const len = along.length() || 1e-3;
    const flip = seed > 0.5 ? 1 : -1;
    const mode = this.mode;
    if (this.fam && this.plan) return this.plan.bend?.(na, nb, mid, len, seed) || mid.addScaledVector(new THREE.Vector3(-along.y, along.x, 0).normalize(), len * 0.12 * flip);
    if (mode === 'brain') {
      // like real fibre tracts: they dive under the surface, and cross sides through the middle
      const sa = Math.sign(na.pos.x) || 1, sb = Math.sign(nb.pos.x) || 1;
      const deep = sa === sb ? new THREE.Vector3(sa * 5.5, 2.5, mid.z * 0.55) : new THREE.Vector3(0, 4.5 + seed * 2.5, mid.z * 0.5);
      return mid.lerp(deep, sa === sb ? Math.min(0.5, 0.06 + len * 0.02) : 0.8);
    }
    if (mode === 'web' && this.web3d) {
      const ca = this.clusterInfo[na.group]?.webCenter, cb = this.clusterInfo[nb.group]?.webCenter;
      if (na.group === nb.group && ca) {
        // within a ball: arc over its surface
        const out = mid.clone().sub(ca);
        const r = out.length() || 1;
        return mid.add(out.multiplyScalar((0.1 + len * 0.42) / r));
      }
      // between balls: leave each one outward, then bow gently
      const out = ca && cb ? a.clone().sub(ca).add(b.clone().sub(cb)).multiplyScalar(0.4).clampLength(0, len * 0.45) : new THREE.Vector3();
      return mid.add(out);
    }
    if (mode === 'rings') return mid.multiplyScalar(THREE.MathUtils.clamp(1 - len * 0.014, 0.35, 1));
    if (mode === 'galaxy') {
      const side = along.clone().cross(new THREE.Vector3(0, 1, 0)).normalize();
      return mid.addScaledVector(side, len * (0.1 + 0.1 * seed) * flip).add(new THREE.Vector3(0, len * 0.08 * flip, 0));
    }
    const side = new THREE.Vector3(-along.y, along.x, 0).normalize();
    return mid.addScaledVector(side, len * (0.12 + 0.1 * seed) * flip);
  }

  _buildLinks() {
    if (!this.neural) return;
    this.linkMesh.geometry.dispose();
    const items = [];
    if (this.linksOn) {
      const { links } = this._relations();
      const col = this.starGeo.attributes.aColor.array;
      const at = (i) => [col[i * 3], col[i * 3 + 1], col[i * 3 + 2]];
      const dense = THREE.MathUtils.clamp(Math.sqrt(620 / Math.max(links.length, 1)), 0.34, 1);
      const bright = (this.fam && this.plan?.links.rest) || (LINK_REST[this.mode] ?? 0.6), rest = bright * dense;
      // in the brain, some looks show only the strongest few between any two topics until you point at something
      const own = this.fam && this.plan ? this.plan.links : null;
      const strong = new Set();
      if (own?.idle === 'strong') {
        const tally = new Map();
        for (const l of links.slice().sort((p, q) => q.s - p.s)) {
          const p = this.nodes[l.a], q = this.nodes[l.b];
          const key = `${l.type}|${Math.min(p.group, q.group)}|${Math.max(p.group, q.group)}`, n = tally.get(key) || 0;
          if (own.only && !own.only(p, q)) continue;
          if (n < own.each) { strong.add(l); tally.set(key, n + 1); }
        }
      }
      const flatWeb = this.mode === 'web' && !this.web3d && !this.tall; // topics read as clusters when the threads between them stay quiet
      for (const l of links) {
        const na = this.nodes[l.a], nb = this.nodes[l.b];
        if (na.off || nb.off || (l.type === 'related' && l.s < this.tune.near)) continue;
        const lit = this.litIds && !this.tall ? (this.litIds.has(na.id) && this.litIds.has(nb.id) ? 1 : this.litIds.has(na.id) || this.litIds.has(nb.id) ? 0.4 : 0) : 0;
        const seed = rng((l.a * 7919 + l.b) ^ 0x1f35)();
        const same = na.group === nb.group;
        const glow = l.type === 'linked' ? 0.6 : 0.34 + 0.4 * l.s;
        const idle = own?.idle === 'strong' ? +strong.has(l) : own ? +(seed < own.share && (!own.only || own.only(na, nb))) : l.type === 'linked' || seed < (flatWeb && !same ? 0.3 : LINK_SHARE[this.mode] ?? 1) ? 1 : 0;
        items.push({
          a: na.pos, b: nb.pos, c: this._linkBend(na, nb, seed), colA: at(l.a), colB: at(l.b),
          look: [l.type === 'related' ? 1 : 0, idle * glow * rest * (!same ? (flatWeb ? 0.45 : 0.8) : flatWeb ? 1 : this.mode === 'web' && !this.web3d ? 0.6 : 1), idle * 0.85 * Math.sqrt(dense) * bright, seed],
          ends: [na.group, nb.group, l.a, l.b],
          meta: [Math.max(na.u, nb.u), Math.max(na.born, nb.born), na.kindIdx, nb.kindIdx],
          lit: [lit, 0.55 * glow],
        });
      }
      // a steady sprinkle of signals whatever the size of the brain, not a storm
      this.linkMat.uniforms.uPeriod.value = THREE.MathUtils.clamp(links.length / 110, 6, 30);
    }
    this.linkMesh.geometry = linkGeometry(items);
    this._markNear();
  }

  /** How far the camera is from the middle of a 3D view and how deep that view is; zero when flat. */
  _depth() {
    const d = this.camera.position.distanceTo(this.view.target);
    if (this.fam) return [d, this.plan?.deep || 0];
    if (this.mode === 'brain') return [this.camera.position.length(), 19];
    if (this.mode === 'galaxy') return [this.camera.position.length(), 46];
    if (this.mode === 'web' && this.web3d && this._webCache) return [this.camera.position.length(), this._webCache.bound.across];
    return [d, 0];
  }

  // ---------------------------------------------------------- lighting
  /** Light up entries by id; everything else steps back. Returns how many were found. */
  light(ids, { around = false } = {}) {
    const set = new Set(ids || []);
    const a = this.starGeo?.attributes.aLit;
    let n = 0;
    this.litNear = 0;
    if (a) {
      this.nodes.forEach((node, i) => { const on = set.has(node.id); a.array[i] = on ? 1 : 0; if (on) n++; });
      // entries that aren't a match themselves but are linked to one glow at half strength
      if (around && this.neural) for (const l of this._relations().links) for (const [p, q] of [[l.a, l.b], [l.b, l.a]]) if (a.array[p] === 1 && !a.array[q]) { a.array[q] = 0.5; this.litNear++; }
      a.needsUpdate = true;
      this._markGrains();
    }
    this.litIds = n ? set : null;
    if (this.forms && !this.pendingSwap) this._buildLinks();
    this.litGoal = n ? 1 : 0;
    if (!n) this.clearTracts();
    return n;
  }

  unlight() { this.litIds = null; this.litGoal = 0; this.clearTracts(); if (this.forms && !this.pendingSwap) this._buildLinks(); }
  get litCount() { return this.litIds ? this.nodes.filter((n) => this.litIds.has(n.id)).length : 0; }

  /** Curved lines from a topic's hub out to the entries it rests on, drawn in. */
  showTracts(clusterId, ids) {
    this.tractSpec = { clusterId, ids: [...ids] };
    this.tractDraw = 0;
    this._buildTracts();
  }

  clearTracts() {
    this.tractSpec = null;
    this.tracts.geometry.setDrawRange(0, 0);
    this.hub.visible = false;
  }

  _buildTracts() {
    const spec = this.tractSpec;
    if (!spec) return;
    const from = this.clusterAnchor(spec.clusterId);
    if (!from) { this.clearTracts(); return; }
    const gold = this.look === 'graph' ? [0.95, 0.95, 0.97] : [1, 0.8, 0.5];
    const segs = [];
    for (const id of spec.ids.slice(0, 40)) {
      const n = this.nodeMap.get(id);
      if (!n) continue;
      const b = n.pos;
      const mid = from.clone().lerp(b, 0.5);
      const ctrl = mid.add(from.clone().sub(b).cross(new THREE.Vector3(0, 0, 1)).normalize().multiplyScalar(from.distanceTo(b) * 0.18));
      let prev = from.clone();
      for (let k = 1; k <= 28; k++) {
        const t = k / 28;
        const p = new THREE.Vector3().addScaledVector(from, (1 - t) * (1 - t)).addScaledVector(ctrl, 2 * (1 - t) * t).addScaledVector(b, t * t);
        segs.push(seg(prev, p, 0.5 * (1 - t * 0.45), gold, { t: (k - 1) / 28 }));
        prev = p;
      }
    }
    this.tracts.geometry.dispose();
    this.tracts.geometry = linesGeometry(segs);
    const hg = this.hub.geometry.attributes;
    hg.position.array.set(v3(from)); hg.aFrom.array.set(v3(from));
    const hc = this.look === 'graph' ? [1, 1, 1] : [1, 0.86, 0.6];
    hg.aColor.array.set(hc); hg.aColFrom.array.set(hc);
    hg.aSize.array[0] = 5.2; hg.aSeed.array[0] = 0.5;
    for (const k of ['position', 'aFrom', 'aColor', 'aColFrom', 'aSize', 'aSeed']) hg[k].needsUpdate = true;
    this.hub.visible = true;
  }

  focusNode(id) {
    const n = this.nodeMap.get(id);
    if (!n) return;
    this._lookAt(n.pos, 22);
    this.setFocus(n.clusterId);
  }

  setFocus(clusterId) {
    const c = clusterId ? this.clusterInfo.find((x) => x.id === clusterId) : null;
    this.focusGroup = c ? c.index : -1;
    this.focusId = c ? c.id : null;
  }

  zoomBy(f) {
    const [lo, hi] = this._zoomRange();
    this.goal.radius = THREE.MathUtils.clamp(this.goal.radius * f, lo, hi);
    this.lastInteract = this.time;
  }
  togglePause() { this.paused = !this.paused; return this.paused; }
  /** Stop drawing entirely (another screen covers the map); resume where it left off. */
  suspend(on) {
    if (!!on === !!this.suspended) return;
    this.suspended = !!on;
    this.lastFrame = performance.now();
    this.renderer.setAnimationLoop(this.suspended || document.hidden ? null : () => this._frame());
  }
  setInset(px) { this.insetGoal = px; }
  /** Sliding never loses the map: the middle of the view stays over it. */
  _keepNear() {
    const t = this.goal.target, W = this._webCache;
    if (!this._cfg().limited) { t.clampLength(0, this.mode === 'web' && W ? W.bound.across : 46); return; }
    const [bw, bh] = this.mode === 'web' && W ? W.extent : this.fam && this.plan ? [this.plan.fit.w / 2, this.plan.fit.h / 2] : this.mode === 'rings' ? [33, 33 + this._rings().key.h] : (TALL_BOX[this.mode] || [60, 60]).map((v) => v / 2);
    t.x = THREE.MathUtils.clamp(t.x, -bw, bw);
    t.y = THREE.MathUtils.clamp(t.y, -bh, bh);
  }
  clusterCenterScreen(id) { const c = this.clusterInfo.find((x) => x.id === id); return c ? this._project(c.center) : null; }

  // ---------------------------------------------------------- input
  _bindInput() {
    const el = this.canvas;
    let down = null;
    const pts = new Map(); // touches on the map: pointerId -> { x, y }
    let pinch = null;      // two fingers: { d, cx, cy, radius }
    // phone: how far one pixel is at the middle of the view, and sliding by that much
    const perPx = () => (2 * Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2))) / (el.clientHeight || 1);
    const slide = (px, py, radius = this.goal.radius) => {
      const s = perPx() * radius;
      const right = new THREE.Vector3().setFromMatrixColumn(this.camera.matrixWorld, 0);
      const up = new THREE.Vector3().setFromMatrixColumn(this.camera.matrixWorld, 1);
      this.goal.target.addScaledVector(right, -px * s).addScaledVector(up, py * s);
      this._keepNear();
    };
    // phone: names and words let fingers through, so a drag or pinch can start on them; a tap finds them here
    const named = (x, y) => [...this.words.list.map((w) => w.el), ...this.labelEls.values(), ...this.modeLabelEls.map((l) => l.el).filter((n) => n.tagName === 'BUTTON')].find((n) => {
      if (Number(n.style.opacity) < 0.3) return false;
      const r = n.getBoundingClientRect();
      return x > r.left - 4 && x < r.right + 4 && y > r.top - 4 && y < r.bottom + 4;
    });
    const SLOP = this.tall ? 9 : 4; // a fingertip wobbles more than a mouse
    const two = () => { const [a, b] = [...pts.values()]; return { d: Math.hypot(a.x - b.x, a.y - b.y), cx: (a.x + b.x) / 2, cy: (a.y + b.y) / 2 }; };
    el.addEventListener('pointerdown', (e) => {
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      try { el.setPointerCapture(e.pointerId); } catch {}
      if (pts.size >= 2) {
        if (pts.size === 2) pinch = { ...two(), radius: this.goal.radius };
        if (down) down.moved = true; // a second finger means it isn't a tap
        this.touching = this.tall;
        return;
      }
      down = { x: e.clientX, y: e.clientY, theta: this.goal.theta, phi: this.goal.phi, moved: false, button: e.button, lx: e.clientX, ly: e.clientY, at: performance.now(), vx: 0, vy: 0 };
    });
    el.addEventListener('pointermove', (e) => {
      if (pts.has(e.pointerId)) pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pinch && pts.size >= 2) {
        const g = two();
        const [lo, hi] = this._zoomRange();
        const was = this.goal.radius;
        this.goal.radius = THREE.MathUtils.clamp(pinch.radius * pinch.d / Math.max(g.d, 1), lo, hi);
        if (this.tall) { // zoom about the fingers, and slide with them
          const box = el.getBoundingClientRect();
          const fx = g.cx - box.left - box.width / 2, fy = g.cy - box.top - (box.height + this._top - this.frame.bottom) / 2;
          slide(-fx, -fy, was - this.goal.radius);
          slide(g.cx - pinch.cx, g.cy - pinch.cy);
          pinch.cx = g.cx; pinch.cy = g.cy;
          this.lastInteract = this.time;
          return;
        }
        const s = this.view.radius * 0.0016;
        const right = new THREE.Vector3().setFromMatrixColumn(this.camera.matrixWorld, 0);
        const up = new THREE.Vector3().setFromMatrixColumn(this.camera.matrixWorld, 1);
        this.goal.target.addScaledVector(right, -(g.cx - pinch.cx) * s).addScaledVector(up, (g.cy - pinch.cy) * s);
        pinch.cx = g.cx;
        pinch.cy = g.cy;
        this.lastInteract = this.time;
        return;
      }
      if (down) {
        const dx = e.clientX - down.x, dy = e.clientY - down.y;
        if (Math.abs(dx) + Math.abs(dy) > SLOP) down.moved = true;
        if (down.moved) {
          const cfg = this._cfg();
          const now = performance.now(), gap = Math.max(now - down.at, 1), mx = e.clientX - down.lx, my = e.clientY - down.ly;
          down.vx = down.vx * 0.6 + (mx / gap) * 0.4; down.vy = down.vy * 0.6 + (my / gap) * 0.4;
          down.lx = e.clientX; down.ly = e.clientY; down.at = now;
          this.touching = this.tall;
          if (this.tall && cfg.limited) { // the flat views slide under a finger
            slide(mx, my);
            down.flat = true;
            this.lastInteract = this.time;
            return;
          }
          if (down.button === 2 || e.shiftKey) {
            const s = this.view.radius * 0.0012;
            const right = new THREE.Vector3().setFromMatrixColumn(this.camera.matrixWorld, 0);
            const up = new THREE.Vector3().setFromMatrixColumn(this.camera.matrixWorld, 1);
            this.goal.target.addScaledVector(right, -(e.movementX) * s).addScaledVector(up, e.movementY * s);
          } else if (cfg.limited) {
            // flat layouts tilt a little for depth, but never spin away
            const t = down.theta + dx * 0.004;
            this.goal.theta = this.view.theta + this._shortest(this.view.theta, t);
            const base = cfg.cam.theta;
            const off = THREE.MathUtils.clamp(this._shortest(base, this.goal.theta), -0.55, 0.55);
            this.goal.theta = this.view.theta + this._shortest(this.view.theta, base + off);
            this.goal.phi = THREE.MathUtils.clamp(down.phi - dy * 0.003, cfg.cam.phi - 0.35, cfg.cam.phi + 0.3);
          } else {
            this.goal.theta = down.theta + dx * 0.005;
            this.goal.phi = this.levelCamera ? cfg.cam.phi : THREE.MathUtils.clamp(down.phi - dy * 0.004, 0.25, Math.PI - 0.25);
          }
          this.lastInteract = this.time;
          el.classList.add('dragging');
        }
        return;
      }
      this._hoverAt(e.clientX, e.clientY);
    });
    const up = (e) => {
      pts.delete(e.pointerId);
      if (pinch) {
        // lifting one of two fingers ends the pinch; the other finger doesn't start turning
        if (pts.size < 2) { pinch = null; down = null; this.touching = false; el.classList.remove('dragging'); }
        return;
      }
      this.touching = false;
      if (this.tall && down?.moved && performance.now() - down.at < 60) { // let go while moving: it glides to a stop
        if (down.flat) slide(down.vx * 150, down.vy * 150);
        else {
          this.goal.theta += down.vx * 150 * 0.005;
          if (!this.levelCamera) this.goal.phi = THREE.MathUtils.clamp(this.goal.phi - down.vy * 150 * 0.004, 0.25, Math.PI - 0.25);
        }
      }
      const name = this.tall && down && !down.moved && named(e.clientX, e.clientY);
      if (name) name.click();
      else if (down && !down.moved && down.button === 0) {
        const n = this._pick(e.clientX, e.clientY, e.pointerType === 'touch' ? 20 : 7);
        if (n?.kind === 'seed') this.cb.onSelectSeed?.(n.item);
        else this.cb.onSelect?.(n || null);
      }
      down = null;
      el.classList.remove('dragging');
    };
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', (e) => { pts.delete(e.pointerId); pinch = null; down = null; this.touching = false; el.classList.remove('dragging'); });
    el.addEventListener('pointerleave', () => { if (!down) this._setHover(-1, null); });
    el.addEventListener('contextmenu', (e) => e.preventDefault());
    el.addEventListener('wheel', (e) => {
      e.preventDefault();
      this.zoomBy(Math.exp(e.deltaY * 0.0012));
    }, { passive: false });
    el.addEventListener('dblclick', (e) => {
      const n = this._pick(e.clientX, e.clientY);
      if (this.tall) { // a double tap on open space moves in there, and back out again
        if (n) return;
        const r = this._cfg().cam.radius;
        if (this.goal.radius < r * 0.8) { this.home(); return; }
        const box = el.getBoundingClientRect();
        this.goal.radius = r * 0.45;
        slide(-(e.clientX - box.left - box.width / 2), -(e.clientY - box.top - (box.height + this._top - this.frame.bottom) / 2), r * 0.55);
        this.lastInteract = this.time;
        return;
      }
      if (n && n.kind !== 'seed') this.focusNode(n.id);
    });
  }

  _project(v) {
    const p = v.clone().project(this.camera);
    const w = this.canvas.clientWidth, h = this.canvas.clientHeight;
    return { x: (p.x * 0.5 + 0.5) * w, y: (-p.y * 0.5 + 0.5) * h, z: p.z, behind: p.z > 1 };
  }

  _pick(x, y, slop = 7) {
    if (this.scrubbing || this.morph < 1) return null;
    // pointer positions are window coordinates; the map may not start at the window's corner
    const box = this.canvas.getBoundingClientRect();
    x -= box.left; y -= box.top;
    let best = null, bd = Infinity;
    const v = new THREE.Vector3();
    const w = this.canvas.clientWidth, h = this.canvas.clientHeight;
    const camPos = this.camera.position;
    const sizeMul = this._cfg().size * this._dotMul;
    const test = (p, size, hit) => {
      v.copy(p).project(this.camera);
      if (v.z > 1 || v.z < -1) return;
      const sx = (v.x * 0.5 + 0.5) * w, sy = (-v.y * 0.5 + 0.5) * h;
      const rad = Math.max(slop, (size * sizeMul * 300 / camPos.distanceTo(p)) * 0.9);
      const d = Math.hypot(sx - x, sy - y);
      if (d < rad && d < bd) { bd = d; best = hit; }
    };
    for (const n of this.nodes) {
      if (this.time - n.born < 1.5) continue;
      if (this.replaying && n.u > this.reveal) continue;
      if (n.off || !((this.kindMask >> n.kindIdx) & 1)) continue;
      if (this._behind(n)) continue;
      test(this._live(n.pos), n.size, n);
    }
    if (this.mode === 'loop') {
      for (const it of this.decorItems) if (it.seed) test(it.pos, it.size, { kind: 'seed', id: it.seed.id, item: it.seed, pos: it.pos, idx: -1 });
    }
    return best;
  }

  _hoverAt(x, y) {
    const n = this._pick(x, y);
    this._setHover(n && n.idx >= 0 ? n.idx : -1, n, x, y);
  }

  _setHover(idx, node, x, y) {
    if (idx === this.hoverIdx && !node) return;
    this.hoverIdx = idx;
    this._markNear();
    this.canvas.style.cursor = node ? 'pointer' : '';
    this.cb.onHover?.(node, x, y);
  }

  // ---------------------------------------------------------- loop
  _resize() {
    const w = this.canvas.clientWidth || window.innerWidth;
    const h = this.canvas.clientHeight || window.innerHeight;
    const dpr = Math.min(window.devicePixelRatio || 1, this.maxDpr);
    if (dpr !== this.dpr) {
      this.dpr = dpr;
      this.maxScale = this.scaleCap ?? Math.max(1, Math.min(1.5, 2.25 / dpr));
      this.renderer.setPixelRatio(dpr);
      this.post.setScale(Math.min(this.post.scale, this.maxScale));
    }
    this.renderer.setSize(w, h, false);
    this.post.setSize(Math.round(w * this.dpr), Math.round(h * this.dpr));
    this.camera.aspect = w / h;
    this._applyInset();
    if (this._fitR != null && Math.abs(this.goal.radius - this._fitR) < 0.01) {
      const r = this._cfg().cam.radius;
      this.goal.radius = r;
      this._fitR = r;
    }
  }

  /**
   * Resolution follows missed frames. (GPU timer queries can't be trusted here: under vsync the GPU
   * clocks down until the work fills the frame.) Late frames → one step down, and that level becomes
   * the ceiling for a while; a long clean run → try one step up, up to the comfortable maximum.
   */
  _adapt(nowMs, gap) {
    if (this.limited || document.hidden) { this.lateN = 0; this.allN = 0; return; }
    this.allN = (this.allN || 0) + 1;
    if (gap > this.frameMs * 1.6) this.lateN = (this.lateN || 0) + 1;
    if (nowMs - this.adaptAt < 1500 || this.allN < 30) return;
    const late = (this.lateN || 0) / this.allN;
    const s = this.post.scale;
    const step = 0.125;
    let next = s;
    if (late > 0.1) {
      next = Math.max(this.minScale, s - (late > 0.35 ? 2 * step : step));
      this.ceiling = { scale: next, until: nowMs + 45000 };
    } else if (late < 0.015) {
      this.cleanSince = this.cleanSince || nowMs;
      const cap = this.ceiling && nowMs < this.ceiling.until ? this.ceiling.scale : this.maxScale;
      if (nowMs - this.cleanSince > 8000 && s + step <= cap + 1e-6) { next = s + step; this.cleanSince = nowMs; }
    } else {
      this.cleanSince = 0;
    }
    if (late >= 0.015) this.cleanSince = 0;
    if (next !== s) this.post.setScale(next);
    this.adaptAt = nowMs;
    this.lateN = 0;
    this.allN = 0;
  }

  _applyInset() {
    const w = this.canvas.clientWidth || window.innerWidth;
    const h = this.canvas.clientHeight || window.innerHeight;
    const down = (this._top - this.frame.bottom) / 2; // the middle of what nothing covers
    if (Math.abs(this.inset) > 0.5 || down) this.camera.setViewOffset(w, h, -this.inset / 2, -down, w, h);
    else this.camera.clearViewOffset();
    this.camera.updateProjectionMatrix();
  }

  _frame() {
    const nowMs = performance.now();
    const gap = nowMs - this.lastFrame;
    // in the background 30 fps is plenty; untouched for a while, 60
    const idleMs = this.throttled ? 1000 / 30 : nowMs - this.activeAt > 90000 ? 1000 / 60 : 0;
    const capMs = Math.max(idleMs, this.fpsCap && nowMs - this.activeAt > 2500 ? 1000 / this.fpsCap : 0);
    if (capMs && gap < capMs - 2) return;
    this.limited = idleMs > 0 || (this.fpsCap > 0 && capMs > 0);
    const dt = Math.min(gap / 1000, 0.1);
    this.lastFrame = nowMs;
    if (!this.paused) this.time += dt * this.tune.speed;

    // fps, and the display's refresh interval (median of recent frames)
    if (!this.limited) { this.intervals.push(gap); if (this.intervals.length > 120) this.intervals.shift(); }
    this.frames++; this.fpsT += dt;
    if (this.fpsT >= 0.5) {
      const fps = this.frames / this.fpsT;
      this.cb.onFps?.(Math.round(fps));
      if (this.intervals.length >= 30) {
        const sorted = this.intervals.slice().sort((a, b) => a - b);
        this.frameMs = Math.min(Math.max(sorted[sorted.length >> 1], 4), 34);
      }
      this.frames = 0; this.fpsT = 0;
    }

    // mode transition: fly, then swap lines/guides/labels while they're faded out
    const cfg = this._cfg();
    if (!this.scrubbing && this.morph < 1) this.morph = Math.min(1, this.morph + dt / (this.tune.calm ? 0.05 : MORPH_SECONDS));
    if (!this.scrubbing && this.pendingSwap && this.morph >= 0.72) { this.pendingSwap = false; this._rebuildExtras(); this.fadeGoal = 1; }
    this.fade += (this.fadeGoal - this.fade) * (1 - Math.exp(-dt * (this.fadeGoal ? 2.6 : 10)));
    const km = 1 - Math.exp(-dt * 2.2);
    for (const key of ['hole', 'bg', 'dust', 'comets']) this.mix[key] += (cfg[key] - this.mix[key]) * km;

    // replay sweep
    if (this.replaying) {
      const p = (this.time - this.replaying.start) / this.replaying.dur;
      this.reveal = p * 1.03;
      const { t0, t1 } = this.domain;
      this.cb.onReplay?.(Math.min(p, 1), t0 + Math.min(this.reveal, 1) * (t1 - t0));
      this._updateSweep();
      if (p >= 1.03) this.stopReplay();
    }

    // camera easing + idle motion
    const turn = this.tune.calm ? 'off' : this.spinal ? (this.tune.camera === 'spin' ? 'full' : 'off') : this.tune.turn;
    const idle = !this.paused && turn !== 'off' && this.time - this.lastInteract > 4;
    const spin = turn === 'full' && !cfg.limited ? 0.16 : cfg.spin;
    if (idle && spin) this.goal.theta += dt * spin * this.tune.speed;
    if (idle && cfg.sway && !(spin && turn === 'full')) this.goal.theta = this.view.theta + this._shortest(this.view.theta, cfg.cam.theta + Math.sin(this.time * 0.13) * cfg.sway);
    const k = 1 - Math.exp(-dt * (this.tall ? (this.touching ? 24 : 6.5) : 4.5)); // under a finger it keeps right up
    this.view.theta += (this.goal.theta - this.view.theta) * k;
    this.view.phi += (this.goal.phi - this.view.phi) * k;
    this.view.radius += (this.goal.radius - this.view.radius) * k;
    this.view.target.lerp(this.goal.target, k);
    if (Math.abs(this.insetGoal - this.inset) > 0.5) { this.inset += (this.insetGoal - this.inset) * k; this._applyInset(); }

    const { theta, phi, target } = this.view;
    const aspect = this.camera.aspect || 1;
    const radius = this.view.radius * (this.fitPortrait && aspect < 1 ? Math.min(2.2, Math.pow(1 / aspect, 0.58)) : 1);
    this.camera.position.set(
      target.x + radius * Math.sin(phi) * Math.cos(theta),
      target.y + radius * Math.cos(phi),
      target.z + radius * Math.sin(phi) * Math.sin(theta),
    );
    this.camera.lookAt(target);
    this.camera.updateMatrixWorld();

    // uniforms
    const u = this.holeMat.uniforms;
    u.uCamPos.value.copy(this.camera.position);
    u.uInvProj.value.copy(this.camera.projectionMatrixInverse);
    u.uCamWorld.value.copy(this.camera.matrixWorld);
    u.uTime.value = this.time;
    u.uHole.value = this.mix.hole < 0.003 ? 0 : this.mix.hole;
    // nothing to trace: skip the full-screen black-hole pass entirely
    this.holeQuad.visible = this.mix.hole >= 0.003 || this.mix.bg >= 0.003;
    u.uBg.value = this.mix.bg;
    u.uPix.value = (2 * Math.tan(THREE.MathUtils.degToRad(this.camera.fov) / 2)) / this.post.internalHeight;
    u.uScale.value = this.post.scale;
    const c = new THREE.Vector3(0, 0, 0).project(this.camera);
    u.uCenterDepth.value = THREE.MathUtils.clamp(c.z * 0.5 + 0.5, 0, 1);

    const scale = this.post.scale;
    this.lit += (this.litGoal - this.lit) * (1 - Math.exp(-dt * 6));
    if (this.lit < 0.002 && !this.litGoal) this.lit = 0;
    if (this.tractSpec) this.tractDraw = Math.min(1.1, this.tractDraw + dt * 0.85);
    const star = (m, extra) => {
      const un = m.uniforms;
      un.uTime.value = this.time;
      un.uPR.value = this.dpr * scale;
      un.uScale.value = scale;
      un.uLit.value = this.lit;
      Object.entries(extra).forEach(([key, val]) => { un[key].value = val; });
    };
    star(this.starMat, { uHover: this.hoverIdx, uFocus: this.focusGroup, uMorph: this.morph, uReveal: this.reveal, uKindMask: this.kindMask, uSizeMul: cfg.size * this._dotMul, uBall: this.ballMix });
    if (this.neural) {
      const pointing = this.linksOn && (this.hoverIdx >= 0 || (this.holdId && this.nodeMap.has(this.holdId)));
      this.hush += ((pointing ? 1 : 0) - this.hush) * (1 - Math.exp(-dt * 9));
      const [dist, deep] = this._depth();
      const su = this.starMat.uniforms;
      // pointing at a dot sends the rest well back; a dot left open in the side card only a little
      this.hushDots += ((!pointing ? 0 : this.hoverIdx >= 0 ? 1 : 0.4) - this.hushDots) * (1 - Math.exp(-dt * 9));
      su.uHush.value = this.hushDots;
      su.uDepth.value.set(dist, this.mode === 'brain' || this.fam ? deep * this.fade : 0);
      su.uGhost.value = this.fam?.live ? 0 : 0.06;
      const lu = this.linkMat.uniforms;
      this.linkMesh.visible = this.linksOn && this.fade > 0.01;
      lu.uRes.value.set(this.post.internalWidth, this.post.internalHeight);
      lu.uPx.value = this.dpr * scale;
      lu.uTime.value = this.tune.calm ? 0 : this.time;
      lu.uFade.value = this.fade * this.tune.links;
      lu.uFocus.value = this.focusGroup;
      lu.uHover.value = this.hoverIdx;
      lu.uHold.value = this.hoverIdx < 0 && this.holdId ? (this.nodeMap.get(this.holdId)?.idx ?? -1) : -1;
      lu.uHush.value = this.hush;
      lu.uLit.value = this.lit;
      lu.uReveal.value = this.reveal;
      lu.uKindMask.value = this.kindMask;
      lu.uDepth.value.set(dist, deep);
      const own = this.fam ? this.plan?.links : null;
      lu.uFar.value = own ? own.far : 0.22;
      this.linkMat.depthTest = !!own?.depth; // a solid brain hides what runs behind it
      if (this.brains) { this._frameBodies(dt, scale); su.uSway.value.copy(this.swayNow); lu.uSway.value.copy(this.swayNow); }
      if (this.grains) this._frameGrains(dt, star, dist, deep);
      if (this.balls) {
        this.balls.visible = this.ballMix > 0.01;
        const bu = this.balls.material.uniforms;
        bu.uFade.value = this.ballMix * (1 - 0.5 * this.lit);
        bu.uPR.value = this.dpr * scale;
        bu.uFocus.value = this.focusGroup;
      }
    }
    const ballGoal = this.mode === 'web' && this.web3d ? 1 : 0;
    this.ballMix += (ballGoal - this.ballMix) * (1 - Math.exp(-dt * 4));
    if (this.ballMix < 0.004 && !ballGoal) this.ballMix = 0;
    if (this.orbs) {
      this.orbs.visible = this.ballMix > 0.01;
      this.orbMat.uniforms.uFade.value = this.ballMix * this.fade * (1 - 0.6 * this.lit);
      this.orbMat.uniforms.uFocus.value = this.focusGroup;
    }
    star(this.dustMat, { uMorph: this.morph, uAlpha: this.fam ? 0 : this.mix.dust, uLitFloor: 0.35, uSizeMul: this.neural && this.look === 'graph' ? 0.45 : 1 });
    star(this.cometHeads.material, { uAlpha: this.mix.comets, uLitFloor: 0.4 });
    star(this.decorMat, { uAlpha: this.fade, uFocus: this.spinal ? this.focusGroup : -1, uReveal: this.spinal ? this.reveal : 1.1, uSizeMul: this.mode === 'web' ? 0.25 + 0.75 * this._dotMul : 1, uLitFloor: 0.55 });
    star(this.hubMat, { uAlpha: Math.min(1, this.tractDraw * 2.5), uLit: 0, uSizeMul: 1 });
    this.tractMat.uniforms.uReveal.value = this.tractDraw;
    this.tractMat.uniforms.uGain.value = scale;
    this.tractMat.uniforms.uTime.value = this.time;
    this.cometLineMat.uniforms.uFade.value = this.mix.comets;
    this.cometLineMat.uniforms.uGain.value = scale;
    for (const [m, fade] of [[this.lineMat, this.fade], [this.guideMat, this.fade], [this.sweepMat, 1]]) {
      m.uniforms.uTime.value = this.tune.calm ? 0 : this.time;
      m.uniforms.uFocus.value = m === this.lineMat ? this.focusGroup : -1;
      m.uniforms.uFade.value = m === this.lineMat && this.fam && this.plan?.linkLines ? (this.linksOn ? fade * this.tune.links : 0) : fade;
      m.uniforms.uReveal.value = this.reveal;
      m.uniforms.uGain.value = scale;
      m.uniforms.uLit.value = m === this.sweepMat ? 0 : m === this.guideMat ? this.lit * 0.45 : this.lit; // guides only dim a little, so the layout stays readable
    }
    // a cable takes its lines and sparks along on its wave
    if (this.swayNow.z < 0) for (const m of [this.lineMat, this.decorMat]) m.uniforms.uSway.value.copy(this.swayNow);
    else for (const m of [this.lineMat, this.decorMat]) m.uniforms.uSway.value.x = 0;
    this.lineMat.uniforms.uRush.value.set(...(this.fam && this.plan?.rush || RUSH));
    // Only the few signal points move. Neither the fibres nor the entry
    // positions are rebuilt on an animation frame.
    if (this.decorItems?.[0]?.move) {
      const { position, aColor } = this.decor.geometry.attributes;
      const time = this.tune.calm ? 0 : this.time;
      this.decorItems.forEach((it, i) => {
        const k = it.move(time, it.pos);
        position.setXYZ(i, it.pos.x, it.pos.y, it.pos.z);
        aColor.setXYZ(i, it.col[0] * k, it.col[1] * k, it.col[2] * k);
      });
      position.addUpdateRange(0, this.decorItems.length * 3);
      aColor.addUpdateRange(0, this.decorItems.length * 3);
      position.needsUpdate = aColor.needsUpdate = true;
    }
    if (this.extrasMode === 'loop' && this.runnerIdx != null && this.decor.geometry.attributes.position.count > this.runnerIdx) {
      const a = Math.PI / 2 - this.time * 1.1;
      const p = this.decor.geometry.attributes.position;
      const f = this.decor.geometry.attributes.aFrom;
      const { C, R } = this._geo.loop;
      p.setXYZ(this.runnerIdx, C[0] + Math.cos(a) * R, C[1] + Math.sin(a) * R, 0.2);
      f.setXYZ(this.runnerIdx, C[0] + Math.cos(a) * R, C[1] + Math.sin(a) * R, 0.2);
      p.needsUpdate = true; f.needsUpdate = true;
    }
    if (this.mix.comets > 0.01) this._updateComets();

    // more glow around the black hole, crisper lines in the flat views
    this.post.comp.uniforms.uBloom.value = this.look === 'graph' ? (this.neural ? 0.4 : 0.46) : 0.5 + 0.5 * this.mix.hole;
    this.post.comp.uniforms.uBloom.value *= this.tune.glow;
    this.post.begin();
    this.renderer.render(this.scene, this.camera);
    this.post.bloom();
    this.post.composite(this.time);
    this._adapt(nowMs, gap);
    this._updateLabels();
  }

  _frameGrains(dt, star, dist, deep) {
    const p = this.fam ? this.plan : null;
    // a look with dots of its own takes over from the grain once it has formed
    const goal = !p ? +this.fine : this.scrubbing || p.grain ? 1 : p.body ? 1 - THREE.MathUtils.smoothstep(p.body.shown, 0.35, 0.95) : 0;
    this.grainMix += (goal - this.grainMix) * (1 - Math.exp(-dt * (goal > this.grainMix ? 5 : 3)));
    if (this.grainMix < 0.004 && !goal) this.grainMix = 0;
    this.grains.visible = this.grainMix > 0 && this.grainPer > 0;
    if (!this.grains.visible) return;
    star(this.grainMat, { uHover: this.hoverIdx, uFocus: this.focusGroup, uMorph: this.morph, uReveal: this.reveal, uKindMask: this.kindMask, uAlpha: this.grainMix * (p?.grainTone ?? DOT.tone), uSizeMul: this.tune.grain * DOT.grain, uGhost: 0, uHush: this.hushDots, uLitFloor: 0.1 });
    this.grainMat.uniforms.uDepth.value.set(dist, this.fam ? deep * this.fade : 0);
    this.grainMat.uniforms.uSway.value.copy(this.swayNow);
  }

  _updateSweep() {
    const segs = [];
    const r = Math.min(this.reveal, 1);
    if (this.extrasMode === 'threads') {
      const x = this._timeX(r);
      const { x0, axis, sweep } = this._geo.threads;
      segs.push(seg([x, axis, 1], [x, sweep, 1], 0.55, [1, 0.95, 0.85]));
      segs.push(seg([x0, sweep, 1], [x, sweep, 1], 0.15, [1, 0.95, 0.85]));
    } else if (this.extrasMode === 'strata' || this.extrasMode === 'loop') {
      const loop = this.extrasMode === 'loop';
      const { L, layerOf } = this._strata(loop ? 10 : 14);
      const { t0, t1 } = this.domain;
      const li = layerOf(t0 + r * (t1 - t0));
      const g = this._geo.strata, { rec, box } = this._geo.loop;
      const y = loop ? rec[2] + ((li + 1) * rec[3]) / L : g.y0 + ((li + 1) * g.h) / L;
      const [x0, x1, z] = loop ? [box[0], box[1], 0.5] : [g.x0 - 0.6, g.x0 + g.w + 0.6, 5.4];
      segs.push(seg([x0, y, z], [x1, y, z], 0.6, [1, 0.95, 0.85]));
    }
    this.sweep.geometry.dispose();
    this.sweep.geometry = linesGeometry(segs);
  }

  _updateLabels() {
    if (!this.labelsEl) return;
    const w = this.canvas.clientWidth, h = this.canvas.clientHeight;
    const lm = this.extrasMode;
    const planned = !!this.families[lm];
    const showClusters = lm === 'galaxy' || lm === 'brain' || lm === 'web' || planned;
    const center = this._project(new THREE.Vector3());
    const camDist = this.camera.position.length();
    const shown = [];
    // on a phone, names step aside for a memory that is showing its words
    const said = this.tall ? this.words.list.filter((x) => x.at).map((x) => x.at) : [];
    const balls = lm === 'web' && this.web3d;
    const glass = (lm === 'brain' || planned) && this.neural;
    const up = balls ? new THREE.Vector3().setFromMatrixColumn(this.camera.matrixWorld, 1) : null;
    const own = glass && planned ? this.plan : null;
    const near = (c) => (own ? (own.solid || own.flat || !c.brainLabel ? 0 : this.camera.position.distanceToSquared(c.brainLabel)) : glass ? this.camera.position.distanceToSquared(c.brainCenter) : c.webCenter ? this.camera.position.distanceToSquared(c.webCenter) : 0);
    // on a phone the biggest topics are named first, and a name that has no room waits its turn
    const order = balls || glass ? [...this.clusterInfo].sort((a, b) => near(a) - near(b)) : this.tall ? [...this.clusterInfo].sort((a, b) => b.count - a.count) : this.clusterInfo;
    const top = this.frame.top, floor = h - this.frame.bottom;
    for (const c of order) {
      const el = this.labelEls.get(c.id);
      if (!el) continue;
      if (!c.count || !showClusters || (planned && !c.brainLabel)) { el.style.opacity = '0'; el.style.pointerEvents = 'none'; continue; }
      const anchor = own ? c.brainLabel.clone() : glass ? c.brainCenter.clone().multiplyScalar(1.16) : lm === 'brain' ? c.brainCenter : lm === 'web' ? (c.webCenter || c.center) : c.center;
      if (own) anchor.copy(this._live(c.brainLabel));
      const p = this._project(balls ? anchor.clone().addScaledVector(up, (c.webBall || 3) * 1.12 + 0.8) : lm === 'web' ? anchor.clone().add(new THREE.Vector3(0, (c.webR || 2) + 0.8, 0)) : anchor.clone().add(new THREE.Vector3(0, own ? 0.3 : 1.5, 0)));
      if (glass) {
        const half = (c.half ||= el.offsetWidth / 2 || 46) + 4;
        p.x = THREE.MathUtils.clamp(p.x, half, w - half);
        p.half = half;
      }
      // a name that would sit under the view's caption drops below it
      if (this.keepOut && p.x - 44 < this.keepOut.right && p.y - 30 < this.keepOut.bottom) p.y = this.keepOut.bottom + 42;
      let o = p.behind ? 0 : this.fade;
      const d = this.camera.position.distanceTo(anchor);
      o *= THREE.MathUtils.clamp((d - 6) / 10, 0, 1);
      if (lm === 'galaxy' && this.look === 'space' && d > camDist) {
        // hidden behind the black hole?
        const sd = Math.hypot(p.x - center.x, p.y - center.y);
        o *= THREE.MathUtils.clamp((sd - 50) / 60, 0.15, 1);
      }
      if (own) {
        const out = own.ring ? c.brainLabel.clone().setY(0).normalize() : null; // names on the far side step back
        if (out) o *= THREE.MathUtils.smoothstep(out.dot(this.camera.position.clone().setY(0).normalize()), -0.35, 0.1);
      } else if (lm === 'brain') {
        // labels on the far side of the brain fade back
        const facing = anchor.clone().normalize().dot(this.camera.position.clone().sub(this.view.target).normalize());
        o *= THREE.MathUtils.clamp(0.25 + facing, 0.12, 1);
      }
      if (this.tall) {
        if (p.x < -14 || p.x > w + 14 || p.y < top + 18 || p.y > floor + 26) o = 0;
        const half = (c.half ||= el.offsetWidth / 2 || 0) + 4;
        if (half > 4) p.x = THREE.MathUtils.clamp(p.x, half, w - half);
        if (shown.some((q) => Math.abs(q.x - p.x) < half + q.half - 4 && Math.abs(q.y - p.y) < 30)) o = 0;
        if (said.some((q) => p.x + half > q[0] && p.x - half < q[1] && p.y > q[2] && p.y - 30 < q[3])) o = 0;
        p.half = half;
      } else if ((balls || glass) && shown.some((q) => Math.abs(q.x - p.x) < (p.half || 42) + (q.half || 42) && Math.abs(q.y - p.y) < 30)) o *= own ? 0 : 0.12;
      if (this.focusId && this.focusId !== c.id) o *= 0.35;
      if (p.x < -50 || p.x > w + 50 || p.y < -50 || p.y > h + 50) o = 0;
      el.style.transform = `translate3d(${p.x.toFixed(1)}px, ${p.y.toFixed(1)}px, 0) translate(-50%, -100%)`;
      el.style.opacity = o.toFixed(3);
      el.style.pointerEvents = o > 0.3 ? 'auto' : 'none';
      el.classList.toggle('focused', this.focusId === c.id);
      if (o > 0.3) shown.push(p);
    }
    if (this.homeEl) {
      const p = this._project(new THREE.Vector3(0, 0, 0));
      const drop = (RS * 4.2 / Math.max(camDist, 1)) * (h / (2 * Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2))));
      const y = p.y + drop;
      // step aside for any cluster label sitting in the same spot
      const clash = shown.some((q) => Math.abs(q.x - p.x) < 80 && y - q.y > -56 && y - q.y < 8);
      const hidden = lm !== 'galaxy' || this.look === 'graph' || camDist < 40 || clash;
      this.homeEl.style.transform = `translate3d(${p.x.toFixed(1)}px, ${y.toFixed(1)}px, 0) translate(-50%, 0)`;
      this.homeEl.style.opacity = hidden ? '0' : String(this.fade);
      this.homeEl.style.pointerEvents = hidden ? 'none' : 'auto';
    }
    const shift = { center: 'translate(-50%, -50%)', right: 'translate(-100%, -50%)', left: 'translate(0, -50%)' };
    const taken = own ? shown.map((q) => [q.x - 50, q.x + 50, q.y - 30, q.y + 4]) : null;
    for (const l of this.modeLabelEls) {
      const p = this._project(l.pos);
      let o = p.behind ? 0 : this.fade;
      if (taken && this.tall) { // a phone keeps the whole name on the screen, unless its place is off it
        const lw = (l.w ||= l.el.offsetWidth), from = l.align === 'right' ? lw + 4 : l.align === 'left' ? 4 : lw / 2 + 4, to = l.align === 'right' ? w - 4 : l.align === 'left' ? w - lw - 4 : w - lw / 2 - 4;
        if (p.x < -14 || p.x > w + 14) o = 0;
        p.x = THREE.MathUtils.clamp(p.x, from, Math.max(from, to));
      }
      if (taken && o) { // a planned view: a name that has no room waits until there is some
        const lw = (l.w ||= l.el.offsetWidth), lh = (l.h ||= l.el.offsetHeight) / 2, x = l.align === 'right' ? p.x - lw : l.align === 'left' ? p.x : p.x - lw / 2, box = [x - 5, x + lw + 5, p.y - lh, p.y + lh];
        if ((this.keepOut && box[0] < this.keepOut.right && box[2] < this.keepOut.bottom) || taken.some((q) => box[0] < q[1] && box[1] > q[0] && box[2] < q[3] && box[3] > q[2])) o = 0; else taken.push(box);
      }
      if (this.tall && (p.y < top + 8 || p.y > floor + 12)) o = 0; // under the controls
      if (l.align === 'right') p.x = Math.max(p.x, (l.w ||= l.el.offsetWidth) + 10); // never cut off at the edge
      l.el.style.transform = `translate3d(${p.x.toFixed(1)}px, ${p.y.toFixed(1)}px, 0) ${shift[l.align] || shift.center}`;
      l.el.style.opacity = o.toFixed(3);
      if (l.el.tagName === 'BUTTON') {
        l.el.style.pointerEvents = o > 0.5 ? 'auto' : 'none';
        l.el.tabIndex = o > 0.5 ? 0 : -1;
      }
    }
    this._updateWords();
  }

  // ---------------------------------------------------------- words on the map
  // Now and then a memory surfaces as words beside its star, then fades. Click one to open it.
  setWords(on) {
    this.words.on = !!on;
    if (!on) for (const w of this.words.list) w.life = Math.min(w.life, (performance.now() - w.born) / 1000 + 0.4);
  }

  _spawnWord() {
    const w = this.canvas.clientWidth, h = this.canvas.clientHeight;
    const captions = this.spinal && !this.tall && w > 620;
    const pool = this.nodes.filter((n) => (n.kind === 'memory' || n.kind === 'note' || captions && n.kind === 'chat')
      && !n.off && (!this.litIds || this.litIds.has(n.id)) && ((this.kindMask >> n.kindIdx) & 1));
    if (!pool.length) return;
    const center = this._project(new THREE.Vector3());
    const left = Math.max(10, this.insetGoal) + w * 0.04;
    const right = w * 0.96 + Math.min(0, this.insetGoal);
    const taken = this.words.list.map((x) => ({ ...this._project(this._live(x.node.pos)), flip: x.flip }));
    for (let tries = 0; tries < 16; tries++) {
      const n = pool[Math.floor(Math.random() * pool.length)];
      if (this.words.list.some((x) => x.node === n)) continue;
      const text = n.kind === 'memory' ? (n.item.text || '') : (n.item.title || '');
      if (text.length < (captions ? 3 : 16)) continue;
      const p = this._project(this._live(n.pos));
      if (this._behind(n) || p.behind || p.x < left || p.x > right || p.y < (this.tall || captions ? this.frame.top + 24 : h * 0.16) || p.y > (this.tall ? h - this.frame.bottom - 30 : h * 0.8)) continue;
      if (this.extrasMode === 'galaxy' && this.look === 'space' && Math.hypot(p.x - center.x, p.y - center.y) < 150) continue;
      const flip = this.mode === 'brain' && this.forms && w > 620 ? p.x < (left + right) / 2 : p.x > (left + right) / 2;
      if (captions) {
        // Short titles sit outside the outline. Keep a separate row on each
        // side and favour the head and the top of the cord.
        if (tries < 9 && n.pos.y < 8 && this.brainLook === 'neural') continue;
        if (flip ? p.x < left + 177 : p.x > right - 177) continue;
        if (taken.some(q => q.flip === flip && Math.abs(q.y - p.y) < 21)) continue;
      } else if (taken.some(q => this.mode === 'brain' && this.forms ? Math.abs(q.y - p.y) < 34 && Math.abs(q.x - p.x) < 250 : Math.hypot(q.x - p.x, q.y - p.y) < 220)) continue;
      const el = document.createElement('button');
      el.className = captions ? 'word caption' : 'word';
      el.classList.toggle('flip', flip);
      el.innerHTML = '<i></i><span></span>';
      const limit = captions ? 27 : this.mode === 'brain' && this.forms ? 42 : 78;
      if (captions) el.title = text.slice(0, 160);
      el.querySelector('span').textContent = text.length > limit ? `${text.slice(0, limit - 1).trimEnd()}…` : text;
      el.addEventListener('click', (e) => { e.stopPropagation(); this.cb.onSelect?.(n); });
      this.labelsEl.appendChild(el);
      this.words.list.push({ el, node: n, born: performance.now(), life: 7 + Math.random() * 2, flip });
      return;
    }
  }

  _updateWords() {
    const W = this.words;
    if (!this.labelsEl) return;
    const now = performance.now();
    const calm = W.on && !this.tune.calm && !this.paused && (['galaxy', 'brain', 'rings', 'web'].includes(this.extrasMode) || (this.fam && !this.plan?.flat)) && this.morph >= 1 && this.fade > 0.9
      && !this.replaying && this.time - this.lastInteract > 2.5 && this.hoverIdx < 0 && !document.hidden;
    const captions = this.spinal && !this.tall && this.canvas.clientWidth > 620;
    if (calm && now > W.next && W.list.length < (this.tall ? 1 : captions ? 13 : this.mode === 'brain' && this.forms ? 6 : 2)) {
      this._spawnWord();
      W.next = now + (captions ? 430 + Math.random() * 230 : this.mode === 'brain' && this.forms ? 1150 + Math.random() * 750 : 4800 + Math.random() * 3200);
    }
    W.list = W.list.filter((x) => {
      let age = (now - x.born) / 1000;
      if (!calm && x.life > age + 0.5) x.life = age + 0.5;
      if (age >= x.life) { x.el.remove(); return false; }
      const p = this._project(this._live(x.node.pos));
      const o = Math.min(1, age / 0.9) * Math.min(1, (x.life - age) / 1.2) * (p.behind ? 0 : 1);
      if (this.tall) {
        const ww = (x.w ||= x.el.offsetWidth), hh = (x.h ||= x.el.offsetHeight) / 2 + 4;
        p.x = x.flip ? Math.max(p.x, ww + 6) : Math.min(p.x, this.canvas.clientWidth - ww - 6);
        x.at = [x.flip ? p.x - ww : p.x, x.flip ? p.x : p.x + ww, p.y - hh, p.y + hh];
      }
      x.el.style.transform = `translate3d(${p.x.toFixed(1)}px, ${p.y.toFixed(1)}px, 0) ${x.flip ? 'translate(-100%, -50%)' : 'translate(0, -50%)'}`;
      x.el.style.opacity = o.toFixed(3);
      x.el.style.pointerEvents = o > 0.5 ? 'auto' : 'none';
      return true;
    });
  }
}
