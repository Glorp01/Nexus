// Explore: ways to read your brain that aren't the map. It covers the map (the sidebar, the assistant
// and the detail card still work beside it) and has pages to read, to work things out and to arrange (see TABS).
// Connections, Calculate, Board and Review live in explore-more.js, Charts in charts.js, Landscape in landscape.js.
import { KINDS, SOURCES, kindKey, topicHex } from './galaxy.js';
import { createMore } from './explore-more.js';
import { drawCharts } from './charts.js';
import { openLandscape } from './landscape.js';

const DAY = 864e5;
const NS = 'http://www.w3.org/2000/svg';
const TABS = [['overview', 'Overview'], ['charts', 'Charts'], ['landscape', 'Landscape'], ['connections', 'Connections'], ['calculate', 'Calculate'], ['board', 'Board'], ['review', 'Review'], ['cards', 'Cards'], ['journal', 'Journal'], ['flow', 'Flow'], ['tidy', 'Tidy up']];
const OWN = new Set(['landscape', 'board', 'review']); // these look after themselves, so a change elsewhere doesn't restart them
const KIND = Object.fromEntries(KINDS.map((k) => [k.id, k]));
const dayStart = (t) => { const d = new Date(t); d.setHours(0, 0, 0, 0); return +d; };
const plural = (n, one, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`;

export function createExplore(ctx) {
  const { $, $$, esc, api, state, rel, label, clusterName, toast, trunc, plainBody, showDetail, light, onToggle, refreshed } = ctx;
  const root = $('#explore');
  const S = { open: false, tab: 'overview', shown: 60, days: 14, tidy: null, tidyShown: { same: 8, differ: 8, old: 8 }, checking: null };
  const F = { q: '', kind: null, topic: '', ai: '', sort: 'new' };

  // ---------------------------------------------------------------- entries
  const kindOf = (e) => kindKey(e.type, e);
  const textOf = (e) => (e.type === 'memory' ? e.text : e.type === 'chat' ? e.title : e.title || 'Untitled');
  const bodyOf = (e) => (e.type === 'chat' ? e.summary : e.type === 'note' ? plainBody(e.body) : '') || '';
  const timeOf = (e) => e.createdAt || e.updatedAt || 0;
  const color = (e) => KIND[kindOf(e)].color;
  let chatById = new Map();
  /** The AI an entry came through: its own, or its first chat's. */
  function aiOf(e) {
    const from = e.type === 'memory' ? chatById.get((e.sources || []).find((s) => chatById.has(s))) : null;
    const p = from ? from.provider || from.source : e.type === 'chat' ? e.provider || e.source : e.type === 'note' ? e.source || 'you' : e.origin;
    return p === 'claude' || p === 'openai' || p === 'gemini' ? p : /claude/.test(p || '') ? 'claude' : /codex|gpt/.test(p || '') ? 'openai' : /gemini/.test(p || '') ? 'gemini' : 'you';
  }
  const AI_NAME = { claude: 'Claude', openai: 'ChatGPT', gemini: 'Gemini', you: 'You and others' };
  const AI_COLOR = { claude: '#e76624', openai: '#00a888', gemini: '#338ced', you: '#a9a9a5' };

  function entries() {
    const b = state.brain;
    const q = F.q.trim().toLowerCase();
    const pool = [...b.memories, ...b.notes, ...b.chats];
    const list = pool.filter((e) => (!F.kind || (F.kind === 'memory' ? e.type === 'memory' : kindOf(e) === F.kind)) && (!F.topic || e.clusterId === F.topic) && (!F.ai || aiOf(e) === F.ai)
      && (!q || textOf(e).toLowerCase().includes(q) || bodyOf(e).toLowerCase().includes(q)));
    const by = { new: (x, y) => timeOf(y) - timeOf(x), old: (x, y) => timeOf(x) - timeOf(y), used: (x, y) => (y.recalls || 0) - (x.recalls || 0) || timeOf(y) - timeOf(x), top: (x, y) => (y.pinned ? 1 : 0) - (x.pinned ? 1 : 0) || (y.importance || 0) - (x.importance || 0) || timeOf(y) - timeOf(x) };
    return list.sort(by[S.tab === 'journal' ? 'new' : F.sort]);
  }

  // ---------------------------------------------------------------- frame
  function render({ keep = false } = {}) {
    if (!S.open || !state.brain) return;
    const body = $('.ex-body', root);
    const top = keep && body ? body.scrollTop : 0;
    chatById = new Map(state.brain.chats.map((c) => [c.id, c]));
    leave();
    const typing = ['ex-q', 'cq'].includes(document.activeElement?.id) ? document.activeElement.selectionStart : null;
    const typed = document.activeElement?.id;
    const n = S.tidy ? S.tidy.same.length + S.tidy.differ.length + S.tidy.old.length : 0;
    root.innerHTML = `
      <header class="ex-head">
        <h2>Explore</h2>
        <div class="seg ex-tabs" role="tablist">${TABS.map(([id, name]) => `<button role="tab" aria-selected="${S.tab === id}" data-tab="${id}" class="${S.tab === id ? 'on' : ''}">${name}${id === 'tidy' && n ? `<em>${n}</em>` : ''}</button>`).join('')}</div>
        <button class="ghost" data-close title="Back to the map (Esc)">${ctx.xIcon}</button>
      </header>
      ${S.tab === 'cards' || S.tab === 'journal' ? filterHTML() : ''}
      <div class="ex-body ex-${S.tab}" tabindex="-1"></div>`;
    $('.ex-tabs .on', root)?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    S.leave = ({ overview, charts, landscape, connections: more_.connections, calculate: more_.calculate, board: more_.board, review: more_.review, cards, journal, flow, tidy })[S.tab]($('.ex-body', root));
    $('.ex-body', root).scrollTop = top;
    if (typing != null) { const q = $(`#${typed}`, root); q?.focus(); q?.setSelectionRange(typing, typing); }
  }

  function filterHTML() {
    const b = state.brain;
    const opt = (v, name, cur) => `<option value="${esc(v)}" ${v === cur ? 'selected' : ''}>${esc(name)}</option>`;
    return `<div class="ex-filters">
      <input class="field" id="ex-q" placeholder="Find in these…" value="${esc(F.q)}" aria-label="Find" />
      <div class="ex-kinds"><button data-kind="" class="${F.kind ? '' : 'on'}">Everything</button><button data-kind="memory" class="${F.kind === 'memory' ? 'on' : ''}">all memories</button>${KINDS.map((k) => `<button data-kind="${k.id}" class="${F.kind === k.id ? 'on' : ''}"><i style="background:${k.color}"></i>${k.label}</button>`).join('')}</div>
      <select class="field" data-f="topic" aria-label="Topic">${opt('', 'All topics', F.topic)}${b.clusters.slice().sort((x, y) => x.name.localeCompare(y.name)).map((c) => opt(c.id, c.name, F.topic)).join('')}</select>
      <select class="field" data-f="ai" aria-label="AI">${opt('', 'Any AI', F.ai)}${Object.entries(AI_NAME).map(([id, n]) => opt(id, n, F.ai)).join('')}</select>
      ${S.tab === 'cards' ? `<select class="field" data-f="sort" aria-label="Order">${opt('new', 'Newest first', F.sort)}${opt('old', 'Oldest first', F.sort)}${opt('used', 'Most used by AIs', F.sort)}${opt('top', 'Most important', F.sort)}</select>` : ''}
    </div>`;
  }
  const countRow = (list, word = 'entry', many = 'entries') => `<div class="ex-count"><span>${plural(list.length, word, many)}</span>${list.length ? '<button class="pill" data-map>Highlight on the map</button>' : ''}</div>`;
  const none = '<div class="empty">Nothing matches. Try fewer filters.</div>';

  const go = (tab, filter) => { S.tab = tab; S.shown = 60; S.days = 14; if (filter) Object.assign(F, { q: '', kind: null, topic: '', ai: '', sort: 'new' }, filter); ctx.remember('nexus.explore', tab); render(); if (tab === 'tidy') scan(); };

  const leave = () => { if (typeof S.leave === 'function') S.leave(); S.leave = null; };
  const more_ = createMore({ ...ctx, color, kindOf, aiOf: (e) => { if (!chatById.size) chatById = new Map(state.brain.chats.map((c) => [c.id, c])); return aiOf(e); }, AI_NAME, AI_COLOR, KIND, plural, light: (ids, text) => { close(); light(ids, text); } });
  const charts = (el) => drawCharts(el, { $, $$, esc, state, clusterName, trunc, color, kindOf, KIND, plural, go, textOf, showDetail });
  const landscape = (el) => openLandscape(el, { graph: more_.graph(), colorOf: color, textOf, showDetail, plural, esc });

  // ---------------------------------------------------------------- overview
  function overview(el) {
    const b = state.brain, now = Date.now();
    const mems = b.memories;
    const all = [...mems, ...b.chats, ...b.notes];
    if (!all.length) { el.innerHTML = '<div class="empty">Your brain is empty. Import your chat history or start talking, and this page fills in.</div>'; return; }
    const week = (l) => l.filter((e) => now - timeOf(e) < 7 * DAY).length;
    const fig = (n, name, w) => `<div class="ex-fig"><b>${n.toLocaleString()}</b><span>${name}</span><small>${w ? `${w} this week` : 'none this week'}</small></div>`;
    const kinds = KINDS.map((k) => ({ ...k, n: k.id === 'conversation' ? b.chats.length : k.id === 'note' ? b.notes.length : mems.filter((m) => kindOf(m) === k.id).length })).filter((k) => k.n).sort((x, y) => y.n - x.n);
    const max = kinds[0].n;
    const used = mems.filter((m) => m.recalls).sort((x, y) => y.recalls - x.recalls).slice(0, 5);
    const asks = mems.filter((m) => m.kind === 'question').sort((x, y) => timeOf(y) - timeOf(x)).slice(0, 5);
    const topics = b.clusters.map((c, i) => ({ c, i, n: all.filter((e) => e.clusterId === c.id).length, last: Math.max(0, ...all.filter((e) => e.clusterId === c.id).map((e) => e.updatedAt || timeOf(e))) })).filter((t) => t.n).sort((x, y) => y.n - x.n).slice(0, 12);
    const row = (e, side) => `<button class="ex-row" data-open="${e.type}:${e.id}"><i style="background:${color(e)}"></i><span>${esc(textOf(e))}</span><em>${side}</em></button>`;
    el.innerHTML = `
      <div class="ex-figs">${fig(mems.length, 'memories', week(mems))}${fig(b.chats.length, 'chats', week(b.chats))}${fig(b.notes.length, 'notes', week(b.notes))}${fig(mems.reduce((n, m) => n + (m.recalls || 0), 0), 'times an AI used a memory', 0).replace('none this week', 'since you started')}</div>
      <div class="ex-grid">
        <section class="ex-card wide"><h3>How your brain grew</h3><div class="ex-chart" id="ex-grow"></div></section>
        <section class="ex-card"><h3>What it holds</h3><div class="ex-bars">${kinds.map((k) => `<button data-kindgo="${k.id}" title="See these as cards"><span>${k.label}</span><i><b style="width:${Math.max(1.5, (k.n / max) * 100)}%;background:${k.color}"></b></i><em>${k.n.toLocaleString()}</em></button>`).join('')}</div></section>
        <section class="ex-card"><h3>Used most by your AIs</h3>${used.length ? used.map((m) => row(m, `${m.recalls}×`)).join('') : '<p class="hint">Memories show up here once an AI has used them in a chat.</p>'}</section>
        <section class="ex-card"><h3>Questions still open</h3>${asks.length ? asks.map((m) => row(m, rel(timeOf(m)))).join('') : '<p class="hint">No open questions right now.</p>'}</section>
        <section class="ex-card wide"><h3>Topics</h3><div class="ex-topics">${topics.map((t) => `<button data-topicgo="${t.c.id}"><i style="background:${topicHex(t.i)}"></i><b>${esc(t.c.name)}</b><span>${plural(t.n, 'entry', 'entries')}</span><small>${rel(t.last)}</small></button>`).join('')}</div></section>
      </div>`;
    grow($('#ex-grow', el), all);
  }

  /** Total entries over time: one line, with a crosshair to read any day. */
  function grow(el, all) {
    const ts = all.map(timeOf).sort((a, b) => a - b);
    const t1 = Date.now(), t0 = Math.min(ts[0], t1 - 7 * DAY);
    const W = Math.max(280, el.clientWidth), H = 168, R = 44, B = 20, T = 10;
    const x = (t) => ((t - t0) / (t1 - t0)) * (W - R), y = (n) => H - B - (n / ts.length) * (H - B - T);
    const at = (t) => { let lo = 0, hi = ts.length; while (lo < hi) { const m = (lo + hi) >> 1; if (ts[m] <= t) lo = m + 1; else hi = m; } return lo; };
    const steps = Math.min(240, Math.round((W - R) / 3));
    const pts = Array.from({ length: steps + 1 }, (_, i) => { const t = t0 + ((t1 - t0) * i) / steps; return `${x(t).toFixed(1)},${y(at(t)).toFixed(1)}`; });
    const ticks = Array.from({ length: 5 }, (_, i) => t0 + ((t1 - t0) * i) / 4);
    const fmt = (t) => new Date(t).toLocaleDateString(undefined, t1 - t0 > 400 * DAY ? { month: 'short', year: 'numeric' } : { month: 'short', day: 'numeric' });
    el.innerHTML = `<svg xmlns="${NS}" width="${W}" height="${H}" role="img" aria-label="Entries over time, now ${ts.length}">
      ${[0.5, 1].map((f) => `<line class="grid" x1="0" x2="${W - R}" y1="${y(ts.length * f)}" y2="${y(ts.length * f)}"/><text x="${W - R + 8}" y="${y(ts.length * f) + 4}">${Math.round(ts.length * f).toLocaleString()}</text>`).join('')}
      <polygon class="fill" points="0,${H - B} ${pts.join(' ')} ${W - R},${H - B}"/><polyline class="line" points="${pts.join(' ')}"/>
      <line class="grid" x1="0" x2="${W - R}" y1="${H - B}" y2="${H - B}"/>
      ${ticks.map((t, i) => `<text x="${x(t)}" y="${H - 4}" text-anchor="${i === 0 ? 'start' : i === 4 ? 'end' : 'middle'}">${fmt(t)}</text>`).join('')}
      <g class="cross" style="display:none"><line y1="${T}" y2="${H - B}"/><circle r="4"/></g></svg><div class="ex-tip hidden"></div>`;
    const svg = $('svg', el), cross = $('.cross', el), tip = $('.ex-tip', el);
    svg.addEventListener('pointermove', (e) => {
      const px = Math.min(W - R, Math.max(0, e.clientX - svg.getBoundingClientRect().left));
      const t = t0 + (px / (W - R)) * (t1 - t0), n = at(t);
      cross.style.display = '';
      cross.setAttribute('transform', `translate(${px},0)`);
      $('circle', cross).setAttribute('cy', y(n));
      tip.classList.remove('hidden');
      tip.innerHTML = `<b>${n.toLocaleString()}</b> ${n === 1 ? 'entry' : 'entries'}<br>${new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })}`;
      tip.style.left = `${Math.min(W - 130, px + 12)}px`;
      tip.style.top = `${Math.max(0, y(n) - 46)}px`;
    });
    svg.addEventListener('pointerleave', () => { cross.style.display = 'none'; tip.classList.add('hidden'); });
  }

  // ---------------------------------------------------------------- cards
  const cardHTML = (e) => {
    const t = textOf(e), sub = bodyOf(e).replace(/\s+/g, ' ').trim();
    return `<button class="ex-item ${t.length < 46 && !sub ? 'big' : ''}" data-open="${e.type}:${e.id}">
      <span class="k"><i style="background:${color(e)}"></i>${e.type === 'chat' ? 'chat' : e.type === 'note' ? 'note' : esc((e.kind || 'fact').replace('_', ' '))}${e.pinned ? '<em>pinned</em>' : ''}</span>
      <span class="t">${esc(trunc(t, 260))}</span>${sub ? `<span class="s">${esc(trunc(sub, 180))}</span>` : ''}
      <span class="m">${esc(clusterName(e.clusterId))}<span>${rel(timeOf(e))}${e.recalls ? ` · used ${e.recalls}×` : ''}</span></span></button>`;
  };
  /** Draw more when the end of the list comes into view, so a big brain opens at once. */
  function more(el, has, next, into = el) {
    if (!has) return;
    const end = document.createElement('div');
    end.className = 'ex-end';
    into.appendChild(end);
    new IntersectionObserver(([x], io) => { if (!x.isIntersecting) return; io.disconnect(); end.remove(); if (el.isConnected) next(); }, { root: el, rootMargin: '700px' }).observe(end);
  }
  function cards(el) {
    const list = entries();
    if (!list.length) { el.innerHTML = none; return; }
    el.innerHTML = `${countRow(list)}<div class="ex-wall"></div>`;
    const wall = $('.ex-wall', el);
    const cols = Array.from({ length: Math.max(1, Math.floor(wall.clientWidth / 236)) }, () => { const c = document.createElement('div'); wall.appendChild(c); return { c, h: 0 }; });
    const put = (from, to) => {
      const html = cols.map(() => '');
      for (const e of list.slice(from, to)) {
        const i = cols.reduce((b, x, j) => (x.h < cols[b].h ? j : b), 0);
        html[i] += cardHTML(e);
        const t = Math.min(260, textOf(e).length);
        cols[i].h += 74 + Math.ceil(t / 32) * 19 + Math.min(4, Math.ceil(bodyOf(e).length / 38)) * 17;
      }
      cols.forEach((x, i) => x.c.insertAdjacentHTML('beforeend', html[i]));
      more(el, to < list.length, () => { S.shown = to + 60; put(to, S.shown); });
    };
    put(0, S.shown);
  }

  // ---------------------------------------------------------------- journal
  function journal(el) {
    const list = entries();
    if (!list.length) { el.innerHTML = none; return; }
    const days = new Map();
    for (const e of list) { const d = dayStart(timeOf(e)); if (!days.has(d)) days.set(d, []); days.get(d).push(e); }
    const order = [...days.keys()];
    const monthOf = (d) => { const x = new Date(d); return `${x.getFullYear()}-${x.getMonth()}`; };
    const months = new Map();
    for (const d of order) { const m = months.get(monthOf(d)) || { d, n: 0 }; m.n += days.get(d).length; months.set(monthOf(d), m); }
    const peak = Math.max(...[...months.values()].map((m) => m.n));
    el.innerHTML = `<nav class="ex-months" aria-label="Months">${[...months].map(([k, m]) => `<button data-month="${k}">${new Date(m.d).toLocaleDateString(undefined, { month: 'short', year: 'numeric' })}<i><b style="width:${Math.max(4, (m.n / peak) * 100)}%"></b></i></button>`).join('')}</nav><div class="ex-days">${countRow(list)}</div>`;
    const box = $('.ex-days', el);
    const line = (e) => `<button class="ex-line" data-open="${e.type}:${e.id}"><i style="background:${color(e)}"></i><span>${esc(textOf(e))}</span></button>`;
    const dayHTML = (d) => {
      const es = days.get(d);
      const chats = es.filter((e) => e.type === 'chat');
      const under = new Map(chats.map((c) => [c.id, []]));
      const loose = [];
      for (const e of es) if (e.type !== 'chat') (under.get((e.sources || []).find((s) => under.has(s))) || loose).push(e);
      const x = new Date(d);
      const ago = Math.round((dayStart(Date.now()) - d) / DAY);
      return `<section class="ex-day" data-m="${monthOf(d)}"><div class="d"><b>${x.getDate()}</b><span>${x.toLocaleDateString(undefined, { month: 'short' })}</span><small>${ago === 0 ? 'Today' : ago === 1 ? 'Yesterday' : x.toLocaleDateString(undefined, { weekday: 'long' })}</small></div>
        <div class="e">${chats.map((c) => `<div class="ex-talk"><button class="h" data-open="chat:${c.id}"><b>${esc(c.title)}</b><span><i style="background:${AI_COLOR[aiOf(c)]}"></i>${esc(label(c.provider || c.source))} · ${esc(clusterName(c.clusterId))}</span></button>${c.summary ? `<p>${esc(trunc(c.summary, 220))}</p>` : ''}${under.get(c.id).map(line).join('')}</div>`).join('')}${loose.length ? `<div class="ex-loose">${loose.map(line).join('')}</div>` : ''}</div></section>`;
    };
    const put = (from, to) => {
      box.insertAdjacentHTML('beforeend', order.slice(from, to).map(dayHTML).join(''));
      more(el, to < order.length, () => { S.days = to + 14; put(to, S.days); }, box);
    };
    put(0, S.days);
    $$('[data-month]', el).forEach((b) => b.addEventListener('click', () => {
      const i = order.findIndex((d) => monthOf(d) === b.dataset.month);
      if (i >= S.days) { S.days = i + 14; box.querySelectorAll('.ex-day').forEach((x) => x.remove()); $('.ex-end', el)?.remove(); put(0, S.days); }
      $(`.ex-day[data-m="${b.dataset.month}"]`, box)?.scrollIntoView({ block: 'start' });
    }));
  }

  // ---------------------------------------------------------------- flow
  /** Every memory as a stream: the AI it came through, the topic it's in, the kind it is. */
  function flow(el) {
    const mems = state.brain.memories;
    if (!mems.length) { el.innerHTML = '<div class="empty">Once chats are distilled into memories, you can see where each one came from here.</div>'; return; }
    const size = new Map();
    for (const m of mems) size.set(m.clusterId, (size.get(m.clusterId) || 0) + 1);
    const top = new Set([...size].sort((a, b) => b[1] - a[1]).slice(0, size.size > 13 ? 12 : 13).map(([id]) => id));
    const REST = '__rest';
    const rows = mems.map((m) => ({ a: aiOf(m), t: top.has(m.clusterId) ? m.clusterId : REST, k: kindOf(m) }));
    const cols = [
      ['claude', 'openai', 'gemini', 'you'].map((id) => ({ id, name: AI_NAME[id], c: AI_COLOR[id] })),
      [...size].sort((a, b) => b[1] - a[1]).filter(([id]) => top.has(id)).map(([id]) => ({ id, name: clusterName(id), c: '#8f8f8b' })).concat(size.size > 13 ? [{ id: REST, name: 'Smaller topics', c: '#5e5e5b' }] : []),
      KINDS.filter((k) => !['conversation', 'note'].includes(k.id)).map((k) => ({ id: k.id, name: k.label, c: k.color })),
    ];
    const keys = ['a', 't', 'k'];
    cols.forEach((col, i) => { for (const n of col) n.n = rows.filter((r) => r[keys[i]] === n.id).length; cols[i] = col.filter((n) => n.n); });
    el.innerHTML = '<p class="ex-lede">Each stream is a group of memories: the AI it came through, the topic it was filed in, and what kind of memory it is. Point at one to follow it, or choose it to read those memories.</p><div class="ex-flow"></div><div class="ex-tip hidden"></div>';
    const box = $('.ex-flow', el);
    const W = Math.max(520, box.clientWidth), H = Math.max(420, box.clientHeight), GAP = 12, BW = 8;
    const LEFT = 118, RIGHT = 96;
    const unit = Math.min(...cols.map((c) => (H - GAP * (c.length - 1) - 8) / mems.length));
    const X = [LEFT, LEFT + (W - LEFT - RIGHT) * 0.46, W - RIGHT - BW];
    cols.forEach((col, i) => {
      let y = (H - (mems.length * unit + GAP * (col.length - 1))) / 2;
      for (const n of col) { Object.assign(n, { x: X[i], y, h: Math.max(2, n.n * unit), in: y, out: y }); y += n.n * unit + GAP; }
    });
    const band = (from, to, n, c, data) => {
      const h = n * unit, y0 = from.out, y1 = to.in, x0 = from.x + BW + 2, x1 = to.x - 2, mid = (x0 + x1) / 2;
      from.out += h; to.in += h;
      return `<path data-n="${n}" ${data} fill="${c}" d="M${x0},${y0}C${mid},${y0} ${mid},${y1} ${x1},${y1}V${y1 + Math.max(1, h)}C${mid},${y1 + Math.max(1, h)} ${mid},${y0 + Math.max(1, h)} ${x0},${y0 + Math.max(1, h)}Z"/>`;
    };
    const count = (f) => rows.filter(f).length;
    let bands = '';
    for (const a of cols[0]) for (const t of cols[1]) { const n = count((r) => r.a === a.id && r.t === t.id); if (n) bands += band(a, t, n, a.c, `data-a="${a.id}" data-t="${t.id}"`); }
    for (const t of cols[1]) for (const k of cols[2]) { const n = count((r) => r.t === t.id && r.k === k.id); if (n) bands += band(t, k, n, k.c, `data-t="${t.id}" data-k="${k.id}"`); }
    const nodes = cols.map((col, i) => col.map((n) => {
      const lx = i === 0 ? n.x - 10 : n.x + BW + 9;
      return `<g class="n" data-${keys[i]}="${esc(n.id)}" data-n="${n.n}" tabindex="0" role="button" aria-label="${esc(n.name)}, ${plural(n.n, 'memory', 'memories')}"><rect class="hit" x="${i === 0 ? 0 : n.x - 4}" y="${n.y - 4}" width="${i === 0 ? LEFT + BW : i === 1 ? 130 : RIGHT + BW}" height="${n.h + 8}"/><rect x="${n.x}" y="${n.y}" width="${BW}" height="${n.h}" rx="2" fill="${n.c}"/><text x="${lx}" y="${n.y + n.h / 2}" dy="0.32em" text-anchor="${i === 0 ? 'end' : 'start'}">${esc(trunc(n.name, 20))}<tspan dx="6">${n.n.toLocaleString()}</tspan></text></g>`;
    }).join('')).join('');
    box.innerHTML = `<svg xmlns="${NS}" width="${W}" height="${H}" role="group" aria-label="Memories by AI, topic and kind">${bands}${nodes}</svg>`;
    const svg = $('svg', box), tip = $('.ex-tip', el);
    const name = (d) => [d.a && AI_NAME[d.a], d.t && (d.t === REST ? 'Smaller topics' : clusterName(d.t)), d.k && KIND[d.k].label].filter(Boolean).join(' · ');
    svg.addEventListener('pointermove', (e) => {
      const hit = e.target.closest('path, .n');
      svg.classList.toggle('aim', !!hit);
      tip.classList.toggle('hidden', !hit);
      if (!hit) return;
      const d = hit.dataset;
      // a stream lights the part of the picture it runs through
      $$('path, .n', svg).forEach((p) => p.classList.toggle('lit', p === hit || (p.tagName === 'path' ? hit.classList.contains('n') : true) && keys.some((k) => d[k] && d[k] === p.dataset[k])));
      tip.innerHTML = `<b>${plural(+d.n, 'memory', 'memories')}</b><br>${esc(name(d))}`;
      const r = el.getBoundingClientRect();
      tip.style.left = `${Math.min(r.width - 190, e.clientX - r.left + 14)}px`;
      tip.style.top = `${e.clientY - r.top + el.scrollTop + 14}px`;
    });
    svg.addEventListener('pointerleave', () => { svg.classList.remove('aim'); tip.classList.add('hidden'); });
    const pickIt = (hit) => { const d = hit?.dataset; if (d && d.t !== REST) go('cards', { ai: d.a || '', topic: d.t || '', kind: d.k || 'memory' }); };
    svg.addEventListener('click', (e) => pickIt(e.target.closest('path, .n')));
    svg.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pickIt(e.target.closest('.n')); } });
  }

  // ---------------------------------------------------------------- tidy up
  async function scan() {
    S.tidy = await api.tidy.scan();
    refreshed(S.tidy);
    if (S.open) render({ keep: true });
  }
  function tidy(el) {
    const t = S.tidy;
    if (!t) { el.innerHTML = '<div class="empty">Reading your memories…</div>'; return; }
    const byId = new Map(state.brain.memories.map((m) => [m.id, m]));
    const mem = (id, act) => { const m = byId.get(id); return m ? `<div class="ex-mem"><button data-open="memory:${id}"><i style="background:${color(m)}"></i><span>${esc(m.text)}</span></button><small>${esc(clusterName(m.clusterId))} · ${rel(m.updatedAt)}${m.recalls ? ` · used ${m.recalls}×` : ''}${m.pinned ? ' · pinned' : ''}</small>${act}</div>` : ''; };
    const btn = (text, data, cls = '') => `<button class="pill ${cls}" ${data}>${text}</button>`;
    const sec = (id, title, hint, list, one) => `<section class="ex-sec"><h3>${title}<em>${list.length}</em></h3><p>${hint}</p>${list.slice(0, S.tidyShown[id]).map(one).join('') || '<div class="ex-clear">Nothing here right now.</div>'}${list.length > S.tidyShown[id] ? btn(`Show ${Math.min(20, list.length - S.tidyShown[id])} more`, `data-more="${id}"`) : ''}</section>`;
    el.innerHTML = `
      <div class="ex-tidyhead"><p class="ex-lede">Clear memories make for better answers. Nexus looks for ones worth a second look, and nothing changes until you choose. After each choice you can undo it.</p>
        ${t.ai ? `<div class="ex-ai"><button class="pill" data-ai ${S.checking || !t.ai.requests ? 'disabled' : ''}>${S.checking || 'Look deeper with AI'}</button><small>${t.ai.requests ? `Sends your memories to ${esc(t.ai.label.split(' · ')[0])} to find ones that disagree in meaning. ${plural(t.ai.requests, 'short request')}.` : 'Needs a few more memories first.'}</small></div>` : ''}</div>
      ${sec('differ', 'These may disagree', 'Keep the one that\'s right. The other becomes part of its history.', t.differ, (g) => `<article class="ex-pair"><div class="why">${esc(g.why)}${g.ai ? ` <span class="tag">found by ${esc(g.ai)}</span>` : ''}</div><div class="two">${g.ids.map((id) => mem(id, btn('Keep this one', `data-merge="${id}" data-ids="${g.ids.join(',')}"`))).join('')}</div>${btn('Both are right', `data-dismiss="${esc(g.key)}"`)}</article>`)}
      ${sec('same', 'These look alike', 'Merging keeps the one you pick, with the other wordings, sources and dates in its history.', t.same, (g) => `<article class="ex-pair"><div class="two">${g.ids.map((id, i) => mem(id, btn(i ? 'Keep this wording' : 'Merge into this', `data-merge="${id}" data-ids="${g.ids.join(',')}"`, i ? '' : 'primary'))).join('')}</div>${btn('Keep them separate', `data-dismiss="${esc(g.key)}"`)}</article>`)}
      ${sec('old', 'These may be out of date', 'Plans whose date has passed, and small things no AI has needed for months.', t.old, (g) => `<article class="ex-pair one">${mem(g.ids[0], '')}<div class="why">${esc(g.why)}</div><div class="acts">${btn('Still true', `data-dismiss="${esc(g.key)}"`)}${btn('Edit', `data-open="memory:${g.ids[0]}"`)}${btn('Forget', `data-forget="${g.ids[0]}"`, 'danger')}</div></article>`)}`;
  }
  async function act(fn, done) {
    const r = await fn();
    if (!r.ok) { toast(r.error, { kind: 'error' }); return scan(); }
    toast(done, { action: { label: 'Undo', run: async () => { const u = await api.undoAction(r.undoId); if (!u.ok) toast(u.error, { kind: 'error' }); } } });
    // the change comes back as brain:changed, which scans again
  }

  // ---------------------------------------------------------------- input
  root.addEventListener('click', async (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    const d = b.dataset;
    if ('close' in d) return close();
    if (d.tab) return go(d.tab);
    if (d.open) { const [type, id] = d.open.split(/:(.*)/); return showDetail(type, id); }
    if ('kind' in d) { F.kind = d.kind || null; S.shown = 60; S.days = 14; return render(); }
    if (d.kindgo) return go('cards', { kind: d.kindgo });
    if (d.topicgo) return showDetail('cluster', d.topicgo);
    if ('map' in d) { const list = entries(); close(); return light(list.map((x) => x.id), [F.q && `“${F.q}”`, F.kind && (KIND[F.kind]?.label || 'memories'), F.topic && clusterName(F.topic), F.ai && AI_NAME[F.ai]].filter(Boolean).join(' · ') || 'Everything'); }
    if (d.ask) return ctx.ask(d.ask);
    if (d.more) { S.tidyShown[d.more] += 20; return render({ keep: true }); }
    if (d.merge) { b.disabled = true; return act(() => api.tidy.merge({ keep: d.merge, ids: d.ids.split(',') }), 'Merged. The other wording is in its history.'); }
    if (d.dismiss) return act(() => api.tidy.dismiss(d.dismiss), 'Won\'t ask about that again.');
    if (d.forget) return act(() => api.tidy.forget(d.forget), 'Forgotten.');
    if ('ai' in d) {
      S.checking = 'Reading…';
      render({ keep: true });
      const r = await api.tidy.ai();
      S.checking = null;
      toast(r.ok ? (r.found ? `Found ${plural(r.found, 'pair')} that may disagree.` : 'No contradictions found.') : r.error, { kind: r.ok ? 'gold' : 'error' });
      scan();
    }
  });
  api.on('tidy:progress', ({ i, n }) => { if (!S.checking) return; S.checking = `Reading ${i + 1} of ${n}…`; const b = $('[data-ai]', root); if (b) b.textContent = S.checking; });
  root.addEventListener('change', (e) => { const f = e.target.dataset.f; if (f) { F[f] = e.target.value; S.shown = 60; S.days = 14; render(); } });
  root.addEventListener('input', (e) => { if (e.target.id === 'ex-q') { F.q = e.target.value; clearTimeout(S.typing); S.typing = setTimeout(() => { S.shown = 60; S.days = 14; render(); }, 160); } });
  let width = 0;
  new ResizeObserver(([e]) => { const w = Math.round(e.contentRect.width); if (S.open && !OWN.has(S.tab) && width && w !== width) { clearTimeout(S.sizing); S.sizing = setTimeout(() => render({ keep: true }), 120); } width = w; }).observe(root);

  function open(tab, filter) {
    const was = S.open;
    S.open = true;
    root.classList.remove('hidden');
    document.body.classList.add('explore-open');
    if (!was) onToggle(true);
    go(TABS.some(([id]) => id === tab) ? tab : was ? S.tab : ctx.recall('nexus.explore') || 'overview', filter);
  }
  function close() {
    if (!S.open) return;
    S.open = false;
    leave();
    root.classList.add('hidden');
    root.innerHTML = '';
    document.body.classList.remove('explore-open');
    onToggle(false);
  }
  return { open, close, scan, toggle: () => (S.open ? close() : open()), isOpen: () => S.open, refresh: () => (S.open && S.tab === 'tidy' ? scan() : OWN.has(S.tab) ? null : render({ keep: true })), pathFrom: (e) => { more_.startPath(e); open('connections'); }, TABS };
}
