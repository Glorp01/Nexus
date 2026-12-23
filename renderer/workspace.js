// Compact navigation, topic key and time brush. All three use the same visible
// entries as the renderer. The time strip keeps the full domain for re-selection.
import { css, inks } from './dims.js';
import { vividRGB, KIND_RGB } from './galaxy.js';

const names = {
  graph: 'Brief', explore: 'Explore', search: 'Search', agents: 'Agents', notes: 'Notes', chats: 'Chats',
  memories: 'Memories', clusters: 'Topics', when: 'Activity', table: 'Table', twin: 'Your twin',
  journal: 'Journal', review: 'Review', import: 'Import', devices: 'Devices',
};
const fmt = v => v.toLocaleString();
const stamp = t => new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: '2-digit' });
const count = 84;

export function overview(nodes, mask, domain) {
  const topics = new Map(), bins = new Uint32Array(count), active = new Uint32Array(count);
  const span = Math.max(1, domain.t1 - domain.t0);
  let total = 0;
  for (const n of nodes) {
    const i = Math.max(0, Math.min(count - 1, Math.floor(count * (n.t - domain.t0) / span)));
    bins[i]++;
    if (n.off || !((mask >> n.kindIdx) & 1)) continue;
    active[i]++; total++;
    if (!topics.has(n.group)) topics.set(n.group, { group: n.group, n: 0, ids: [] });
    const g = topics.get(n.group);
    g.n++; g.ids.push(n.id);
  }
  return { rows: [...topics.values()].sort((a, b) => b.n - a.n), total, active, bins };
}

/** What the Brief lists: each kind worth returning to, newest first. */
export function briefParts(nodes, mask) {
  const all = nodes.filter(n => !n.off && ((mask >> n.kindIdx) & 1)).sort((a, b) => b.t - a.t);
  const sections = [['decision', 'Recent decisions'], ['question', 'Questions'], ['plan', 'Next steps'], ['note', 'Notes'], ['chat', 'Conversations']];
  const parts = sections.map(([kind, title]) => ({ title, list: all.filter(n => n.kindKey === kind || n.kind === kind) })).filter(p => p.list.length);
  return parts.length || !all.length ? parts : [{ title: 'Recent entries', list: all }];
}
/** The colour of each topic in the planned views, by its number. */
export function topicTints(galaxy, rows) {
  const ink = inks({ opts: galaxy.opts, domain: galaxy.domain, rgb: vividRGB, kind: n => KIND_RGB[n.kindIdx] });
  return new Map(rows.map(g => [g.group, css(ink(galaxy.nodeMap.get(g.ids[0])))]));
}
/** The dates that bars a to b of the activity strip cover. */
export function stripRange({ t0, t1 }, a, b) {
  const width = Math.max(1, t1 - t0) / count;
  return [t0 + Math.min(a, b) * width, Math.min(t1, t0 + (Math.max(a, b) + 1) * width)];
}
export const stripBin = (chart, x) => {
  const r = chart.getBoundingClientRect();
  return Math.min(count - 1, Math.max(0, Math.floor(count * (x - r.left) / r.width)));
};
/** Draws the activity strip, with bars a to b picked out, and answers its caption. */
export function paintStrip(chart, stats, domain, a = null, b = null) {
  const c = chart.getContext('2d'), peak = Math.max(1, ...stats.bins);
  c.clearRect(0, 0, chart.width, chart.height);
  const w = chart.width / count;
  for (let i = 0; i < count; i++) {
    const bar = (h, fill) => { c.fillStyle = fill; c.fillRect(i * w, chart.height - h, w - 1, h); };
    const height = n => Math.max(1, Math.sqrt(n / peak) * (chart.height - 3));
    bar(height(stats.bins[i]), '#343840');
    if (stats.active[i]) bar(height(stats.active[i]), '#a1acbe');
    if (a !== null && i >= Math.min(a, b) && i <= Math.max(a, b)) bar(height(stats.bins[i]), '#a1e9ff');
  }
  const [start, end] = a === null ? stripRange(domain, 0, count - 1) : stripRange(domain, a, b);
  return a === b && a !== null ? `${stamp(start)} · ${stats.bins[a]} saved` : `${stamp(start)} – ${stamp(end)}`;
}

export function createWorkspace({ $, $$, esc, galaxy, state, tuner, openPart, explore, agents, showDetail, applyKindMask, toggleLinks, toggleWords, doImport }) {
  const key = $('#topic-key'), graph = $('#overview-map canvas'), strip = $('#activity-strip');
  const chart = $('canvas', strip), caption = $('span', strip);
  const open = $('#open-studio');
  const empty = $('#empty-map');
  let stats, picked = null;
  for (const b of $$('#ribbon [data-rib], #settings-btn')) {
    const label = names[b.dataset.rib] || 'Settings';
    b.insertAdjacentHTML('beforeend', `<span>${label}</span>`);
    b.setAttribute('aria-label', label);
  }
  $('#overview-map').onclick = () => { agents.close(); explore.open('connections'); };
  open.onclick = () => tuner.open();
  key.onclick = e => {
    const b = e.target.closest('button[data-group]');
    if (!b) return;
    const row = stats.rows.find(g => g.group === Number(b.dataset.group));
    if (row) openPart({ text: galaxy.clusterInfo[row.group].name, ids: row.ids });
  };
  empty.onclick = e => {
    if (e.target.closest('[data-reset-map]')) { state.kindMask = 255; applyKindMask(); tuner.clear(); }
    if (e.target.closest('[data-load]')) doImport();
    if (e.target.closest('[data-create]')) $('#note-btn').click();
  };
  // The compact graph displays actual cross-topic links, with the busiest nodes near its centre.
  function drawMini(colour) {
    const c = graph.getContext('2d');
    c.clearRect(0, 0, graph.width, graph.height);
    const points = new Map();
    stats.rows.slice(0, 32).forEach(({ group, n }, i) => {
      const theta = i * 2.39996 + 0.8, r = 87 * Math.sqrt(i / Math.min(32, stats.rows.length));
      points.set(group, { x: 124 + 1.23 * r * Math.cos(theta), y: 102 + r * Math.sin(theta), n });
    });
    const edges = new Map();
    for (const { a, b } of galaxy.relations()) {
      const u = galaxy.nodes[a], v = galaxy.nodes[b];
      if (u.off || v.off || !((state.kindMask >> u.kindIdx) & 1) || !((state.kindMask >> v.kindIdx) & 1)) continue;
      const i = Math.min(u.group, v.group), j = Math.max(u.group, v.group);
      if (i === j || !points.has(i) || !points.has(j)) continue;
      const id = i + '/' + j;
      if (!edges.has(id)) edges.set(id, { a: points.get(i), b: points.get(j), strength: 0 });
      edges.get(id).strength++;
    }
    for (const { a, b, strength } of edges.values()) {
      c.strokeStyle = `rgba(185,211,246,${Math.min(0.67, 0.16 + Math.sqrt(strength) / 11)})`;
      c.lineWidth = 1.3; c.beginPath(); c.moveTo(a.x, a.y); c.lineTo(b.x, b.y); c.stroke();
    }
    for (const [g, p] of points) {
      c.fillStyle = c.shadowColor = colour(g); c.shadowBlur = 9;
      c.beginPath(); c.arc(p.x, p.y, 2.6 + 4 * Math.sqrt(p.n / stats.total), 0, Math.PI * 2); c.fill();
    }
    c.shadowBlur = 0;
    graph.parentElement.hidden = points.size < 2;
  }

  const range = (a, b) => stripRange(galaxy.domain, a, b);
  const paint = (a, b) => { caption.textContent = paintStrip(chart, stats, galaxy.domain, a, b); };
  const bin = e => stripBin(chart, e.clientX);
  strip.onpointerdown = e => {
    if (e.button !== 0) return;
    strip.setPointerCapture(e.pointerId); picked = bin(e); paint(picked, picked);
  };
  strip.onpointermove = e => paint(picked ?? bin(e), bin(e));
  strip.onpointerup = e => {
    if (picked === null) return;
    const start = picked; picked = null;
    tuner.dates(...range(start, bin(e)));
  };
  strip.onpointercancel = () => { picked = null; paint(); };
  strip.onpointerleave = () => { if (picked === null) paint(); };
  strip.ondblclick = () => tuner.dates();
  strip.onclick = e => { if (!e.detail) showDetail('when', 'when'); };

  function renderBrief() {
    const el = $('#brief-body');
    if (!el) return;
    const parts = briefParts(galaxy.nodes, state.kindMask);
    el.innerHTML = parts.map(({ title, list }) => `<section><h3>${title}<span>${fmt(list.length)}</span></h3>${list.slice(0, 5).map(n => {
      const text = n.item.title || n.item.text || n.item.body || 'Untitled';
      return `<button data-entry="${esc(n.id)}"><span>${esc(text.slice(0, 180))}${text.length > 180 ? '…' : ''}</span><small>${esc(galaxy.clusterInfo[n.group]?.name)} · ${stamp(n.t)}</small></button>`;
    }).join('')}</section>`).join('') || '<p>No visible entries yet.</p>';
    el.onclick = e => {
      const n = galaxy.nodeMap.get(e.target.closest('button')?.dataset.entry);
      if (n) { galaxy.focusNode(n.id); showDetail(n.kind, n.id); }
    };
  }
  function render(title) {
    if (!state.brain) return;
    open.textContent = title + '  ›';
    stats = overview(galaxy.nodes, state.kindMask, galaxy.domain);
    if (state.detail?.type === 'brief') renderBrief();
    const ink = inks({ opts: galaxy.opts, domain: galaxy.domain, rgb: vividRGB, kind: n => KIND_RGB[n.kindIdx] });
    const colours = ['brain', 'data', 'shapes'].includes(state.mode) ? topicTints(galaxy, stats.rows) : new Map(stats.rows.map(g => [g.group, css(vividRGB(g.group))]));
    const colour = g => colours.get(g);
    const byTopic = document.body.classList.contains('planned') && galaxy.inkMode === 'topic';
    if (state.mode === 'brain') {
      for (const g of stats.rows) {
        const el = galaxy.labelEls.get(galaxy.clusterInfo[g.group].id);
        if (!el) continue;
        el.querySelector('.c').textContent = fmt(g.n) + (g.n === 1 ? ' entry' : ' entries');
        el.style.setProperty('--tint', byTopic ? colour(g.group) : '#a7acb9');
      }
    }
    const pos = key.scrollTop;
    key.innerHTML = `<header><b>Topics</b><span>${fmt(stats.total)} entries</span></header>` +
      stats.rows.map(g => `<button data-group="${g.group}" title="Show visible entries in ${esc(galaxy.clusterInfo[g.group].name)}"><i style="background:${byTopic ? colour(g.group) : '#777e89'}"></i><span>${esc(galaxy.clusterInfo[g.group].name)}</span><em>${fmt(g.n)}</em></button>`).join('');
    key.scrollTop = pos;
    drawMini(colour);
    strip.hidden = !galaxy.nodes.length;
    if (!strip.hidden) paint();
    empty.classList.toggle('hidden', !!stats.total || galaxy.blind || state.mode === 'loop');
    empty.innerHTML = galaxy.nodes.length
      ? '<b>No entries match these filters</b><button data-reset-map>Show all entries</button>'
      : '<b>Your first entry starts the map</b><p>Write a note or bring in past conversations.</p><button data-create>New note</button><button data-load>Import chats</button>';
    document.body.classList.toggle('no-counts', galaxy.opts.counts === false);
    for (const k of $$('#legend [data-k]')) {
      const n = Number(k.dataset.k);
      const dot = $('i', k);
      if (document.body.classList.contains('planned') && galaxy.inkMode === 'kind') dot.style.background = css(ink({ kindIdx: n }));
      else dot.style.background = css(KIND_RGB[n]);
    }
  }
  $('#studio').addEventListener('click', e => {
    if (e.target.closest('[data-toggle-links]')) toggleLinks();
    if (e.target.closest('[data-toggle-words]')) toggleWords();
    if (e.target.closest('[data-collapse]')) tuner.close();
  });
  return { render, renderBrief };
}
