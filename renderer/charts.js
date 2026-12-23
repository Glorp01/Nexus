// Charts: what your brain looks like as numbers. Every figure is worked out on this computer.
import { habits, pace, trends, river, tiles, hourName } from './think.js';
import { KINDS, topicHex } from './galaxy.js';

const NS = 'http://www.w3.org/2000/svg';
const DAY = 864e5;

export function drawCharts(el, { $, $$, esc, state, clusterName, trunc, color, kindOf, KIND, plural, go, textOf, showDetail }) {
  const b = state.brain, now = Date.now();
  const all = [...b.memories, ...b.notes, ...b.chats].filter((e) => (e.createdAt || 0) > 0);
  if (all.length < 5) { el.innerHTML = '<div class="empty">Charts appear once there are a few more entries in your brain.</div>'; return; }
  const h = habits(all, now), P = pace(all, now), T = trends(all, now);
  const pct = (x, y) => (y ? `${x >= y ? 'up' : 'down'} ${Math.abs(Math.round((x / y - 1) * 100))}% on the 30 days before` : 'your first 30 days');
  const day = (t, o = { month: 'short', day: 'numeric' }) => new Date(t).toLocaleDateString(undefined, o);
  const one = (n) => (n >= 10 ? Math.round(n).toLocaleString() : n.toFixed(1).replace(/\.0$/, ''));
  const fig = (n, name, more) => `<div class="ex-fig"><b>${n}</b><span>${name}</span><small>${more}</small></div>`;
  const used = b.memories.filter((m) => m.recalls).length;
  el.innerHTML = `
    <div class="ex-figs">${fig(h.recent.toLocaleString(), 'entries in 30 days', pct(h.recent, h.before))}${fig(h.streak, h.streak === 1 ? 'day in a row' : 'days in a row', `longest: ${plural(h.best, 'day')}`)}${fig(one(h.focus), 'topics in focus', h.focusBefore ? (Math.abs(h.focus - h.focusBefore) < 0.5 ? 'about the same as before' : `${h.focus < h.focusBefore ? 'narrower' : 'wider'} than before (${one(h.focusBefore)})`) : 'where your last 30 days went')}${fig(`${Math.round((used / (b.memories.length || 1)) * 100)}%`, 'of memories used by an AI', plural(used, 'memory', 'memories'))}${fig(hourName(h.hour), 'your busiest hour', `most often on a ${new Date(2024, 0, 1 + h.weekday).toLocaleDateString(undefined, { weekday: 'long' })}`)}</div>
    <div class="ex-grid ch">
      <section class="ex-card wide"><h3>How your attention moved</h3><p class="hint">Each band is a topic. It widens when you add more to it.</p><div class="ch-box" data-c="river"></div></section>
      <section class="ex-card half"><h3>Your pace, and where it's heading</h3><p class="hint">${P.goal ? `At this pace you'll reach ${P.goal.n.toLocaleString()} entries around ${day(P.goal.at, P.goal.at - now > 300 * DAY ? { month: 'long', year: 'numeric' } : { month: 'long', day: 'numeric' })}.` : 'Entries added each week.'}</p><div class="ch-box" data-c="pace"></div><div class="ch-key"><span><i class="bar"></i>each week</span><span><i class="ln"></i>four-week average</span>${P.next.length ? '<span><i class="fc"></i>estimate, with its likely range</span>' : ''}</div></section>
      <section class="ex-card half"><h3>Words on the move</h3><p class="hint">How often they come up now, against the three months before.</p><div class="ch-words" data-c="words"></div></section>
      <section class="ex-card half"><h3>What your brain is made of</h3><p class="hint">Bigger blocks hold more memories. Inside each topic, colours show the kinds.</p><div class="ch-box" data-c="tree"></div><div class="ch-key">${KINDS.filter((k) => b.memories.some((m) => kindOf(m) === k.id)).map((k) => `<span><i class="sw" style="background:${k.color}"></i>${k.label}</span>`).join('')}</div></section>
      <section class="ex-card half"><h3>Which memories earn their place</h3><p class="hint">Higher means your AIs used it more. Further left means older. Bigger means more important.</p><div class="ch-box" data-c="use"></div></section>
    </div><div class="ex-tip hidden"></div>`;
  const tip = $('.ex-tip', el);
  const at = (e, html) => {
    tip.classList.toggle('hidden', !html);
    if (!html) return;
    tip.innerHTML = html;
    const r = el.getBoundingClientRect(), x = e.clientX - r.left;
    tip.style.left = `${x > r.width - 270 ? x - tip.offsetWidth - 14 : x + 14}px`;
    tip.style.top = `${e.clientY - r.top + el.scrollTop + 14}px`;
  };
  const make = (name, H, draw, label) => { const box = $(`[data-c="${name}"]`, el), W = Math.max(260, box.clientWidth); box.innerHTML = `<svg xmlns="${NS}" width="${W}" height="${H}" role="group" aria-label="${label}">${draw(W, H)}</svg>`; const s = $('svg', box); s.addEventListener('pointerleave', () => { at(null); s.classList.remove('aim'); }); return s; };
  const smooth = (pts) => pts.map(([x, y], i) => { if (!i) return `${x.toFixed(1)},${y.toFixed(1)}`; const [u, v] = pts[i - 1], m = (u + x) / 2; return `C${m.toFixed(1)},${v.toFixed(1)} ${m.toFixed(1)},${y.toFixed(1)} ${x.toFixed(1)},${y.toFixed(1)}`; }).join('');

  // ---- topics over time, stacked around the middle
  {
    const R = river(all, b.clusters, now), n = R.times.length;
    const order = []; // the biggest in the middle, the rest outside it, so bands wobble less
    R.layers.forEach((l, i) => (i % 2 ? order.push(l) : order.unshift(l)));
    const tot = R.times.map((_, i) => order.reduce((s, l) => s + l.v[i], 0)), max = Math.max(...tot);
    let X, hexOf = (l) => (l.i < 0 ? '#5e5e5b' : topicHex(l.i));
    const svg = make('river', 290, (W, H) => {
      X = (i) => (n > 1 ? (i / (n - 1)) * W : W / 2);
      const base = tot.map((t) => H / 2 - 8 - (t / max) * (H / 2 - 22)), unit = (H - 44) / max;
      let bands = '', names = '';
      const taken = [];
      for (const l of order) {
        const up = [], down = [];
        let wide = 0, where = 0;
        l.v.forEach((v, i) => { up.push([X(i), base[i]]); base[i] += v * unit; down.push([X(i), base[i]]); if (v * unit > wide && X(i) > 60 && X(i) < W - 60) { wide = v * unit; where = i; } });
        bands += `<path data-l="${esc(l.id || '')}" fill="${hexOf(l)}" d="M${smooth(up)}L${smooth(down.reverse())}Z"/>`;
        const y = base[where] - wide / 2;
        if (wide > 17 && !taken.some((t) => Math.abs(t.x - X(where)) < 100 && Math.abs(t.y - y) < 15)) { taken.push({ x: X(where), y }); names += `<text class="in" x="${X(where)}" y="${y}" dy="0.32em" text-anchor="middle">${esc(trunc(l.name, 22))}</text>`; }
      }
      const every = Math.max(1, Math.ceil(n / Math.max(3, W / 110)));
      return `<line class="grid" x1="0" x2="${W}" y1="${H - 20}" y2="${H - 20}"/>${bands}${names}<line class="cross" y1="6" y2="${H - 20}" style="display:none"/>${R.times.map((t, i) => (i % every || X(i) > W - 30 ? '' : `<text x="${X(i)}" y="${H - 4}" text-anchor="${i ? 'middle' : 'start'}">${day(t, R.unit === 'month' ? { month: 'short', year: '2-digit' } : undefined)}</text>`)).join('')}`;
    }, 'Entries by topic over time');
    svg.addEventListener('pointermove', (e) => {
      const id = e.target.dataset?.l, i = Math.max(0, Math.min(n - 1, Math.round(((e.clientX - svg.getBoundingClientRect().left) / svg.clientWidth) * (n - 1))));
      const l = id != null && R.layers.find((x) => (x.id || '') === id), c = $('.cross', svg);
      svg.classList.toggle('aim', !!l);
      $$('path', svg).forEach((p) => p.classList.toggle('lit', p.dataset.l === id));
      c.style.display = ''; c.setAttribute('x1', X(i)); c.setAttribute('x2', X(i));
      const top = R.layers.filter((x) => x.raw[i]).sort((x, y) => y.raw[i] - x.raw[i]).slice(0, 5);
      at(e, `<b>${R.unit === 'month' ? day(R.times[i], { month: 'long', year: 'numeric' }) : `Week of ${day(R.times[i])}`}</b><br>${(l ? [l] : top).map((x) => `<i class="dot" style="background:${hexOf(x)}"></i>${esc(x.name)}: ${x.raw[i]}`).join('<br>') || 'Nothing added'}`);
    });
    svg.addEventListener('click', (e) => { const id = e.target.dataset?.l; if (id) go('cards', { topic: id }); });
  }

  // ---- pace
  {
    const L = [...P.weeks, ...P.next], max = Math.max(1, ...P.weeks.map((w) => w.n), ...P.next.map((w) => w.hi));
    const nice = [1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000, 2000, 5000].find((s) => max / s <= 4) || Math.ceil(max / 4);
    const top = Math.ceil(max / nice) * nice;
    const svg = make('pace', 230, (W, H) => {
      const R = 34, B = 20, bw = (W - R) / L.length, y = (v) => 8 + (1 - v / top) * (H - B - 8), x = (i) => i * bw + bw / 2, k = P.weeks.length;
      const band = P.next.length ? `<polygon class="band" points="${P.next.map((w, i) => `${x(k + i)},${y(w.hi)}`).join(' ')} ${P.next.map((w, i) => `${x(k + i)},${y(w.lo)}`).reverse().join(' ')}"/><path class="fc" d="M${x(k - 1)},${y(P.weeks.at(-1)?.avg || 0)}${P.next.map((w, i) => `L${x(k + i)},${y(w.n)}`).join('')}"/>` : '';
      return `${Array.from({ length: Math.round(top / nice) + 1 }, (_, i) => `<line class="grid" x1="0" x2="${W - R}" y1="${y(i * nice)}" y2="${y(i * nice)}"/><text x="${W - R + 7}" y="${y(i * nice) + 4}">${(i * nice).toLocaleString()}</text>`).join('')}
        ${P.weeks.map((w, i) => `<rect class="bar" x="${i * bw + 1}" width="${Math.max(1, bw - 2)}" y="${y(w.n)}" height="${H - B - y(w.n)}" rx="2"/>`).join('')}${band}
        <path class="avg" d="M${smooth(P.weeks.map((w, i) => [x(i), y(w.avg)]))}"/>
        ${L.map((w, i) => (i % Math.ceil(L.length / 5) ? '' : `<text x="${x(i)}" y="${H - 4}" text-anchor="${i ? 'middle' : 'start'}">${day(w.t)}</text>`)).join('')}${L.map((w, i) => `<rect class="hit" data-i="${i}" x="${i * bw}" y="0" width="${bw}" height="${H - B}"/>`).join('')}`;
    }, 'Entries each week with an estimate of the next four');
    svg.addEventListener('pointermove', (e) => { const w = L[e.target.dataset?.i]; at(e, w && `<b>Week of ${day(w.t)}</b><br>${'avg' in w ? `${plural(w.n, 'entry', 'entries')}<br>four-week average ${one(w.avg)}` : `estimate: about ${one(w.n)}<br>likely ${Math.round(w.lo)} to ${Math.round(w.hi)}`}`); });
  }

  // ---- words
  {
    const box = $('[data-c="words"]', el), list = (l, up) => l.map((x) => { const m = Math.max(...x.spark); return `<button data-word="${esc(x.w)}" title="Read the entries that mention it"><b>${esc(x.w)}</b><svg viewBox="0 0 88 22" aria-hidden="true"><polyline points="${x.spark.map((v, i) => `${i * 8},${20 - (v / m) * 17}`).join(' ')}"/></svg><em>${up ? (x.old ? `${(2 ** x.score).toFixed(1)}× more` : 'new') : x.new ? `${(2 ** -x.score).toFixed(1)}× less` : 'gone quiet'}</em></button>`; }).join('');
    box.innerHTML = !T.enough || !(T.rising.length + T.fading.length) ? '<p class="hint">Nothing is changing much yet. This fills in as you use Nexus over a few months.</p>' : `<div><small>Rising</small>${list(T.rising, true) || '<p class="hint">Nothing new stands out.</p>'}</div><div><small>Fading</small>${list(T.fading, false) || '<p class="hint">Nothing has dropped off.</p>'}</div>`;
    $$('[data-word]', box).forEach((x) => x.addEventListener('click', () => go('cards', { q: x.dataset.word })));
  }

  // ---- what it's made of
  {
    const by = new Map();
    for (const m of b.memories) { if (!by.has(m.clusterId)) by.set(m.clusterId, []); by.get(m.clusterId).push(m); }
    const topics = b.clusters.map((c, i) => ({ id: c.id, name: c.name, i, n: by.get(c.id)?.length || 0 }));
    const svg = make('tree', 300, (W, H) => tiles(topics, 0, 0, W, H).map((t) => {
      const head = t.w > 54 && t.h > 34 ? 19 : 0;
      const kinds = KINDS.map((k) => ({ k, n: by.get(t.id).filter((m) => kindOf(m) === k.id).length }));
      return `<g>${tiles(kinds, t.x + 1.5, t.y + 1.5 + head, Math.max(1, t.w - 3), Math.max(1, t.h - 3 - head)).map((k) => `<rect data-t="${t.id}" data-k="${k.k.id}" data-n="${k.n}" x="${k.x + 0.75}" y="${k.y + 0.75}" width="${Math.max(0.5, k.w - 1.5)}" height="${Math.max(0.5, k.h - 1.5)}" rx="2.5" fill="${k.k.color}"/>`).join('')}${head ? `<text x="${t.x + 4}" y="${t.y + 14}"><tspan class="nm">${esc(trunc(t.name, Math.max(3, Math.floor((t.w - 34) / 6.4))))}</tspan>${t.w > 90 ? `<tspan dx="6">${t.n}</tspan>` : ''}</text>` : ''}</g>`;
    }).join(''), 'Memories by topic and kind');
    svg.classList.add('tree');
    svg.addEventListener('pointermove', (e) => { const d = e.target.dataset; at(e, d?.k && `<b>${esc(clusterName(d.t))}</b><br><i class="dot" style="background:${KIND[d.k].color}"></i>${KIND[d.k].label}: ${d.n}`); });
    svg.addEventListener('click', (e) => { const d = e.target.dataset; if (d?.k) go('cards', { topic: d.t, kind: d.k }); });
  }

  // ---- which are used
  {
    const M = b.memories.filter((m) => m.createdAt), old = Math.max(DAY * 7, ...M.map((m) => now - m.createdAt)), most = Math.max(4, ...M.map((m) => m.recalls || 0));
    const svg = make('use', 300, (W, H) => {
      const R = 34, B = 20, x = (m) => 10 + (1 - Math.sqrt((now - m.createdAt) / old)) * (W - R - 24), y = (n) => H - B - 8 - (Math.sqrt(n) / Math.sqrt(most)) * (H - B - 24);
      const ticks = [0, 1, 4, 9, 16, 25, 50, 100, 200, 400].filter((n) => n <= most).filter((n, i, l) => !i || y(l[i - 1]) - y(n) > 15 || n === 1);
      return `${ticks.map((n) => `<line class="grid" x1="0" x2="${W - R}" y1="${y(n)}" y2="${y(n)}"/><text x="${W - R + 7}" y="${y(n) + 4}">${n}×</text>`).join('')}
        ${M.slice().sort((p, q) => (q.importance || 0) - (p.importance || 0)).map((m) => { const j = m.recalls ? 0 : ((m.id.charCodeAt(m.id.length - 1) * 7) % 9) - 4; return `<circle data-id="${m.id}" cx="${x(m).toFixed(1)}" cy="${(y(m.recalls || 0) + j).toFixed(1)}" r="${2.2 + (m.importance || 2) * 0.75}" fill="${color(m)}"/>`; }).join('')}
        <text class="q" x="12" y="16">Old and still useful</text><text class="q" x="12" y="${H - B - 22}">Old and never needed</text>
        <text x="8" y="${H - 4}">${day(now - old, { month: 'short', year: 'numeric' })}</text><text x="${W - R}" y="${H - 4}" text-anchor="end">Today</text>`;
    }, 'Memories by age and how often AIs used them');
    const byId = new Map(M.map((m) => [m.id, m]));
    svg.addEventListener('pointermove', (e) => { const m = byId.get(e.target.dataset?.id); at(e, m && `<b>${esc(trunc(textOf(m), 70))}</b><br>used ${m.recalls || 0}× · ${day(m.createdAt, { month: 'short', day: 'numeric', year: 'numeric' })}`); });
    svg.addEventListener('click', (e) => { const id = e.target.dataset?.id; if (id) showDetail('memory', id); });
  }
}
