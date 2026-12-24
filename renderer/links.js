// Neural links: what each entry connects to, and the glowing curves that show it on the map.
//
// Two kinds of link, and they look different because they mean different things:
//   linked  — a memory and the chat it came from. Solid.
//   related — two entries that share distinctive words or tags. Dotted.
// Both are worked out on this computer from the entries themselves; nothing is sent anywhere.
import * as THREE from '../node_modules/three/build/three.module.js';
import { SHADOW_GLSL } from './hole.js';

const STOP = new Set(('the and for are but not you your yours all any can had her was one our out day get has him his how man new now old see two way who '
  + 'did its let put say she too use that with have this will from they know want been good much some time very when come here just like long make many more only over '
  + 'such take than them well were what into about after again also because before being between both could does doing down during each few further having itself '
  + 'most myself nor off once other ought ourselves same should so then there these those through under until up where which while whom why would user users '
  + 'uses used using chat chats conversation conversations memory memories note notes topic entry number asked asks discussed wants wanted prefers likes works '
  + 'thing things lot really still even need needs made make makes sure going able don doesn didn isn wasn aren won couldn wouldn shouldn').split(' '));

const textOf = (n) => {
  const it = n.item;
  if (n.kind === 'chat') return `${it.title || ''} ${it.summary || ''}`;
  if (n.kind === 'note') return `${it.title || ''} ${it.title || ''} ${(it.body || '').slice(0, 1600)}`;
  return it.text || '';
};

export function wordsOf(n) {
  const out = new Map();
  for (const word of textOf(n).toLowerCase().match(/[\p{L}\p{N}][\p{L}\p{N}'’+#-]{2,}/gu) || []) {
    const raw = word.replace(/['’].*$|-+$/u, ''); // "user's" is "user"
    if (raw.length < 3 || STOP.has(raw) || /^\d+$/.test(raw)) continue;
    const w = raw.length > 4 && raw.endsWith('s') && !raw.endsWith('ss') ? raw.slice(0, -1) : raw;
    out.set(w, (out.get(w) || 0) + 1);
  }
  for (const t of n.item.tags || []) { const w = String(t).toLowerCase(); out.set(w, (out.get(w) || 0) + 2); }
  return out;
}

/** Every link between entries: [{ a, b, type, s, why }] by node index, plus each entry's own list. */
export function relate(nodes, nodeMap) {
  const N = nodes.length;
  const links = [];
  const seen = new Set();
  const key = (a, b) => (a < b ? a * N + b : b * N + a);
  for (const n of nodes) {
    if (n.kind !== 'memory') continue;
    for (const sid of n.item.sources || []) {
      const c = nodeMap.get(sid);
      if (!c || c.kind !== 'chat' || seen.has(key(n.idx, c.idx))) continue;
      seen.add(key(n.idx, c.idx));
      links.push({ a: c.idx, b: n.idx, type: 'linked', s: 1, why: [] });
    }
  }
  // shared words, weighted so that only distinctive ones count
  const docs = nodes.map(wordsOf);
  const post = new Map();
  docs.forEach((d, i) => { for (const w of d.keys()) { let p = post.get(w); if (!p) post.set(w, p = []); p.push(i); } });
  const cap = Math.max(8, Math.min(70, Math.round(N * 0.06)));
  const vec = docs.map((d) => {
    const v = [];
    let len = 0;
    for (const [w, tf] of d) {
      const df = post.get(w).length;
      const x = (1 + Math.log(tf)) * Math.log(1 + N / df);
      len += x * x;
      if (df > 1 && df <= cap) v.push([w, x]);
    }
    len = Math.sqrt(len) || 1;
    for (const e of v) e[1] /= len;
    return v;
  });
  const weight = vec.map((v) => new Map(v));
  const best = [], near = [];
  for (let i = 0; i < N; i++) {
    const score = new Map();
    for (const [w, x] of vec[i]) for (const j of post.get(w)) if (j !== i) score.set(j, (score.get(j) || 0) + x * (weight[j].get(w) || 0));
    const top = [];
    for (const [j, s] of score) {
      if (s < 0.2 || seen.has(key(i, j))) continue;
      top.push([j, s * (nodes[i].group === nodes[j].group ? 1 : 1.15)]); // a link that crosses topics says more
    }
    top.sort((p, q) => q[1] - p[1]);
    for (const [j, s] of top.slice(0, 3)) best.push([i, j, s]);
    near.push(top.slice(0, 12));
  }
  const deg = new Uint16Array(N);
  const join = (i, j, s) => {
    seen.add(key(i, j));
    deg[i]++; deg[j]++;
    const why = vec[i].filter(([w]) => weight[j].has(w)).sort((p, q) => q[1] - p[1]).slice(0, 3).map(([w]) => w);
    links.push({ a: i, b: j, type: 'related', s: Math.min(1, s), why });
  };
  // every entry that has relatives gets two first, whoever is least busy among its closest, so a
  // newcomer is not left out because stronger pairs filled everyone up
  for (const want of [1, 2]) for (let i = 0; i < N; i++) {
    if (deg[i] >= want || !near[i].length) continue;
    const floor = near[i][0][1] * 0.8;
    let pick = null;
    for (const c of near[i]) if (c[1] >= floor && !seen.has(key(i, c[0])) && (!pick || deg[c[0]] < deg[pick[0]])) pick = c;
    if (pick) join(i, pick[0], pick[1]);
  }
  // then the strongest of the rest, up to six each
  best.sort((p, q) => q[2] - p[2]);
  for (const [i, j, s] of best) if (!seen.has(key(i, j)) && deg[i] < 6 && deg[j] < 6) join(i, j, s);
  const of = new Map();
  for (const l of links) for (const i of [l.a, l.b]) { if (!of.has(i)) of.set(i, []); of.get(i).push(l); }
  return { links, of };
}

// ------------------------------------------------------------ drawing
const SEGS = 22;

const VERT = /* glsl */`
attribute vec3 iA;
attribute vec3 iB;
attribute vec3 iC;
attribute vec3 iColA;
attribute vec3 iColB;
attribute vec4 iLook;  // dotted (0/1), resting glow, signal strength, seed
attribute vec4 iEnds;  // topic a, topic b, entry a, entry b
attribute vec4 iMeta;  // replay date, born, kind a, kind b
attribute vec2 iLit;   // how much this link belongs to the lit selection, and its glow while it does
uniform vec2 uRes;
uniform float uPx;
uniform float uTime;
uniform float uFade;
uniform float uFocus;
uniform float uHover;
uniform float uHold;
uniform float uHush;     // how far the other links have stepped back for the one you point at
uniform float uLit;
uniform float uReveal;
uniform float uKindMask;
uniform vec2 uDepth;     // camera distance and scene radius, for fading the far side
uniform float uFar;      // what is left of a link on the far side
uniform vec2 uVoid;      // the black hole: how wide its disk is and its horizon; links sink into it
${SHADOW_GLSL}
/*SWAY*/
varying vec3 vCol;
varying float vT;
varying float vSide;
varying float vLen;
varying float vPx;
varying float vA;
varying float vSignal;
varying float vDot;
varying float vSeed;
varying float vOn;
float bit(float mask, float k) { return mod(floor(mask / exp2(k) + .001), 2.); }
vec3 bez(float t) { float u = 1. - t; return sway(u * u * iA + 2. * u * t * iC + t * t * iB); }
void main() {
  float t = position.x;
  vT = t; vSide = position.y; vDot = iLook.x; vSeed = iLook.w;
  vec3 p = bez(t);
  vec4 mv = modelViewMatrix * vec4(p, 1.);
  vec4 c0 = projectionMatrix * mv;
  float dt = t > .5 ? -.03 : .03;
  vec4 c1 = projectionMatrix * modelViewMatrix * vec4(bez(t + dt), 1.);
  if (c0.w < .5 || c1.w < .5) { gl_Position = vec4(2., 2., 2., 1.); return; }
  bool on = (uHover >= 0. && (abs(iEnds.z - uHover) < .5 || abs(iEnds.w - uHover) < .5))
         || (uHold >= 0. && (abs(iEnds.z - uHold) < .5 || abs(iEnds.w - uHold) < .5));
  vOn = on ? 1. : 0.;
  vec2 d = (c1.xy / c1.w - c0.xy / c0.w) * uRes * sign(dt);
  vec2 n = normalize(vec2(-d.y, d.x) + 1e-5);
  float w = (on ? 6. : 4.) * uPx;
  c0.xy += n * position.y * w * 2. / uRes * c0.w;
  if (on) c0.z = -c0.w * .97; // the ones you follow are drawn in front of everything
  gl_Position = c0;
  vLen = distance(iA, iC) + distance(iC, iB);
  // a link only a few pixels long is mostly clutter: it waits until you zoom in
  vec4 ea = projectionMatrix * modelViewMatrix * vec4(iA, 1.), eb = projectionMatrix * modelViewMatrix * vec4(iB, 1.);
  float px = distance(ea.xy / max(ea.w, .5), eb.xy / max(eb.w, .5)) * .5 * uRes.y / uPx;
  vPx = px;
  float room = on ? 1. : mix(.2, 1., smoothstep(10., 85., px));
  vCol = mix(iColA, iColB, t);
  float far = uDepth.y > 0. ? mix(uFar, 1., 1. - smoothstep(uDepth.x - uDepth.y * .5, uDepth.x + uDepth.y * mix(.1, .8, step(.01, uFar)), -mv.z)) : 1.;
  float foc = uFocus < 0. || abs(iEnds.x - uFocus) < .5 || abs(iEnds.y - uFocus) < .5 ? 1. : .15;
  float age = smoothstep(2., 3.2, uTime - iMeta.y);
  float rv = iMeta.x >= 0. ? clamp((uReveal - iMeta.x) / .012, 0., 1.) : 1.;
  float kinds = bit(uKindMask, iMeta.z) * bit(uKindMask, iMeta.w);
  float sink = uVoid.x > 0. && !on ? smoothstep(uVoid.x * .35, uVoid.x, length(p)) * clearOf(mv.xyz, (modelViewMatrix * vec4(0., 0., 0., 1.)).xyz, uVoid.y) : 1.;
  float all = sink * uFade * age * rv * kinds * room * mix(1., mix(.18, 1.25, iLit.x), uLit);
  float rest = far * foc * mix(1., .22, uHush);
  vA = all * (on ? mix(iLook.y, .62, uHush) : max(iLook.y, iLit.y * step(.01, iLit.x) * uLit) * rest);
  vSignal = all * (on ? mix(iLook.z, 1., uHush) : iLook.z * rest);
}`;

const FRAG = /* glsl */`
uniform float uTime;
uniform float uPeriod;
uniform float uPx;
varying vec3 vCol;
varying float vT;
varying float vSide;
varying float vLen;
varying float vPx;
varying float vA;
varying float vSignal;
varying float vDot;
varying float vSeed;
varying float vOn;
void main() {
  if (vA + vSignal < .002) discard;
  float d = abs(vSide);
  float core = 1. - smoothstep(.06, .26, d);
  float glow = exp(-d * d * 7.) * (1. - d * d);
  // related links are dotted, and their dots drift slowly along the curve
  // (spaced in screen pixels, so they stay round dots at any zoom)
  float s = vT * max(vPx, 14.) / 7. - uTime * .9;
  float perPx = max(length(vec2(dFdx(s), dFdy(s))) * uPx, 1e-4);
  vec2 q = vec2((fract(s) - .5) / perPx, vSide * mix(4., 6., vOn));
  float dots = mix(1.4 * (1. - smoothstep(mix(.6, 1., vOn), mix(1.3, 1.8, vOn), length(q))), .4, smoothstep(.28, .5, perPx));
  float rest = vA * (mix(core, dots, vDot) + glow * mix(.05, .16, vOn));
  // a signal: a bright head with a short tail that runs from one end to the other now and then
  float period = vOn > .5 ? 2.1 + vSeed : uPeriod * (.7 + .6 * vSeed);
  float run = clamp(.7 + vLen * .035, .9, 2.4);
  float head = mod(uTime + vSeed * 97., period) / run * 1.25 - .12;
  float along = fract(vSeed * 13.7) > .5 ? vT : 1. - vT;
  float x = (along - head) * vLen;
  float sig = exp(-x * x * 5.) + (x < 0. ? exp(x * .8) * .42 : 0.);
  float spark = vSignal * sig * (core * 1. + glow * .32);
  float ends = smoothstep(0., .035, vT) * (1. - smoothstep(.965, 1., vT));
  vec3 base = pow(max(vCol, vec3(0.)), vec3(2.2));
  vec3 col = mix(base, vec3(1.), .16) * rest + mix(base * 1.3, vec3(1.), .4) * spark;
  gl_FragColor = vec4(col * mix(.35, 1., ends), 1.);
}`;

export function linkMaterial(sway = 'vec3 sway(vec3 p) { return p; }') {
  return new THREE.ShaderMaterial({
    vertexShader: VERT.replace('/*SWAY*/', sway), fragmentShader: FRAG,
    uniforms: {
      uRes: { value: new THREE.Vector2(1, 1) }, uPx: { value: 1 }, uTime: { value: 0 }, uFade: { value: 1 }, uFocus: { value: -1 },
      uHover: { value: -1 }, uHold: { value: -1 }, uHush: { value: 0 }, uLit: { value: 0 }, uReveal: { value: 1.1 }, uKindMask: { value: 255 },
      uDepth: { value: new THREE.Vector2(0, 0) }, uFar: { value: 0.22 }, uVoid: { value: new THREE.Vector2() }, uPeriod: { value: 8 }, uSway: { value: new THREE.Vector4(0, 0, 1, 0) },
    },
    blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, depthTest: false, side: THREE.DoubleSide,
  });
}

/** items: [{ a, b, c, colA, colB, look: [4], ends: [4], meta: [4] }] */
export function linkGeometry(items) {
  const g = new THREE.InstancedBufferGeometry();
  const pos = [], idx = [];
  for (let i = 0; i <= SEGS; i++) {
    pos.push(i / SEGS, -1, 0, i / SEGS, 1, 0);
    if (i < SEGS) { const k = i * 2; idx.push(k, k + 1, k + 2, k + 1, k + 3, k + 2); }
  }
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3));
  g.setIndex(idx);
  const M = Math.max(1, items.length);
  const put = (name, size, get) => {
    const arr = new Float32Array(M * size);
    items.forEach((it, i) => arr.set(get(it), i * size));
    g.setAttribute(name, new THREE.InstancedBufferAttribute(arr, size));
  };
  const xyz = (v) => [v.x, v.y, v.z];
  put('iA', 3, (l) => xyz(l.a)); put('iB', 3, (l) => xyz(l.b)); put('iC', 3, (l) => xyz(l.c));
  put('iColA', 3, (l) => l.colA); put('iColB', 3, (l) => l.colB);
  put('iLook', 4, (l) => l.look); put('iEnds', 4, (l) => l.ends); put('iMeta', 4, (l) => l.meta); put('iLit', 2, (l) => l.lit || [0, 0]);
  g.instanceCount = items.length;
  return g;
}

// ------------------------------------------------------------ surfaces made of dots
// The Brain view's brain and the 3D web's balls: thousands of fine grey grains lying on the surface.
// Nothing is drawn between them, so the shape comes only from where the dots sit and how light falls.
const CLOUD_VERT = /* glsl */`
attribute vec3 aN;
attribute vec3 aLook;  // tone, seed, topic (-9 for none)
uniform float uPR;     // pixels per screen pixel, supersampling included
uniform float uSize;
uniform float uFade;
uniform float uFocus;
uniform float uBack;   // how much of the far side shows through
varying float vA;
void main() {
  // the grains drift in from outside and settle as the view opens
  float k = clamp(uFade * 1.5 - aLook.y * .5, 0., 1.);
  k = k * k * (3. - 2. * k);
  vec3 p = position + aN * (1. - k) * (2. + 7. * aLook.y);
  vec4 mv = modelViewMatrix * vec4(p, 1.);
  vec3 n = normalize(normalMatrix * aN);
  float facing = dot(n, normalize(-mv.xyz));
  float light = .5 + .5 * dot(n, normalize(vec3(-.45, .75, .5)));
  // dots crowd together where the surface turns away, so they dim there; otherwise the outline glows
  // and the middle looks hollow
  float near = smoothstep(-.02, .12, facing) * mix(.34, 1., smoothstep(.05, .7, facing));
  float dim = uFocus >= 0. && aLook.z > -5. && abs(aLook.z - uFocus) > .5 ? .35 : 1.;
  float px = uSize * (.75 + .5 * aLook.y) * uPR * 300. / -mv.z;
  float least = 1.25 * uPR;
  gl_PointSize = max(px, least);
  vA = k * aLook.x * mix(uBack, 1., near) * (.22 + .78 * light) * dim * clamp(px / least, .35, 1.);
  gl_Position = projectionMatrix * mv;
}`;
const CLOUD_FRAG = /* glsl */`
uniform vec3 uTint;
varying float vA;
void main() {
  float d = length(gl_PointCoord - .5) * 2.;
  float a = vA * (1. - smoothstep(.6, 1., d));
  if (a < .004) discard;
  gl_FragColor = vec4(pow(uTint, vec3(2.2)), a);
}`;

/** points: [{ p, n, tone, seed, g }] */
function cloud(points, size, back = 0.07) {
  const N = points.length;
  const pos = new Float32Array(N * 3), nor = new Float32Array(N * 3), look = new Float32Array(N * 3);
  points.forEach((q, i) => {
    const k = i * 3;
    pos[k] = q.p.x; pos[k + 1] = q.p.y; pos[k + 2] = q.p.z;
    nor[k] = q.n.x; nor[k + 1] = q.n.y; nor[k + 2] = q.n.z;
    look[k] = q.tone; look[k + 1] = q.seed; look[k + 2] = q.g ?? -9;
  });
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('aN', new THREE.BufferAttribute(nor, 3));
  geo.setAttribute('aLook', new THREE.BufferAttribute(look, 3));
  const mat = new THREE.ShaderMaterial({
    vertexShader: CLOUD_VERT, fragmentShader: CLOUD_FRAG,
    uniforms: { uPR: { value: 1 }, uSize: { value: size }, uFade: { value: 0 }, uFocus: { value: -1 }, uBack: { value: back }, uTint: { value: new THREE.Vector3(0.84, 0.84, 0.82) } },
    blending: THREE.NormalBlending, transparent: true, depthWrite: false, depthTest: false,
  });
  const m = new THREE.Points(geo, mat);
  m.frustumCulled = false;
  m.renderOrder = -6;
  m.visible = false;
  return m;
}

function random(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const GOLD = Math.PI * (3 - Math.sqrt(5));
const spread = (i, n, out) => { const y = 1 - (2 * (i + 0.5)) / n, r = Math.sqrt(Math.max(0, 1 - y * y)); return out.set(Math.cos(i * GOLD) * r, y, Math.sin(i * GOLD) * r); };

/** The 3D web's balls as a dusting of grains: balls is [{ c: centre, r: radius, g: topic }]. */
export function ballCloud(balls) {
  const rnd = random(31);
  const points = [], d = new THREE.Vector3();
  for (const b of balls) {
    const n = Math.round(Math.min(5200, Math.max(160, 34 * b.r * b.r)));
    for (let i = 0; i < n; i++) {
      spread(i, n, d);
      d.x += (rnd() - 0.5) * 0.05; d.y += (rnd() - 0.5) * 0.05; d.z += (rnd() - 0.5) * 0.05;
      d.normalize();
      points.push({ p: b.c.clone().addScaledVector(d, b.r * (1.0 + 0.02 * rnd())), n: d.clone(), tone: 0.3 + 0.3 * rnd(), seed: rnd(), g: b.g });
    }
  }
  return cloud(points, 0.1);
}
