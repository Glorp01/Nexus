// The map of one task: the agent in the middle, what it touches around it, as fine points of light
// with real depth. Drawn only while it's on screen, and it only turns while the agent is working.
// `tall` is the phone's layout: the points climb the two sides of the screen and their names run
// inwards, and a tap picks the nearest one.
const FONT = '"Segoe UI Variable Text","Segoe UI",sans-serif';
const PLACES = { mem: [-1, -0.62], read: [1, -0.62], edit: [1, 0.62], cmd: [-1, 0.62] };
const MAX = 8;

const sprites = new Map();
function glow(color) {
  if (!sprites.has(color)) {
    const c = document.createElement('canvas');
    c.width = c.height = 64;
    const g = c.getContext('2d');
    const r = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    r.addColorStop(0, color); r.addColorStop(0.16, `${color}66`); r.addColorStop(0.45, `${color}1c`); r.addColorStop(1, `${color}00`);
    g.fillStyle = r;
    g.fillRect(0, 0, 64, 64);
    sprites.set(color, c);
  }
  return sprites.get(color);
}
const hash = (s) => { let h = 2166136261; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619); return ((h >>> 0) % 10007) / 10007; };

export function createTaskMap(canvas, tip, { onPick, tall = false }) {
  const g = canvas.getContext('2d');
  const still = matchMedia('(prefers-reduced-motion: reduce)');
  let data = null;
  let moving = false;
  let raf = 0;
  let turn = 0;
  let last = 0;
  let hover = null;
  let hits = [];
  const born = new Map(); // point -> when it first appeared
  const dust = Array.from({ length: 420 }, (_, i) => {
    const a = hash(`a${i}`) * 6.283, b = Math.acos(2 * hash(`b${i}`) - 1), q = 0.35 + 0.95 * Math.cbrt(hash(`c${i}`));
    return [Math.sin(b) * Math.cos(a) * q * 1.25, Math.cos(b) * q * 0.8, Math.sin(b) * Math.sin(a) * q, 0.35 + hash(`d${i}`) * 0.75];
  });

  function frame(t) {
    raf = 0;
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (!data || !w || !h) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) { canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr); }
    const dt = Math.min(0.05, (t - last) / 1000 || 0);
    last = t;
    if (moving && !still.matches) turn += dt;
    const yaw = Math.sin(turn * 0.22) * 0.2, tilt = Math.sin(turn * 0.17) * 0.07;
    const cy = Math.cos(yaw), sy = Math.sin(yaw), ct = Math.cos(tilt), st = Math.sin(tilt);
    const R = tall ? w * 0.5 : Math.min(w * 0.36, h * 0.5);
    const V = tall ? h * 0.5 : R;
    const size = tall ? 12 : 11;
    const at = (x, y, z) => {
      const X = x * cy + z * sy, Z0 = -x * sy + z * cy, Y = y * ct - Z0 * st, Z = y * st + Z0 * ct;
      const k = 3.4 / (3.4 - Z);
      return [w / 2 + X * R * k, h / 2 - 6 + Y * V * k, k];
    };
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, w, h);
    g.fillStyle = '#a9a9a4';
    for (const [x, y, z, s] of dust) {
      const [X, Y, k] = at(x, y, z);
      g.globalAlpha = Math.max(0.04, Math.min(0.42, (k - 0.72) * 0.62));
      g.beginPath(); g.arc(X, Y, s * k * 0.85, 0, 6.283); g.fill();
    }
    const beat = moving && !still.matches ? 0.5 + 0.5 * Math.sin(t / 420) : 0.6;
    const point = (X, Y, r, color, power) => {
      const s = r * (7 + 5 * power);
      g.globalAlpha = 0.5 + 0.5 * power;
      g.drawImage(glow(color), X - s, Y - s, s * 2, s * 2);
      g.globalAlpha = 1;
      g.fillStyle = color;
      g.beginPath(); g.arc(X, Y, r, 0, 6.283); g.fill();
      if (power > 0.5) { g.fillStyle = '#fff'; g.globalAlpha = power * 0.75; g.beginPath(); g.arc(X, Y, r * 0.45, 0, 6.283); g.fill(); g.globalAlpha = 1; }
    };
    const words = (text, X, Y, { align = 'center', color = '#ececea', font = `600 12px ${FONT}` } = {}) => {
      g.font = font; g.textAlign = align; g.textBaseline = 'middle';
      g.lineWidth = 4; g.strokeStyle = '#0b0b0b'; g.lineJoin = 'round';
      g.strokeText(text, X, Y); g.fillStyle = color; g.fillText(text, X, Y);
    };
    const fit = (text, max, font) => {
      g.font = font;
      let s = String(text).replace(/\s+/g, ' ').slice(0, 120);
      if (g.measureText(s).width <= max) return s;
      while (s.length > 2 && g.measureText(`${s}…`).width > max) s = s.slice(0, -1);
      return `${s.trimEnd()}…`;
    };
    const small = `${size}px ${FONT}`;
    const [ox, oy, ok] = at(0, 0, 0);
    hits = [];
    const labels = [];
    for (const hub of data.hubs) {
      const [px, py] = PLACES[hub.key];
      const hz = (px * py > 0 ? 1 : -1) * 0.32;
      const [hx, hy, hk] = tall ? at(px * 0.76, Math.sign(py) * 0.25, hz) : at(px * 0.5, py * 0.78, hz);
      const empty = !hub.items.length;
      // the line from the agent to this group, with light running along it while it's in use
      const mx = (ox + hx) / 2 + (oy - hy) * 0.14, my = (oy + hy) / 2 + (hx - ox) * 0.14;
      g.strokeStyle = hub.color; g.lineWidth = 1; g.globalAlpha = empty ? 0.1 : hub.live ? 0.75 : 0.32;
      g.beginPath(); g.moveTo(ox, oy); g.quadraticCurveTo(mx, my, hx, hy); g.stroke();
      if (hub.live && moving && !still.matches) {
        for (let i = 0; i < 3; i++) {
          const q = (t / 1500 + i / 3) % 1, u = 1 - q;
          point(u * u * ox + 2 * u * q * mx + q * q * hx, u * u * oy + 2 * u * q * my + q * q * hy, 1.2, hub.color, 0.4);
        }
      }
      const list = hub.items.slice(0, MAX);
      const side = Math.sign(px);
      list.forEach((it, i) => {
        if (!born.has(it.key)) born.set(it.key, t);
        const grown = still.matches ? 1 : 1 - (1 - Math.min(1, Math.max(0, t - born.get(it.key)) / 500)) ** 3;
        // a fan on the outer side of the group, near and far by turns
        const f = list.length === 1 ? 0 : (i / (list.length - 1)) * 2 - 1;
        const z = hz + (i % 2 ? -0.07 : 0.07);
        const reach = 0.17 + 0.12 * Math.cos(f * 1.5) + (i % 2 ? 0.07 : 0);
        const [X, Y, k] = tall ? at(px * (i % 2 ? 0.82 : 0.74), Math.sign(py) * (0.25 + (0.11 + i * 0.068) * grown), hz)
          : at(px * 0.5 + side * reach * grown, py * 0.78 + f * 0.041 * list.length * grown, z);
        const fresh = it.at ? Math.max(0, 1 - (Date.now() - it.at) / 8000) : 0;
        const power = it.live && moving ? 0.6 + 0.4 * beat : Math.max(0.12, fresh * 0.8);
        const color = it.color || hub.color;
        g.strokeStyle = color; g.globalAlpha = (it.live ? 0.7 : 0.22 + fresh * 0.3) * grown; g.lineWidth = 1;
        g.beginPath(); g.moveTo(hx, hy); g.lineTo(X, Y); g.stroke();
        point(X, Y, (it.live ? 3 : 2.1) * k, color, power);
        const out = tall ? -side : side; // which way its name runs
        const room = tall ? w * 0.5 - 12 - (side < 0 ? X : w - X) : (side < 0 ? X : w - X) - 24;
        const text = room > 34 ? fit(it.label, Math.min(room, 230), small) : '';
        g.font = small;
        const tw = g.measureText(text).width;
        hits.push({ ...it, x0: out < 0 ? X - 14 - tw : X - 9, x1: out < 0 ? X + 9 : X + 14 + tw, y: Y });
        labels.push(() => {
          g.globalAlpha = grown;
          words(text, X + out * 11, Y, { align: out < 0 ? 'right' : 'left', font: small, color: it.live || hover === it.key ? '#fff' : fresh > 0.2 ? '#dededb' : '#a3a3a0' });
          g.globalAlpha = 1;
        });
      });
      point(hx, hy, (empty ? 2.4 : 3.8) * hk, hub.color, hub.live ? 0.6 + 0.4 * beat : empty ? 0 : 0.3);
      const more = hub.items.length - list.length;
      const at1 = tall ? [hx - side * 13, hy - (more > 0 ? 8 : 0)] : [hx - side * 6, hy - 17];
      const at2 = tall ? [hx - side * 13, hy + 8] : [hx - side * 6, hy + 17];
      labels.push(() => words(hub.label, ...at1, { align: side < 0 ? 'left' : 'right', color: empty ? '#7a7a77' : '#ececea', ...(tall ? { font: `600 13.5px ${FONT}` } : {}) }));
      if (more > 0) labels.push(() => words(`${more} more`, ...at2, { align: side < 0 ? 'left' : 'right', font: `${tall ? 11.5 : 10.5}px ${FONT}`, color: '#8b8b88' }));
    }
    point(ox, oy, 6 * ok, data.center.color, moving ? 0.6 + 0.4 * beat : 0.5);
    labels.push(() => words(data.center.label, ox, oy + 30));
    labels.push(() => words(fit(data.center.sub || '', 240, small), ox, oy + 47, { font: small, color: '#a3a3a0' }));
    for (const l of labels) l();
    const settling = [...born.values()].some((b) => t - b < 600) || data.hubs.some((x) => x.items.some((i) => i.at && Date.now() - i.at < 8200));
    if (((moving && !still.matches) || settling) && !document.hidden) raf = requestAnimationFrame(frame);
  }
  const draw = () => { if (!raf && data) raf = requestAnimationFrame(frame); };
  new ResizeObserver(draw).observe(canvas);
  document.addEventListener('visibilitychange', draw);
  const hit = (e) => hits.find((x) => e.offsetX >= x.x0 && e.offsetX <= x.x1 && Math.abs(e.offsetY - x.y) < 9);
  if (!tall) canvas.addEventListener('mousemove', (e) => {
    const n = hit(e);
    canvas.style.cursor = n && (n.entry || n.file) ? 'pointer' : 'default';
    if ((n?.key || null) === hover) return;
    hover = n?.key || null;
    tip.classList.toggle('hidden', !n);
    if (n) {
      tip.textContent = n.file || n.label;
      tip.style.left = `${Math.max(8, Math.min(e.offsetX + 14, canvas.clientWidth - 330))}px`;
      tip.style.top = `${n.y + 16}px`;
    }
    draw();
  });
  if (!tall) canvas.addEventListener('mouseleave', () => { hover = null; tip.classList.add('hidden'); draw(); });
  const nearest = (e) => hits.filter((x) => e.offsetX >= x.x0 - 12 && e.offsetX <= x.x1 + 12 && Math.abs(e.offsetY - x.y) < 16)
    .sort((a, b) => Math.abs(e.offsetY - a.y) - Math.abs(e.offsetY - b.y))[0];
  canvas.addEventListener('click', (e) => {
    const n = tall ? nearest(e) : hit(e);
    if (!tall) { if (n) onPick(n); return; }
    hover = n?.key || null;
    onPick(n || null);
    draw();
  });

  return {
    show(d, live) {
      if (data?.id !== d.id) { born.clear(); hover = null; tip.classList.add('hidden'); }
      data = d;
      moving = live;
      draw();
    },
    stop() { data = null; cancelAnimationFrame(raf); raf = 0; },
  };
}
