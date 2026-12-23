// Landscape: your brain as land at night. Each topic is a hill that rises with every entry, contour
// lines mark the height, and the entries themselves are lights on the slopes. The slider plays it
// back through time.
import * as THREE from '../node_modules/three/build/three.module.js';
import { placeTopics } from './think.js';
import { topicRGB } from './galaxy.js';

const MAX = 24;
const LAND = /* glsl */`
uniform vec4 uHill[${MAX}];   // x, z, spread, height
uniform vec3 uTint[${MAX}];
float ridge(vec2 p){ return sin(p.x*1.7+sin(p.y*1.1)*1.3)*sin(p.y*1.5+cos(p.x*0.9)*1.2); }
float land(vec2 p){
  float h = 0.0;
  for(int i=0;i<${MAX};i++){ vec4 k=uHill[i]; if(k.w<=0.0) continue; vec2 d=p-k.xy; float r=dot(d,d)/(k.z*k.z); h += k.w*exp(-r*1.9)*(1.0+0.13*ridge(p*1.25+float(i)*3.1)); }
  return h + 0.07*ridge(p*0.55);
}
vec3 tint(vec2 p){
  vec3 c=vec3(0.0); float s=0.02;
  for(int i=0;i<${MAX};i++){ vec4 k=uHill[i]; if(k.w<=0.0) continue; vec2 d=p-k.xy; float w=exp(-dot(d,d)/(k.z*k.z)*1.5); c+=uTint[i]*w; s+=w; }
  return c/s;
}`;

const hash = (s) => { let h = 2166136261; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619); return h >>> 0; };
const rand = (seed) => () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };

export function openLandscape(el, { graph, colorOf, textOf, showDetail, plural, esc }) {
  const { g, a } = graph;
  if (!a.topics.length) { el.innerHTML = '<div class="empty">Your land appears here once your brain has some memories.</div>'; return null; }
  const P = placeTopics(a.topics.slice(0, MAX), a.pairs);
  const slot = new Map(P.map((p, i) => [p.id, i]));
  const nodes = g.nodes.filter((n) => slot.has(n.group)).sort((x, y) => (x.item.createdAt || 0) - (y.item.createdAt || 0));
  const T1 = Date.now(), T0 = Math.min(nodes[0]?.item.createdAt || T1, T1 - 864e5);
  const born = P.map(() => []);
  for (const n of nodes) born[slot.get(n.group)].push(n.item.createdAt || T0);
  const extent = Math.max(...P.map((p) => Math.hypot(p.x, p.z) + p.r)) + 3;

  el.innerHTML = `<canvas aria-label="Your topics as hills"></canvas><div class="ld-labels"></div><div class="ex-tip hidden"></div>
    <div class="ld-bar"><button class="pill icon" data-play aria-label="Play your brain growing" title="Watch it grow"></button><input type="range" min="0" max="1000" value="1000" aria-label="Date" /><span></span></div>
    <p class="ld-lede">Each hill is a topic and every light on it is a memory, note or chat. Linked topics stand closer together. Drag to turn, scroll to zoom.</p>`;
  const canvas = el.querySelector('canvas'), labels = el.querySelector('.ld-labels'), tip = el.querySelector('.ex-tip'), slider = el.querySelector('input'), when = el.querySelector('.ld-bar span'), play = el.querySelector('[data-play]');
  let gl;
  try { gl = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' }); } catch { el.innerHTML = '<p class="ld-lede">Landscape needs 3D graphics, which this PC isn’t offering right now.</p>'; return null; }
  gl.setClearColor(0x0b0b0b, 1);
  const px = Math.min(2, window.devicePixelRatio || 1);
  gl.setPixelRatio(px);
  const scene = new THREE.Scene(), cam = new THREE.PerspectiveCamera(38, 1, 0.1, 300);
  const hills = Array.from({ length: MAX }, (_, i) => (P[i] ? new THREE.Vector4(P[i].x, P[i].z, P[i].r, 0.001) : new THREE.Vector4()));
  const tints = Array.from({ length: MAX }, (_, i) => (P[i] ? new THREE.Vector3(...topicRGB(P[i].i)) : new THREE.Vector3()));
  const shared = { uHill: { value: hills }, uTint: { value: tints }, uTime: { value: 0 }, uNow: { value: 1 }, uFar: { value: extent }, uPx: { value: px }, uPick: { value: -1 } };

  const plane = new THREE.PlaneGeometry(extent * 2, extent * 2, 260, 260).rotateX(-Math.PI / 2);
  const ground = new THREE.Mesh(plane, new THREE.ShaderMaterial({
    uniforms: shared, transparent: true,
    vertexShader: `${LAND}\nvarying vec3 vP; varying vec3 vN; void main(){ vec3 p=position; float e=0.06; float h=land(p.xz); vN=normalize(vec3(h-land(p.xz+vec2(e,0.0)),e,h-land(p.xz+vec2(0.0,e)))); p.y=h; vP=p; gl_Position=projectionMatrix*modelViewMatrix*vec4(p,1.0); }`,
    fragmentShader: `${LAND}\nuniform float uTime; uniform float uFar; varying vec3 vP; varying vec3 vN;
      float line(float v,float w){ float d=fwidth(v); float f=abs(fract(v-0.5)-0.5)/max(d,1e-5); return (1.0-smoothstep(w-0.5,w+0.7,f))*(1.0-smoothstep(0.25,0.7,d)); }
      void main(){
        float h=vP.y; vec3 c=tint(vP.xz); vec3 n=normalize(vN);
        float up=smoothstep(0.05,2.6,h);
        float lit=max(0.0,dot(n,normalize(vec3(-0.5,0.55,0.35))));
        float rim=pow(1.0-abs(dot(n,normalize(cameraPosition-vP))),2.6);
        vec3 col=vec3(0.041)+c*(0.022+0.13*up)*(0.35+lit)+c*rim*0.24*up;
        col+=mix(vec3(0.3),c*1.15,0.8)*line(h*4.5,0.55)*(0.08+0.5*up);
        col+=mix(vec3(0.5),c*1.3,0.7)*line(h*0.9,0.9)*(0.1+0.55*up);
        float wave=exp(-pow((h-mod(uTime*0.32,4.6))*5.0,2.0)); col+=c*wave*0.1*up;   // a slow light climbing the slopes
        float a=1.0-smoothstep(uFar*0.6,uFar*0.98,length(vP.xz));
        gl_FragColor=vec4(col,a);
      }`,
  }));
  scene.add(ground);

  const N = nodes.length, pos = new Float32Array(N * 3), col = new Float32Array(N * 3), info = new Float32Array(N * 3);
  const C = new THREE.Color();
  nodes.forEach((n, i) => {
    const p = P[slot.get(n.group)], r = rand(hash(n.id)), an = r() * Math.PI * 2, d = p.r * 0.95 * Math.sqrt(r());
    pos.set([p.x + Math.cos(an) * d, 0, p.z + Math.sin(an) * d], i * 3);
    C.set(colorOf(n.item)).convertLinearToSRGB();
    col.set([C.r, C.g, C.b], i * 3);
    info.set([((n.item.createdAt || T0) - T0) / (T1 - T0), 1 + (n.item.importance || 2) * 0.22 + Math.min(1, (n.item.recalls || 0) / 10) * 0.8, r()], i * 3);
  });
  const dots = new THREE.BufferGeometry();
  dots.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  dots.setAttribute('aCol', new THREE.BufferAttribute(col, 3));
  dots.setAttribute('aInfo', new THREE.BufferAttribute(info, 3));
  dots.setAttribute('aIdx', new THREE.BufferAttribute(Float32Array.from({ length: N }, (_, i) => i), 1));
  const lights = new THREE.Points(dots, new THREE.ShaderMaterial({
    uniforms: shared, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    vertexShader: `${LAND}\nattribute vec3 aCol; attribute vec3 aInfo; attribute float aIdx; uniform float uTime; uniform float uNow; uniform float uPx; uniform float uPick; varying vec3 vC; varying float vA;
      void main(){ vec3 p=position; p.y=land(p.xz)+0.055; float on=step(aInfo.x,uNow+0.0005); float young=on*exp(-(uNow-aInfo.x)*60.0)*step(uNow,0.999); float me=1.0-step(0.5,abs(aIdx-uPick));
        vC=mix(aCol,vec3(1.0),0.25+0.5*max(young,me)); vA=on*(0.7+0.3*sin(uTime*(0.5+aInfo.z)+aInfo.z*40.0));
        vec4 v=modelViewMatrix*vec4(p,1.0); gl_Position=projectionMatrix*v; gl_PointSize=on*uPx*(aInfo.y*(1.0+young*2.5+me*1.6))*190.0/max(6.0,-v.z); }`,
    fragmentShader: 'varying vec3 vC; varying float vA; void main(){ float d=length(gl_PointCoord-0.5)*2.0; if(d>1.0) discard; float core=smoothstep(0.34,0.1,d), glow=pow(1.0-d,3.0)*0.42; gl_FragColor=vec4(mix(vC,vec3(1.0),core*0.55)*(core+glow)*vA,1.0); }',
  }));
  lights.frustumCulled = false;
  lights.renderOrder = 1; // after the ground, whichever centre is nearer the camera
  scene.add(lights);

  // the strongest links between topics, as arcs with a light running along them
  const arcs = a.pairs.filter((p) => slot.has(p.a.id) && slot.has(p.b.id)).slice(0, 16);
  const S = 48, seg = [], along = [], str = [], ends = [], tone = [];
  arcs.forEach((p, k) => {
    const u = slot.get(p.a.id), v = slot.get(p.b.id);
    for (let i = 0; i < S; i++) for (const j of [i, i + 1]) { seg.push(0, 0, 0); along.push(j / S); str.push(0.35 + 0.65 * (p.n / arcs[0].n), (k * 0.37) % 1); ends.push(u, v); tone.push(...topicRGB(j < S / 2 ? P[u].i : P[v].i)); }
  });
  const web = new THREE.BufferGeometry();
  for (const [name, arr, n] of [['position', seg, 3], ['aT', along, 1], ['aS', str, 2], ['aE', ends, 2], ['aCol', tone, 3]]) web.setAttribute(name, new THREE.BufferAttribute(new Float32Array(arr), n));
  const bridge = new THREE.LineSegments(web, new THREE.ShaderMaterial({
    uniforms: shared, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    vertexShader: `${LAND}\nattribute float aT; attribute vec2 aS; attribute vec2 aE; attribute vec3 aCol; varying float vT; varying vec2 vS; varying vec3 vC;
      void main(){ vec4 a=uHill[int(aE.x+0.5)], b=uHill[int(aE.y+0.5)]; vec3 p=vec3(mix(a.x,b.x,aT),0.0,mix(a.y,b.y,aT)); p.y=mix(land(a.xy),land(b.xy),aT)+sin(aT*3.14159)*(0.5+distance(a.xy,b.xy)*0.2); vT=aT; vS=aS*vec2(step(0.05,a.w)*step(0.05,b.w),1.0); vC=aCol; gl_Position=projectionMatrix*modelViewMatrix*vec4(p,1.0); }`,
    fragmentShader: 'uniform float uTime; varying float vT; varying vec2 vS; varying vec3 vC; void main(){ float r=fract(uTime*0.09+vS.y)-vT; r=min(abs(r),1.0-abs(r)); gl_FragColor=vec4(vC*vS.x*(0.2+1.1*exp(-r*r*900.0)),1.0); }',
  }));
  bridge.frustumCulled = false;
  bridge.renderOrder = 1;
  scene.add(bridge);

  // ---- the hills' height at a moment, and the same sum the shader does, for labels and pointing
  const tall = Math.max(...born.map((b) => b.length));
  const heightAt = (i, t) => { const n = born[i].filter((x) => x <= t).length; return n ? 0.45 + 3.3 * Math.sqrt(n / tall) : 0; };
  const ridge = (x, y) => Math.sin(x * 1.7 + Math.sin(y * 1.1) * 1.3) * Math.sin(y * 1.5 + Math.cos(x * 0.9) * 1.2);
  const land = (x, z) => { let h = 0.07 * ridge(x * 0.55, z * 0.55); hills.forEach((k, i) => { if (k.w <= 0) return; const dx = x - k.x, dz = z - k.y; h += k.w * Math.exp((-(dx * dx + dz * dz) / (k.z * k.z)) * 1.9) * (1 + 0.13 * ridge(x * 1.25 + i * 3.1, z * 1.25 + i * 3.1)); }); return h; };
  let now = 1, target = P.map((_, i) => heightAt(i, T1)), playing = false;
  const counts = () => { const t = T0 + (T1 - T0) * now; P.forEach((p, i) => { const n = born[i].filter((x) => x <= t).length; tags[i].lastElementChild.textContent = plural(n, 'entry', 'entries'); }); };
  const tags = P.map((p) => { const b = document.createElement('button'); b.innerHTML = `<b>${esc(p.name)}</b><small></small>`; b.onclick = () => showDetail('cluster', p.id); labels.appendChild(b); return b; });
  function setNow(v) {
    now = Math.min(1, Math.max(0, v));
    shared.uNow.value = now;
    slider.value = Math.round(now * 1000);
    const t = T0 + (T1 - T0) * now;
    when.textContent = now >= 1 ? 'Today' : new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
    target = P.map((_, i) => heightAt(i, t));
    counts();
  }
  const setPlay = (on) => { playing = on; play.textContent = on ? '❚❚' : '▶'; if (on && now >= 1) setNow(0); };
  play.onclick = () => setPlay(!playing);
  slider.oninput = () => { setPlay(false); setNow(slider.value / 1000); };

  // ---- camera
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const home = extent * 2.0, eye = { yaw: 0.6, pitch: 0.62, d: home, tx: 0, tz: 0 }, goal = { ...eye };
  let idle = true, drag = null, picked = -1;
  canvas.addEventListener('pointerdown', (e) => { drag = { x: e.clientX, y: e.clientY, yaw: goal.yaw, pitch: goal.pitch, moved: 0 }; idle = false; canvas.setPointerCapture(e.pointerId); });
  canvas.addEventListener('pointermove', (e) => {
    if (drag) { const dx = e.clientX - drag.x, dy = e.clientY - drag.y; drag.moved = Math.max(drag.moved, Math.hypot(dx, dy)); goal.yaw = drag.yaw - dx * 0.006; goal.pitch = Math.min(1.45, Math.max(0.16, drag.pitch + dy * 0.005)); tip.classList.add('hidden'); return; }
    aim(e);
  });
  canvas.addEventListener('pointerup', () => { const click = drag && drag.moved < 4; drag = null; if (click && picked >= 0) showDetail(nodes[picked].kind, nodes[picked].id); });
  canvas.addEventListener('pointercancel', () => { drag = null; });
  canvas.addEventListener('pointerleave', () => { picked = shared.uPick.value = -1; tip.classList.add('hidden'); });
  canvas.addEventListener('wheel', (e) => { e.preventDefault(); idle = false; goal.d = Math.min(home * 1.6, Math.max(4, goal.d * Math.exp(e.deltaY * 0.001))); }, { passive: false });
  canvas.addEventListener('dblclick', () => { Object.assign(goal, { pitch: 0.62, d: home, tx: 0, tz: 0 }); idle = true; });
  const V = new THREE.Vector3();
  let W = 1, H = 1;
  const toScreen = (x, y, z) => { V.set(x, y, z).project(cam); return { x: (V.x * 0.5 + 0.5) * W, y: (-V.y * 0.5 + 0.5) * H, z: V.z }; };
  function aim(e) {
    const r = canvas.getBoundingClientRect(), mx = e.clientX - r.left, my = e.clientY - r.top;
    let best = -1, d = 11;
    for (let i = 0; i < N; i++) {
      if (info[i * 3] > now) continue;
      const s = toScreen(pos[i * 3], nodes[i].y || 0, pos[i * 3 + 2]);
      const q = Math.hypot(s.x - mx, s.y - my);
      if (q < d) { d = q; best = i; }
    }
    picked = shared.uPick.value = best;
    canvas.style.cursor = best >= 0 ? 'pointer' : 'grab';
    tip.classList.toggle('hidden', best < 0);
    if (best >= 0) { tip.textContent = textOf(nodes[best].item).slice(0, 120); tip.style.left = `${Math.min(W - 260, mx + 14)}px`; tip.style.top = `${my + 14}px`; }
  }
  const size = new ResizeObserver(() => { W = el.clientWidth || 1; H = el.clientHeight || 1; gl.setSize(W, H, false); cam.aspect = W / H; cam.updateProjectionMatrix(); });
  size.observe(el);

  let raf = 0, last = performance.now(), grown = 0, settled = false;
  function frame(t) {
    raf = requestAnimationFrame(frame);
    const dt = Math.min(0.25, (t - last) / 1000); last = t;
    shared.uTime.value += calm ? 0 : dt;
    if (playing) { setNow(now + dt / 14); if (now >= 1) setPlay(false); }
    let moving = false;
    hills.forEach((h, i) => { if (!P[i]) return; const d = target[i] - h.w; if (Math.abs(d) > 0.002) { h.w += d * (1 - Math.exp(-dt * (grown < 1.6 ? 2.4 : 9))); moving = true; } else h.w = target[i]; });
    grown += dt;
    if (moving || !settled) { for (let i = 0; i < N; i++) nodes[i].y = land(pos[i * 3], pos[i * 3 + 2]); settled = !moving; }
    if (idle && !calm) goal.yaw += dt * 0.035;
    const k = 1 - Math.exp(-dt * 8);
    for (const p of Object.keys(eye)) eye[p] += (goal[p] - eye[p]) * k;
    cam.position.set(eye.tx + Math.sin(eye.yaw) * Math.cos(eye.pitch) * eye.d, Math.sin(eye.pitch) * eye.d, eye.tz + Math.cos(eye.yaw) * Math.cos(eye.pitch) * eye.d);
    cam.lookAt(eye.tx, 0.6, eye.tz);
    cam.updateMatrixWorld();
    // labels stand on the peaks; the biggest topics win where two would overlap
    const used = [];
    P.forEach((p, i) => {
      const s = toScreen(p.x, land(p.x, p.z) + 0.55, p.z), b = tags[i], w = (tags[i].w ||= b.offsetWidth || 90) + 8;
      const clash = used.some((u) => Math.abs(u.x - s.x) < (u.w + w) / 2 && Math.abs(u.y - s.y) < 32);
      const show = hills[i].w > 0.1 && s.z < 1 && !clash && s.x > 20 && s.x < W - 20 && s.y > 40;
      b.style.opacity = show ? 1 : 0; b.style.pointerEvents = show ? 'auto' : 'none';
      if (show) { used.push({ ...s, w }); b.style.transform = `translate(${s.x}px,${s.y}px) translate(-50%,-100%)`; }
    });
    gl.render(scene, cam);
  }
  setNow(1); setPlay(false);
  raf = requestAnimationFrame(frame);
  return () => { cancelAnimationFrame(raf); size.disconnect(); for (const o of [ground, lights, bridge]) { o.geometry.dispose(); o.material.dispose(); } gl.dispose(); gl.forceContextLoss(); };
}
