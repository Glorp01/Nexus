// Explore's pages that work things out: Connections, Calculate, Board and Review.
// (Charts is in charts.js, Landscape in landscape.js.) Each page draws into the element it is given.
import { graphOf, analyse, pathBetween, parseQuery, calculate, hourName, textOf } from './think.js';
import { KINDS, topicHex } from './galaxy.js';

const NS = 'http://www.w3.org/2000/svg';
const EXAMPLES = ['decisions by month', 'questions by topic', 'memories by weekday', 'average importance by topic', 'chats last 30 days', 'top 10 most used memories', 'memories by ai', 'ideas since October by week'];

export function createMore(x) {
  const { $, $$, esc, api, state, rel, clusterName, trunc, toast, showDetail, color, kindOf, aiOf, AI_NAME, AI_COLOR, KIND, plural, go, remember, recall, ask } = x;
  let cache = null;
  /** The graph and what stands out in it, worked out once for each version of the brain. */
  function brainGraph() {
    if (cache?.brain !== state.brain) { const g = graphOf(state.brain); cache = { brain: state.brain, g, a: analyse(g, state.brain.clusters) }; }
    return cache;
  }
  const row = (e, side = '') => `<button class="ex-row" data-open="${e.type}:${e.id}"><i style="background:${color(e)}"></i><span>${esc(textOf(e))}</span><em>${side}</em></button>`;
  const topicDot = (id) => `<i style="background:${topicHex(state.brain.clusters.findIndex((c) => c.id === id))}"></i>`;
  const find = (q, n = 8) => {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    if (!words.length) return [];
    const b = state.brain;
    return [...b.memories, ...b.notes, ...b.chats].filter((e) => { const t = textOf(e).toLowerCase(); return words.every((w) => t.includes(w)); }).slice(0, n);
  };
  /** A search box that offers entries as you type. `pick` gets the one chosen. */
  function finder(input, pick) {
    const list = document.createElement('div');
    list.className = 'ex-offer hidden';
    list.setAttribute('role', 'listbox');
    input.after(list);
    let on = 0, found = [];
    const show = () => {
      list.classList.toggle('hidden', !found.length);
      list.innerHTML = found.map((e, i) => `<button role="option" aria-selected="${i === on}" class="${i === on ? 'on' : ''}" data-i="${i}"><i style="background:${color(e)}"></i><span>${esc(trunc(textOf(e), 90))}</span></button>`).join('');
    };
    const choose = (i) => { const e = found[i]; found = []; show(); if (e) pick(e); };
    input.addEventListener('input', () => { found = find(input.value); on = 0; show(); });
    input.addEventListener('blur', () => setTimeout(() => { found = []; show(); }, 150));
    input.addEventListener('keydown', (e) => {
      if (!found.length) return;
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); on = (on + (e.key === 'ArrowDown' ? 1 : found.length - 1)) % found.length; show(); }
      else if (e.key === 'Enter') { e.preventDefault(); choose(on); }
      else if (e.key === 'Escape') { e.stopPropagation(); found = []; show(); }
    });
    list.addEventListener('pointerdown', (e) => { const b = e.target.closest('button'); if (b) { e.preventDefault(); e.stopPropagation(); choose(+b.dataset.i); } });
  }

  // ---------------------------------------------------------------- connections
  const way = { a: null, b: null };
  function connections(el) {
    const { g, a } = brainGraph();
    if (g.nodes.length < 5) { el.innerHTML = '<div class="empty">Once there are a few more memories, this page shows how they connect.</div>'; return; }
    const ref = (e) => (e && state.brain && g.at.has(e.id) ? e : null);
    way.a = ref(way.a); way.b = ref(way.b);
    el.innerHTML = `
      <section class="ex-card wide ex-way"><h3>Find the path between two things</h3>
        <div class="ends"><label class="ex-pickbox"><input class="field" id="way-a" placeholder="Start from…" value="${esc(way.a ? textOf(way.a) : '')}" /></label><label class="ex-pickbox"><input class="field" id="way-b" placeholder="Get to…" value="${esc(way.b ? textOf(way.b) : '')}" /></label><button class="pill" data-surprise>Surprise me</button></div>
        <div class="ex-steps" aria-live="polite"></div></section>
      <div class="ex-grid">
        <section class="ex-card ex-ringcard"><h3>How your topics connect</h3><div class="ex-ring"></div><p class="hint">Thicker lines mean more shared links. Point at a topic to follow it.</p></section>
        <section class="ex-card"><h3>Your key memories</h3><p class="hint">The ones most of your brain leads back to.</p>${a.key.map((n) => row(n.item, plural(g.near[n.idx].length, 'link'))).join('') || '<p class="hint">Nothing stands out yet.</p>'}</section>
        <section class="ex-card"><h3>Bridges</h3><p class="hint">These join topics that would otherwise sit apart.</p>${a.bridges.map(({ n, topics }) => row(n.item, plural(topics.length, 'topic'))).join('') || '<p class="hint">No memory links two topics yet.</p>'}</section>
        <section class="ex-card"><h3>Gaps worth filling</h3><p class="hint">Big topics with less in common than you'd expect. A good place for a new idea.</p>${a.gaps.map((p) => `<div class="ex-gap"><span>${topicDot(p.a.id)}${esc(p.a.name)}</span><span>${topicDot(p.b.id)}${esc(p.b.name)}</span><small>${p.n ? plural(p.n, 'link') : 'no links'}</small><button class="pill" data-ask="${esc(`Looking at what you know about me, how could "${p.a.name}" and "${p.b.name}" help each other? Give me three specific ideas.`)}">Ask for ideas</button></div>`).join('') || '<p class="hint">Your topics are well connected.</p>'}</section>
        <section class="ex-card"><h3>Loose ends <em class="n">${a.loose.length}</em></h3><p class="hint">Nothing else in your brain relates to these yet.</p>${a.loose.slice(0, 6).map((n) => row(n.item, rel(n.item.createdAt))).join('') || '<p class="hint">Everything connects to something.</p>'}${a.loose.length > 6 ? '<button class="pill" data-loose>Show them all on the map</button>' : ''}</section>
      </div>`;
    ring($('.ex-ring', el), a);
    const draw = () => steps($('.ex-steps', el), g);
    finder($('#way-a', el), (e) => { way.a = e; $('#way-a', el).value = textOf(e); draw(); });
    finder($('#way-b', el), (e) => { way.b = e; $('#way-b', el).value = textOf(e); draw(); });
    $('[data-surprise]', el).onclick = () => {
      const pool = g.nodes.filter((n) => n.kind === 'memory' && g.near[n.idx].length);
      for (let i = 0; i < 60 && pool.length > 1; i++) {
        const p = pool[Math.floor(Math.random() * pool.length)], q = pool[Math.floor(Math.random() * pool.length)];
        const w = p !== q && p.group !== q.group && pathBetween(g, p.id, q.id);
        if (w && w.length > 3) { way.a = p.item; way.b = q.item; break; }
      }
      if (!way.a || !way.b) return toast('Nothing far apart is connected yet.');
      $('#way-a', el).value = textOf(way.a); $('#way-b', el).value = textOf(way.b);
      draw();
    };
    $('[data-loose]', el)?.addEventListener('click', () => x.light(a.loose.map((n) => n.id), 'Loose ends'));
    draw();
  }
  function steps(el, g) {
    if (!way.a || !way.b) { el.innerHTML = ''; return; }
    const w = pathBetween(g, way.a.id, way.b.id);
    if (!w) { el.innerHTML = '<p class="hint">Nothing connects these two yet.</p>'; return; }
    const why = (l) => (l.type === 'linked' ? 'came from this chat' : l.why.length ? `both mention ${l.why.join(', ')}` : 'related');
    el.innerHTML = `<div class="chain">${w.map(({ node, link }) => `${link ? `<span class="j"><i></i>${esc(why(link))}</span>` : ''}<button class="s" data-open="${node.kind}:${node.id}"><i style="background:${color(node.item)}"></i><b>${esc(trunc(textOf(node.item), 120))}</b><small>${esc(clusterName(node.group))}</small></button>`).join('')}</div>
      <div class="ex-count"><span>${w.length === 1 ? 'The same thing' : plural(w.length - 1, 'step')}</span><button class="pill" data-wayMap>Highlight on the map</button></div>`;
    $('[data-wayMap]', el).onclick = () => x.light(w.map((s) => s.node.id), 'The path');
  }
  function ring(el, a) {
    const T = a.topics.slice(0, 16), ids = new Set(T.map((t) => t.id));
    const pairs = a.pairs.filter((p) => ids.has(p.a.id) && ids.has(p.b.id));
    const W = 420, H = 330, R = 108, max = Math.max(1, ...pairs.map((p) => p.n)), big = Math.max(...T.map((t) => t.n));
    const at = new Map(T.map((t, i) => { const an = (i / T.length) * Math.PI * 2 - Math.PI / 2; return [t.id, { ...t, an, x: W / 2 + Math.cos(an) * R, y: H / 2 + Math.sin(an) * R }]; }));
    el.innerHTML = `<svg xmlns="${NS}" viewBox="0 0 ${W} ${H}" role="group" aria-label="Links between topics">
      ${pairs.map(({ a: p, b: q, n }) => { const u = at.get(p.id), v = at.get(q.id); return `<path data-a="${p.id}" data-b="${q.id}" d="M${u.x},${u.y}Q${W / 2},${H / 2} ${v.x},${v.y}" stroke="${topicHex(p.i)}" stroke-width="${(0.6 + (n / max) * 5).toFixed(2)}"><title>${esc(p.name)} and ${esc(q.name)}: ${plural(n, 'link')}</title></path>`; }).join('')}
      ${[...at.values()].map((t) => { const c = Math.cos(t.an), r = 3.5 + Math.sqrt(t.n / big) * 7; return `<g class="n" data-topic="${t.id}" tabindex="0" role="button" aria-label="${esc(t.name)}, ${plural(t.n, 'entry', 'entries')}"><circle cx="${t.x}" cy="${t.y}" r="${r}" fill="${topicHex(t.i)}"/><text x="${t.x + c * (r + 6)}" y="${t.y + Math.sin(t.an) * (r + 9)}" dy="0.32em" text-anchor="${c > 0.2 ? 'start' : c < -0.2 ? 'end' : 'middle'}">${esc(trunc(t.name, 18))}</text></g>`; }).join('')}</svg>`;
    const svg = $('svg', el);
    const aim = (id) => { svg.classList.toggle('aim', !!id); $$('path', svg).forEach((p) => p.classList.toggle('lit', p.dataset.a === id || p.dataset.b === id)); };
    svg.addEventListener('pointerover', (e) => aim(e.target.closest('.n')?.dataset.topic));
    svg.addEventListener('pointerleave', () => aim(null));
    const open = (e) => { const t = e.target.closest('.n')?.dataset.topic; if (t) showDetail('cluster', t); };
    svg.addEventListener('click', open);
    svg.addEventListener('keydown', (e) => { if (e.key === 'Enter') open(e); });
  }

  // ---------------------------------------------------------------- calculate
  let query = 'memories by month';
  const pins = () => { try { return JSON.parse(recall('nexus.calc') || '[]').filter((s) => typeof s === 'string').slice(0, 24); } catch { return []; } };
  const fmt = (v) => (Number.isInteger(v) ? v.toLocaleString() : v.toFixed(1));
  function solve(text) { const q = parseQuery(text, state.brain.clusters); return { q, r: calculate(q, state.brain, aiOf) }; }
  function nameOf(q, k) {
    const d = (o) => new Date(k).toLocaleDateString(undefined, o);
    switch (q.by) {
      case 'day': return d({ month: 'short', day: 'numeric' });
      case 'week': return `Week of ${d({ month: 'short', day: 'numeric' })}`;
      case 'month': return d({ month: 'short', year: 'numeric' });
      case 'year': return String(new Date(k).getFullYear());
      case 'weekday': return new Date(2024, 0, 1 + k).toLocaleDateString(undefined, { weekday: 'long' });
      case 'hour': return hourName(k);
      case 'topic': return k ? clusterName(k) : 'No topic';
      case 'ai': return AI_NAME[k] || k;
      case 'importance': return k ? `${k} of 5` : 'Not rated';
      default: return KIND[k]?.label || String(k).replace('_', ' ');
    }
  }
  const tint = (q, k) => (q.by === 'topic' ? topicHex(Math.max(0, state.brain.clusters.findIndex((c) => c.id === k))) : q.by === 'ai' ? AI_COLOR[k] : q.by === 'kind' ? KIND[k === 'chat' ? 'conversation' : k]?.color || KIND.fact.color : KIND[q.kind]?.color || '#dededb');
  function says(q) {
    const what = { entry: 'entries', memory: 'memories', chat: 'chats', note: 'notes', dead_end: 'dead ends', person: 'people' }[q.kind] || `${q.kind}s`;
    return [q.measure === 'average' ? `average ${q.field === 'recalls' ? 'uses' : q.field} of` : q.measure === 'sum' ? 'total uses of' : '', what, q.topic && `in ${clusterName(q.topic)}`, q.ai && `from ${AI_NAME[q.ai]}`, ...q.words.map((w) => `about “${w}”`), q.span, q.by && `by ${q.by === 'ai' ? 'AI' : q.by}`].filter(Boolean).join(' ');
  }
  function bars(q, rows, wide) {
    const max = Math.max(...rows.map((r) => r.value), 1);
    if (['day', 'week', 'month', 'year', 'weekday', 'hour'].includes(q.by)) {
      const every = Math.ceil(rows.length / (wide ? 8 : 4));
      return `<div class="ex-cols ${wide ? '' : 'mini'}">${rows.map((r, i) => `<button data-row="${i}" title="${esc(nameOf(q, r.key))}: ${fmt(r.value)}" aria-label="${esc(nameOf(q, r.key))}: ${fmt(r.value)}"><i style="height:${r.value ? Math.max(1.5, (r.value / max) * 100) : 0}%;background:${tint(q, r.key)}"></i>${wide && rows.length <= 16 ? `<b>${fmt(r.value)}</b>` : ''}<span>${i % every ? '' : esc(q.by === 'week' ? nameOf(q, r.key).slice(8) : q.by === 'weekday' ? nameOf(q, r.key).slice(0, 3) : nameOf(q, r.key))}</span></button>`).join('')}</div>`;
    }
    return `<div class="ex-bars calc">${rows.slice(0, wide ? 30 : 5).map((r, i) => `<button data-row="${i}"><span>${esc(nameOf(q, r.key))}</span><i><b style="width:${r.value ? Math.max(1, (r.value / max) * 100) : 0}%;background:${tint(q, r.key)}"></b></i><em>${fmt(r.value)}</em></button>`).join('')}</div>`;
  }
  function change(r) {
    if (r.before == null) return '';
    const d = r.value - r.before;
    if (!r.before) return '<small>Nothing in the same length of time before</small>';
    return `<small>${d === 0 ? 'Same as' : `${Math.abs(Math.round((d / r.before) * 100))}% ${d > 0 ? 'more' : 'less'} than`} the same length of time before (${fmt(r.before)})</small>`;
  }
  function answer(el) {
    if (!query.trim()) { el.innerHTML = ''; return; }
    const { q, r } = solve(query);
    const kept = pins().includes(query.trim());
    el.innerHTML = `${q.unknown.length ? `<p class="ex-huh">I left out ${q.unknown.map((w) => `“${esc(w)}”`).join(', ')}, because I don't know what ${q.unknown.length > 1 ? 'they mean' : 'it means'} here. To search for a word, write: about ${esc(q.unknown[0])}</p>` : ''}
      <section class="ex-card wide ex-answer"><div class="top"><div><b class="big">${fmt(r.value)}</b><span>${esc(says(q))}</span>${change(r)}</div><button class="pill" data-pin>${kept ? 'Remove from dashboard' : 'Add to dashboard'}</button></div>
      ${r.rows?.length ? bars(q, r.rows, true) : ''}
      ${r.top ? `<div class="ex-list">${r.top.map((e) => row(e, q.field === 'recalls' ? `${e.recalls || 0}×` : q.field === 'importance' ? `${e.importance || 0} of 5` : rel(e.createdAt))).join('')}</div>` : r.rows ? '' : `<div class="ex-list">${r.list.slice().sort((a, b) => b.createdAt - a.createdAt).slice(0, 12).map((e) => row(e, rel(e.createdAt))).join('')}</div>`}
      ${r.list.length ? '<button class="pill" data-onmap>Highlight on the map</button>' : ''}</section>`;
    $('[data-pin]', el).onclick = () => { const t = query.trim(), p = pins(); remember('nexus.calc', JSON.stringify(kept ? p.filter((s) => s !== t) : [...p, t])); answer(el); dash($('.ex-dash', el.parentElement)); };
    $('[data-onmap]', el)?.addEventListener('click', () => x.light(r.list.map((e) => e.id), says(q)));
    $$('[data-row]', el).forEach((b) => b.addEventListener('click', () => { const w = r.rows[+b.dataset.row]; if (w.ids.length) x.light(w.ids, `${says(q)}: ${nameOf(q, w.key)}`); }));
  }
  function dash(el) {
    const list = pins();
    el.innerHTML = list.length ? `<h3>Your dashboard</h3><div class="ex-tiles">${list.map((t, i) => { const { q, r } = solve(t); return `<article class="ex-card" data-tile="${i}" tabindex="0" role="button"><b class="big">${fmt(r.value)}</b><span>${esc(says(q))}</span>${r.rows?.length ? bars(q, r.rows, false) : r.top ? `<ol>${r.top.slice(0, 4).map((e) => `<li>${esc(trunc(textOf(e), 60))}</li>`).join('')}</ol>` : change(r)}</article>`; }).join('')}</div>` : '';
    $$('[data-tile]', el).forEach((t) => {
      const open = () => { query = list[+t.dataset.tile]; const i = $('#cq'); i.value = query; answer($('.ex-out')); $('.ex-body')?.scrollTo({ top: 0 }); };
      t.addEventListener('click', open);
      t.addEventListener('keydown', (e) => { if (e.key === 'Enter') open(); });
    });
  }
  function calculatePage(el) {
    el.innerHTML = `<div class="ex-calc"><input class="field" id="cq" spellcheck="false" autocomplete="off" aria-label="What to work out" placeholder="Try: decisions by month" value="${esc(query)}" />
      <div class="ex-try">${EXAMPLES.map((t) => `<button class="pill" data-try="${esc(t)}">${esc(t)}</button>`).join('')}</div></div><div class="ex-out"></div><div class="ex-dash"></div>`;
    const out = $('.ex-out', el), input = $('#cq', el);
    let wait;
    input.addEventListener('input', () => { query = input.value; clearTimeout(wait); wait = setTimeout(() => out.isConnected && answer(out), 140); });
    $$('[data-try]', el).forEach((b) => b.addEventListener('click', () => { query = input.value = b.dataset.try; answer(out); }));
    answer(out);
    dash($('.ex-dash', el));
  }

  // ---------------------------------------------------------------- board
  let boards = null, onBoard = 0;
  const id = (p) => `${p}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  function board(el) {
    boards ||= structuredClone(state.brain.meta?.boards || []);
    if (!boards.length) boards.push({ id: id('b'), name: 'My board', items: [], wires: [] });
    onBoard = Math.min(onBoard, boards.length - 1);
    const B = boards[onBoard];
    const view = { x: 0, y: 0, k: 1 };
    let from = null, picked = null;
    el.innerHTML = `<div class="bd-bar"><select class="field" id="bd-which" aria-label="Board">${boards.map((b, i) => `<option value="${i}" ${i === onBoard ? 'selected' : ''}>${esc(b.name)}</option>`).join('')}<option value="new">New board…</option></select>
        <input class="field" id="bd-name" aria-label="Board name" value="${esc(B.name)}" maxlength="60" />
        <label class="ex-pickbox"><input class="field" id="bd-add" placeholder="Add a memory, note or chat…" /></label>
        <button class="pill" data-bd="text">Add text</button>
        <select class="field" id="bd-topic" aria-label="Lay out a topic"><option value="">Lay out a topic…</option>${brainGraph().a.topics.map((t) => `<option value="${t.id}">${esc(t.name)}</option>`).join('')}</select>
        <button class="pill" data-bd="fit">Fit</button><button class="pill danger" data-bd="gone">Delete board</button></div>
      <div class="bd-area" tabindex="0" aria-label="Board"><svg class="bd-wires" xmlns="${NS}"></svg><div class="bd-items"></div><div class="bd-hint"></div></div>`;
    const area = $('.bd-area', el), layer = $('.bd-items', el), svg = $('.bd-wires', el);
    const items = () => new Map(B.items.map((i) => [i.id, i]));
    let saving;
    const send = async () => { const r = await api.boards.save(B); if (!r.ok) toast(r.error, { kind: 'error' }); };
    const save = () => { clearTimeout(saving); saving = setTimeout(() => { saving = null; send(); }, 350); };
    const place = () => { layer.style.transform = svg.style.transform = `translate(${view.x}px,${view.y}px) scale(${view.k})`; area.style.backgroundPosition = `${view.x}px ${view.y}px`; area.style.backgroundSize = `${26 * view.k}px ${26 * view.k}px`; };
    const box = (i) => { const n = layer.querySelector(`[data-item="${i.id}"]`); return { x: i.x, y: i.y, w: n?.offsetWidth || i.w, h: n?.offsetHeight || 80 }; };
    const wires = () => {
      const m = items();
      svg.innerHTML = B.wires.map(([a, b], n) => {
        const p = box(m.get(a)), q = box(m.get(b));
        const ax = p.x + p.w / 2, ay = p.y + p.h / 2, bx = q.x + q.w / 2, by = q.y + q.h / 2;
        const edge = (r, tx, ty) => { const cx = r.x + r.w / 2, cy = r.y + r.h / 2, dx = tx - cx, dy = ty - cy, s = Math.min(r.w / 2 / (Math.abs(dx) || 1e-6), r.h / 2 / (Math.abs(dy) || 1e-6)); return [cx + dx * s, cy + dy * s]; };
        const [x1, y1] = edge(p, bx, by), [x2, y2] = edge(q, ax, ay);
        return `<path data-wire="${n}" d="M${x1},${y1}L${x2},${y2}"/><circle cx="${x2}" cy="${y2}" r="3.5"/>`;
      }).join('');
    };
    const draw = () => {
      layer.innerHTML = B.items.map((i) => {
        const e = i.ref && [...state.brain.memories, ...state.brain.notes, ...state.brain.chats].find((e) => e.id === i.ref);
        return `<div class="bd-card ${i.ref ? '' : 'text'} ${picked === i.id ? 'on' : ''} ${from === i.id ? 'from' : ''}" data-item="${i.id}" style="left:${i.x}px;top:${i.y}px;width:${i.w}px">
          ${i.ref ? (e ? `<span class="k"><i style="background:${color(e)}"></i>${esc(clusterName(e.clusterId))}</span><div class="t">${esc(trunc(textOf(e), 300))}</div>` : '<div class="t gone">This was deleted from your brain.</div>') : `<div class="t" data-edit>${esc(i.text) || '<em>Double-click to write</em>'}</div>`}
          <div class="acts">${e ? `<button data-do="open" title="Open">Open</button>` : ''}<button data-do="wire" title="Then click another card">Connect</button><button data-do="off">Remove</button></div></div>`;
      }).join('');
      $('.bd-hint', el).textContent = from ? 'Now click the card to connect to. Click the line later to remove it.' : B.items.length ? '' : 'Add memories, write text, or lay out a whole topic. Drag to move around, scroll to zoom.';
      wires();
    };
    const middle = () => ({ x: Math.round((area.clientWidth / 2 - view.x) / view.k - 110 + Math.random() * 30), y: Math.round((area.clientHeight / 2 - view.y) / view.k - 40 + Math.random() * 30) });
    const fit = () => {
      if (!B.items.length) { Object.assign(view, { x: 0, y: 0, k: 1 }); return place(); }
      const r = B.items.map(box), x0 = Math.min(...r.map((b) => b.x)), y0 = Math.min(...r.map((b) => b.y)), x1 = Math.max(...r.map((b) => b.x + b.w)), y1 = Math.max(...r.map((b) => b.y + b.h));
      view.k = Math.min(1.1, Math.max(0.15, Math.min((area.clientWidth - 60) / (x1 - x0), (area.clientHeight - 60) / (y1 - y0))));
      view.x = (area.clientWidth - (x0 + x1) * view.k) / 2; view.y = (area.clientHeight - (y0 + y1) * view.k) / 2;
      place();
    };
    const add = (more) => { const i = { id: id('i'), ...middle(), w: 220, ...more }; B.items.push(i); picked = i.id; draw(); save(); return i; };
    finder($('#bd-add', el), (e) => { $('#bd-add', el).value = ''; const have = B.items.find((i) => i.ref === e.id); if (have) { picked = have.id; draw(); return toast('That is already on this board.'); } add({ ref: e.id }); });
    $('#bd-which', el).onchange = (e) => { if (e.target.value === 'new') { boards.push({ id: id('b'), name: `Board ${boards.length + 1}`, items: [], wires: [] }); onBoard = boards.length - 1; } else onBoard = +e.target.value; flush(); board(el); };
    $('#bd-name', el).onchange = (e) => { B.name = e.target.value.trim() || 'Board'; save(); $('#bd-which', el).selectedOptions[0].textContent = B.name; };
    $('#bd-topic', el).onchange = (e) => { const t = e.target.value; e.target.value = ''; if (t) lay(t); };
    /** A topic as columns under the entries most linked to, with the links inside it drawn. */
    function lay(topic) {
      const { g } = brainGraph();
      const have = new Set(B.items.map((i) => i.ref));
      const pool = g.nodes.filter((n) => n.group === topic && n.kind !== 'chat' && !have.has(n.id)).sort((p, q) => g.near[q.idx].length - g.near[p.idx].length).slice(0, 24);
      if (!pool.length) return toast('Everything in that topic is already here.');
      const top = B.items.length ? Math.max(...B.items.map((i) => { const b = box(i); return b.y + b.h; })) + 80 : 0;
      const cols = Math.max(1, Math.round(Math.sqrt((pool.length * area.clientWidth * 130) / (area.clientHeight * 245)))), made = new Map();
      pool.forEach((n, i) => { const it = { id: id(`i${i}`), x: (i % cols) * 245, y: top + Math.floor(i / cols) * 130, w: 220, ref: n.id }; made.set(n.idx, it.id); B.items.push(it); });
      for (const l of g.links) if (made.has(l.a) && made.has(l.b)) B.wires.push([made.get(l.a), made.get(l.b)]);
      draw(); fit(); save();
    }
    const drop = (i) => { B.items = B.items.filter((y) => y.id !== i); B.wires = B.wires.filter(([a, b]) => a !== i && b !== i); picked = null; draw(); save(); };
    const write = (card, i) => {
      const t = card.querySelector('[data-edit]');
      t.textContent = i.text; t.contentEditable = 'plaintext-only'; t.focus();
      t.oninput = () => { i.text = t.innerText.trim().slice(0, 4000); save(); }; // kept as you type: closing the window must not lose it
      t.onblur = () => { i.text = t.innerText.trim().slice(0, 4000); draw(); save(); };
      t.onkeydown = (e) => { e.stopPropagation(); if (e.key === 'Escape') t.blur(); };
    };
    el.querySelector('.bd-bar').addEventListener('click', async (e) => {
      const what = e.target.dataset.bd;
      if (what === 'text') { const i = add({ text: '' }); write(layer.querySelector(`[data-item="${i.id}"]`), i); }
      if (what === 'fit') fit();
      if (what === 'gone') { // two clicks, since a board can't be brought back
        if (!e.target.dataset.sure) { e.target.dataset.sure = 1; e.target.textContent = 'Really delete it?'; setTimeout(() => { if (e.target.isConnected) { delete e.target.dataset.sure; e.target.textContent = 'Delete board'; } }, 3500); return; }
        clearTimeout(saving); saving = null;
        await api.boards.remove(B.id); boards.splice(onBoard, 1); onBoard = 0; board(el);
      }
    });
    area.addEventListener('pointerdown', (e) => {
      if (e.button || e.target.isContentEditable) return;
      const wire = e.target.dataset?.wire;
      if (wire != null) { B.wires.splice(+wire, 1); wires(); return save(); }
      const card = e.target.closest('.bd-card'), i = card && items().get(card.dataset.item);
      const act = e.target.dataset?.do;
      if (act === 'off') return drop(i.id);
      if (act === 'wire') { from = i.id; return draw(); }
      if (act === 'open') { const n = brainGraph().g.at.get(i.ref); return n && showDetail(n.kind, n.id); }
      if (from) { if (i && i.id !== from && !B.wires.some(([a, b]) => (a === from && b === i.id) || (b === from && a === i.id))) { B.wires.push([from, i.id]); save(); } from = null; return draw(); }
      if ((i?.id || null) !== picked) { picked = i?.id || null; $$('.bd-card', layer).forEach((c) => c.classList.toggle('on', c.dataset.item === picked)); }
      const s = { x: e.clientX, y: e.clientY, ox: i ? i.x : view.x, oy: i ? i.y : view.y, moved: false };
      area.setPointerCapture(e.pointerId);
      const move = (m) => {
        const dx = m.clientX - s.x, dy = m.clientY - s.y;
        if (!s.moved && Math.hypot(dx, dy) < 3) return;
        s.moved = true;
        if (i) { i.x = Math.round(s.ox + dx / view.k); i.y = Math.round(s.oy + dy / view.k); card.style.left = `${i.x}px`; card.style.top = `${i.y}px`; wires(); } else { view.x = s.ox + dx; view.y = s.oy + dy; place(); }
      };
      const up = () => { area.removeEventListener('pointermove', move); area.removeEventListener('pointerup', up); area.removeEventListener('pointercancel', up); if (i && s.moved) save(); };
      area.addEventListener('pointermove', move); area.addEventListener('pointerup', up); area.addEventListener('pointercancel', up);
    });
    area.addEventListener('dblclick', (e) => { const c = e.target.closest('.bd-card'), i = c && items().get(c.dataset.item); if (i && !i.ref) write(c, i); });
    area.addEventListener('keydown', (e) => { if (picked && (e.key === 'Delete' || e.key === 'Backspace') && !e.target.isContentEditable) { e.preventDefault(); drop(picked); } });
    area.addEventListener('wheel', (e) => {
      e.preventDefault();
      const r = area.getBoundingClientRect(), px = e.clientX - r.left, py = e.clientY - r.top, k = Math.min(2, Math.max(0.15, view.k * Math.exp(-e.deltaY * 0.0012)));
      view.x = px - ((px - view.x) * k) / view.k; view.y = py - ((py - view.y) * k) / view.k; view.k = k;
      place();
    }, { passive: false });
    function flush() { if (saving) { clearTimeout(saving); saving = null; send(); } }
    draw(); fit();
    return flush;
  }

  // ---------------------------------------------------------------- review
  let deck = null, seen = 0;
  /** Hides the words that carry the memory: numbers and names first, then the longest. */
  function blanks(text) {
    const words = [...text.matchAll(/[\p{L}\p{N}][\p{L}\p{N}'’.-]*[\p{L}\p{N}]|\p{N}/gu)].map((m, i) => ({ w: m[0], at: m.index, s: (/\d/.test(m[0]) ? 14 : 0) + (i && /^\p{Lu}/u.test(m[0]) ? 9 : 0) + m[0].length - (i ? 0 : 6) })); // the first word is often just the verb
    const hide = words.filter((w) => w.s > 3).sort((a, b) => b.s - a.s).slice(0, Math.max(1, Math.min(3, Math.round(words.length / 6)))).sort((a, b) => a.at - b.at);
    let out = '', i = 0;
    for (const w of hide) { out += `${esc(text.slice(i, w.at))}<mark>${esc(w.w)}</mark>`; i = w.at + w.w.length; }
    return out + esc(text.slice(i));
  }
  function review(el) {
    if (!deck) { el.innerHTML = '<div class="empty">Choosing what to go over…</div>'; api.review.due().then((ids) => { deck = ids; seen = 0; if (el.isConnected) review(el); }); return; }
    const byId = new Map(state.brain.memories.map((m) => [m.id, m]));
    while (seen < deck.length && !byId.has(deck[seen])) seen++;
    const m = byId.get(deck[seen]);
    if (!m) {
      el.innerHTML = `<div class="rv-done"><h3>${deck.length ? 'That\'s everything for now.' : 'Nothing to go over yet.'}</h3><p class="hint">${deck.length ? 'Memories come back when they\'re about to fade: soon if you forgot, later each time you remember.' : 'Memories show up here a day after they\'re saved.'}</p><button class="pill" data-again>Look for more</button></div>`;
      $('[data-again]', el).onclick = () => { deck = null; review(el); };
      return;
    }
    el.innerHTML = `<div class="rv"><div class="rv-bar"><i style="width:${(seen / deck.length) * 100}%"></i></div><small>${seen + 1} of ${deck.length}</small>
      <article class="rv-card" style="--c:${color(m)}"><span class="k"><i style="background:${color(m)}"></i>${esc(clusterName(m.clusterId))} · ${rel(m.createdAt)}</span><p>${blanks(m.text)}</p></article>
      <div class="rv-acts"><button class="pill primary" data-show>Show the answer</button></div>
      <p class="hint">Space shows the answer, then 1, 2 or 3. <button class="lnk" data-g="never">Don't ask about this one</button> <button class="lnk" data-open="memory:${m.id}">Open it</button></p></div>`;
    const card = $('.rv-card', el), acts = $('.rv-acts', el);
    const grade = async (how) => {
      const r = await api.review.grade({ id: m.id, how });
      if (!r.ok) toast(r.error, { kind: 'error' });
      seen++;
      if (el.isConnected) review(el);
    };
    const show = () => { card.classList.add('shown'); acts.innerHTML = '<button class="pill" data-g="again">Forgot</button><button class="pill primary" data-g="good">Remembered</button><button class="pill" data-g="easy">Easy</button>'; };
    el.onclick = (e) => { if (e.target.closest('[data-show]')) return show(); const g = e.target.closest('[data-g]')?.dataset.g; if (g) { el.onclick = null; grade(g); } };
    const keys = (e) => {
      if (!el.isConnected || !$('.rv-card', el)) return window.removeEventListener('keydown', keys, true);
      if (/^(input|textarea|select)$/i.test(document.activeElement?.tagName) || document.activeElement?.isContentEditable || e.ctrlKey || e.metaKey) return;
      const shown = $('.rv-card', el).classList.contains('shown');
      if (e.key === ' ' && !shown) { e.preventDefault(); e.stopPropagation(); return $('[data-show]', el)?.click(); }
      const g = shown && { 1: 'again', 2: 'good', 3: 'easy' }[e.key];
      if (g) { e.preventDefault(); e.stopPropagation(); window.removeEventListener('keydown', keys, true); $(`[data-g="${g}"]`, el)?.click(); }
    };
    if (review.keys) window.removeEventListener('keydown', review.keys, true);
    review.keys = keys;
    window.addEventListener('keydown', keys, true);
    return () => window.removeEventListener('keydown', review.keys, true);
  }

  return { connections, calculate: calculatePage, board, review, graph: brainGraph, startPath: (e) => { way.a = e; way.b = null; } };
}
