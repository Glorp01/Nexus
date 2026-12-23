// The Map tab: your brain on the whole screen, its views and their controls, and a card for whatever you tap.
import { Galaxy, MODES, WEB_MODE, KINDS, kindKey } from '../../renderer/galaxy.js';
import { FORM_MODES, activeItem, makeForms, savedView } from '../../renderer/forms.js';
import { createTuner } from '../../renderer/tuner.js';
import { overview, briefParts, topicTints, paintStrip, stripRange, stripBin } from '../../renderer/workspace.js';
import { replica } from './replica.js';
import { app } from './ctx.js';
import { $, $$, esc, el, trunc, rel, plural, label, plainText, ICON, openSheet, closeAllSheets, toast } from './ui.js';
import { haptic, prefs, setPref } from './native.js';

export const VIEWS = [...FORM_MODES, WEB_MODE, ...MODES.filter((m) => !['brain', 'threads'].includes(m.id))]; // Threads is Timeline, in Shapes
const QUALITY = {
  battery: { maxDpr: 1.5, maxScale: 1, minScale: 0.5, fpsCap: 30, grains: 26000 },
  balanced: { maxDpr: 2.25, maxScale: 1, minScale: 0.5, fpsCap: 60 },
  best: { maxDpr: 3, maxScale: 1, minScale: 0.6, fpsCap: 0 },
};
const DOTS = { s: 0.4, m: 0.62, l: 0.95 };
const ABOUT = {
  web: 'Each topic is a hub. Its chats hang off it, and every memory hangs off the chat it came from.',
  galaxy: 'Every memory, chat and note as a point in space, grouped by topic around one centre.',
  strata: 'Your brain in layers by date, with the AIs that contributed sitting above them.',
  loop: 'Ideas worth testing, suggested from your own notes and chats. Try one and save what happened.',
  rings: 'A year wheel: oldest in the middle, newest at the edge, one slice per topic.',
};
const LINK_ROW = ['Links', 'Solid: a memory and its chat. Dotted: entries that share distinctive words. Tap a dot to light up its own.'];
const GUIDE = {
  web: [['Dots', 'White dots are topics. Coloured dots are entries, coloured by kind.'], ['Lines', 'Grey joins an entry to its topic.'], LINK_ROW, ['Size', 'Bigger topics hold more; bigger entries matter more.']],
  galaxy: [['Place', 'Grouped by topic around one centre.'], ['Size', 'Longer chats and more important memories are bigger.'], LINK_ROW],
  brain: [['Place', 'Neural puts recent entries inside the brain and older ones along the cord and its branches. Tap a topic’s name to explore it.'], ['Colour', 'Choose topic, kind, AI or age in Adjust.'], ['Dots', 'Each bright point is an entry. The fine particles around it move with it when you change layouts.'], LINK_ROW],
  shapes: [['Place', 'Grouped by what you choose in Adjust: topic, kind, AI, tag, date and more.'], ['Dots', 'Every entry gets the same amount of particles, so fuller means more.'], ['Names', 'Tap one to see what is in it.'], LINK_ROW],
  data: [['Place', 'Read from the axes and names. Adjust changes what they measure.'], ['Dots', 'Each bright point is one entry, and fuller means more.'], ['Names', 'Tap one to see what is in it.']],
  strata: [['Place', 'Time runs bottom to top, one layer per period. The AIs sit above.'], ['Colour', 'When it was saved, oldest red to newest violet.'], ['Lines', 'Which AI each entry came from.']],
  loop: [['Place', 'Ideas to try in the grid; ones that worked in the circle. Tap one to open it.'], ['Colour', 'An idea’s status; your brain below by time.']],
  rings: [['Place', 'Oldest in the middle, newest at the edge, one slice per topic. The rim’s colours match the names below.'], ['Colour', 'When it was saved.']],
};
const TOUCH = {
  flat: 'Slide with one finger, pinch to zoom. Double-tap open space to move in, and again to come back.',
  round: 'Drag to turn it, pinch to zoom, two fingers to slide. Double-tap open space to move in, and again to come back.',
};
const BY_KIND = new Set(['web', 'galaxy', 'brain', 'shapes', 'data']);
const KIND_ONE = { conversation: 'Chat', idea: 'Idea', fact: 'Memory', note: 'Note', question: 'Question', decision: 'Decision', plan: 'Plan', dead_end: 'Dead end' };
const SEED_WORD = { untested: 'To try', testing: 'Trying', held: 'Worked', dead_end: 'Dead end' };

let galaxy = null;
let dirty = true;
let drawn = false;       // the brain this phone already holds is in place when the app opens
let shown = () => false; // whether the Map tab is the one on screen (set by the shell)
let tuner = null;        // "Adjust": the same controls as on the PC, in a sheet
let fit = () => {};      // frames the view in the space the controls leave open
const state = { brain: null, mode: 'brain', kindMask: 255 }; // what the shared controls read
const formOf = () => FORM_MODES.find((f) => f.id === state.mode);
const lookOf = (f) => f.looks.find((l) => l.id === galaxy.looks[f.id]) || f.looks[0];
const visible = (n) => !n.off && !!((state.kindMask >> n.kindIdx) & 1);

export function makeGalaxy() {
  if (galaxy) return galaxy;
  const q = QUALITY[prefs.quality] || QUALITY.balanced;
  if (prefs.redesign !== 2) { // the first start with the PC's new views opens on Brain, in the look that was in use
    const was = savedView('brain', prefs.brainLook);
    setPref('looks', { [was.mode]: was.look }); setPref('mode', 'brain'); setPref('redesign', 2);
  }
  galaxy = new Galaxy($('#galaxy'), {
    labelsEl: $('#labels'), ...q, tall: true, look: 'graph', web3d: prefs.web3d, links: prefs.links, forms: makeForms(), formLooks: prefs.looks || {},
    onSelect: (n) => { if (n) { haptic.tap(); peek(n.kind, n.id); } else closePeek(); },
    onSelectSeed: (s) => { haptic.tap(); peek('seed', s.id); },
    onCluster: (id) => { haptic.tap(); galaxy.focusCluster(id); peek('topic', id); },
    onReplay: (p, t) => replayLine(p, t),
    onPart: (t) => { haptic.tap(); openPart(t); },
  });
  app.galaxy = galaxy;
  makeTuner();
  galaxy.setWords(prefs.words);
  galaxy.setDots(DOTS[prefs.dots] || DOTS.s);
  state.mode = VIEWS.some((m) => m.id === prefs.mode) ? prefs.mode : 'brain';
  galaxy.setMode(state.mode, true);
  galaxy.morph = 1; // no flight on opening: it starts in place
  return galaxy;
}

/** Draw the map only while it's on screen. */
export function updateMapRun() {
  if (!galaxy) return;
  const visible = shown() && !document.hidden;
  galaxy.suspend(!visible);
  if (visible && dirty && replica.linked) refreshMap();
}
export function markMapDirty() { dirty = true; }
export function refreshMap() {
  dirty = false;
  state.brain = replica.brain();
  galaxy?.setData(state.brain, { animate: drawn });
  if (!drawn) galaxy?.home(true); // already framed when it first appears
  drawn = true;
  tuner?.fresh();
  renderStats();
}
export function initMap(isShown) { shown = isShown; }

// ---------------------------------------------------------------- the tab
export function renderMapTab() {
  const t = $('#tab-brain');
  t.innerHTML = `
    <header class="map-top">
      <div class="map-title"><h1 id="map-name"></h1><button class="q" id="guide" aria-label="How to read this view">?</button>
        <span class="grow"></span>
        <button class="icon-btn" id="search-open" aria-label="Search">${ICON.search}</button>
        <button class="icon-btn" id="map-new" aria-label="New">${ICON.plus}</button></div>
      <div class="map-sub"><button class="sync-chip" id="sync-chip"><i></i><span></span></button><span id="map-stats"></span><button class="brief-btn" id="brief-open">Brief</button></div>
      <div class="lit-bar" id="lit-bar" hidden><span id="lit-text"></span><button class="icon-btn sm" id="lit-x" aria-label="Clear">${ICON.close}</button></div>
      <button class="lit-bar" id="show-all" hidden><span></span>${ICON.close}</button>
    </header>
    <div class="map-foot">
      <div class="map-tools" id="map-tools"></div>
      <nav class="views" id="views">${VIEWS.map((m) => `<button data-mode="${m.id}">${esc(m.label)}</button>`).join('')}</nav>
    </div>
    <div class="peek" id="peek" hidden></div>`;
  $('#search-open').onclick = () => { haptic.tap(); app.openSearch(); };
  $('#map-new').onclick = () => { haptic.press(); app.quickCapture(); };
  $('#sync-chip').onclick = () => { haptic.tap(); app.syncSheet(); };
  $('#guide').onclick = () => { haptic.tap(); guideSheet(); };
  $('#brief-open').onclick = () => { haptic.tap(); briefSheet(); };
  $('#show-all').onclick = () => { haptic.tap(); showAll(); };
  $('#lit-x').onclick = () => { haptic.tap(); clearLit(); };
  $$('#views button').forEach((b) => b.addEventListener('click', () => { haptic.select(); if (b.dataset.mode === galaxy.mode) { galaxy.home(); closePeek(); } else setMode(b.dataset.mode); }));
  renderView();
  // each view is framed in the space these controls leave open, or what the Adjust sheet leaves
  fit = () => {
    const top = $('.map-top', t).getBoundingClientRect().bottom, sheet = tuner.isOpen() && $('.sheet.adjust');
    const foot = sheet ? window.innerHeight - sheet.offsetHeight : $('#map-tools').getBoundingClientRect().top;
    if (foot > top) galaxy?.setFrame({ top: Math.round(top), bottom: Math.round(window.innerHeight - foot) });
  };
  const ro = new ResizeObserver(fit);
  ro.observe($('.map-top', t), { box: 'border-box' }); ro.observe($('.map-foot', t), { box: 'border-box' }); // the bars' insets arrive as padding
  window.addEventListener('resize', () => fit());
  fit();
}

export function setMode(mode) {
  if (!galaxy) return;
  closePeek();
  galaxy.stopReplay();
  state.mode = mode;
  galaxy.setMode(mode);
  setPref('mode', mode);
  renderView();
  tuner.render();
}

function renderView() {
  if (!galaxy || !$('#map-name')) return;
  const m = VIEWS.find((x) => x.id === galaxy.mode) || VIEWS[0];
  $('#map-name').textContent = m.label;
  document.body.dataset.mode = m.id;
  document.body.classList.toggle('planned', !!formOf());
  $$('#views button').forEach((b) => b.classList.toggle('on', b.dataset.mode === m.id));
  renderStats();
  renderTools();
}

function renderStats() {
  const box = $('#map-stats');
  if (!box || !galaxy) return;
  document.body.dataset.ink = galaxy.inkMode;
  document.body.classList.toggle('no-counts', galaxy.opts.counts === false);
  if (formOf()) for (const [g, tint] of topicTints(galaxy, overview(galaxy.nodes, state.kindMask, galaxy.domain).rows)) galaxy.labelEls.get(galaxy.clusterInfo[g].id)?.style.setProperty('--tint', tint);
  const some = galaxy.shownCount, all = $('#show-all');
  all.hidden = some === galaxy.nodes.length;
  $('span', all).textContent = `Showing ${some.toLocaleString()} of ${galaxy.nodes.length.toLocaleString()}`;
  const v = replica.view;
  const entries = v.memories.size + v.chats.size + v.notes.size;
  const used = new Set([...v.memories.values(), ...v.chats.values(), ...v.notes.values()].map((e) => e.clusterId).filter(Boolean)).size;
  const bits = [plural(entries, 'entry', 'entries'), plural(used, 'topic')];
  if (galaxy.mode === 'loop') { const n = [...v.seeds.values()].filter((s) => s.status === 'untested' || s.status === 'testing').length; bits[1] = `${n} to try`; }
  if (galaxy.mode === 'web' && galaxy.linkCount) bits.push(plural(galaxy.linkCount, 'link'));
  box.textContent = bits.join(' · ');
}

/** What this view can change, just above the view names: its own switch on the left, links on the right. */
function renderTools() {
  const box = $('#map-tools');
  const mode = galaxy.mode;
  let own = '';
  if (mode === 'web') own = `<div class="seg mini" data-own="dim"><button data-v="2" class="${galaxy.web3d ? '' : 'on'}">2D</button><button data-v="3" class="${galaxy.web3d ? 'on' : ''}">3D</button></div>`;
  const f = formOf();
  if (f) own = `<button class="chip-btn look" data-own="look" aria-label="Change the look">${ICON.layers}<span>${esc(activeItem(f, lookOf(f).id).name)}</span></button>`;
  if (mode === 'strata') own = `<button class="chip-btn" data-own="replay">${ICON.play}<span>Replay</span></button>`;
  if (mode === 'loop') own = `<button class="chip-btn" data-own="ideas">${ICON.loop}<span>Your ideas</span></button>`;
  const linked = !['strata', 'loop'].includes(mode);
  box.innerHTML = `${own}<button class="chip-btn" data-adjust>Adjust</button><span class="grow"></span>${linked ? `<button class="chip-btn links ${galaxy.linksOn ? 'on' : ''}" data-links role="switch" aria-checked="${galaxy.linksOn}" aria-label="Neural links"><span>Links</span><i class="sw"></i></button>` : ''}`;
  $$('[data-own="dim"] button', box).forEach((b) => b.addEventListener('click', () => { haptic.select(); galaxy.setWeb3D(b.dataset.v === '3'); setPref('web3d', galaxy.web3d); closePeek(); renderTools(); }));
  $('[data-own="look"]', box)?.addEventListener('click', () => { haptic.tap(); lookSheet(); });
  $('[data-adjust]', box).addEventListener('click', () => { haptic.tap(); adjustSheet(); });
  $('[data-own="replay"]', box)?.addEventListener('click', () => { haptic.tap(); closePeek(); if (galaxy.replayingNow) galaxy.stopReplay(); else galaxy.replay(10); });
  $('[data-own="ideas"]', box)?.addEventListener('click', () => { haptic.tap(); app.openLoop(); });
  $('[data-links]', box)?.addEventListener('click', () => { haptic.select(); setLinks(!galaxy.linksOn); });
}

function replayLine(p, t) {
  const b = $('[data-own="replay"]');
  if (!b) return;
  const going = t != null && p < 1;
  b.classList.toggle('on', going);
  $('span', b).textContent = going ? new Date(t).toLocaleDateString([], { month: 'short', year: 'numeric' }) : 'Replay';
}

// ---------------------------------------------------------------- the PC's view controls, in sheets
function makeTuner() {
  const box = el('<div id="tuner" class="hidden no-drag"></div>');
  tuner = createTuner({
    $: (s, at) => (s === '#tuner' ? box : $(s, at)), $$, esc, galaxy, state, toast, setMode, setFormLook,
    remember: (k, v) => { try { localStorage.setItem(k, v); } catch {} },
    recallPref: (k) => { try { return localStorage.getItem(k); } catch { return null; } },
    xIcon: ICON.close, toggleLinks: setLinks, toggleWords: setWords,
    without: ['used'], // how often a memory is used stays on the PC
    form: () => { const f = formOf(); return f && { id: f.id, look: lookOf(f), item: activeItem(f, galaxy.looks[f.id]) }; },
    onChange: (kinds) => { if (kinds != null) setKinds(kinds); else renderStats(); },
    onToggle: () => fit(),
  });
  box.addEventListener('click', (e) => {
    if (e.target.closest('button, summary')) haptic.select();
    if (e.target.closest('[data-toggle-links]')) setLinks(!galaxy.linksOn);
    if (e.target.closest('[data-toggle-words]')) setWords(!galaxy.words.on);
  });
  tuner.el = box;
}
function adjustSheet() {
  closePeek();
  const s = openSheet(tuner.el, { cls: 'adjust', onClose: () => tuner.close() });
  s.body.prepend(el('<div class="sheet-head"><b>Adjust this view</b></div>'));
  tuner.open();
}
function setKinds(kinds) { state.kindMask = kinds; galaxy.setKindMask(kinds); renderStats(); }
function showAll() { setKinds(255); tuner.clear(); }

function setFormLook(id, mode = state.mode) {
  closePeek();
  galaxy.setLookOf(mode, id);
  setPref('looks', { ...galaxy.looks });
  if (mode !== state.mode) setMode(mode);
  if (galaxy.opts.open != null) tuner.setOpts({ open: null });
  renderView();
  tuner.render();
}
function lookSheet() {
  const f = formOf(), now = activeItem(f, lookOf(f).id);
  const s = openSheet(`<div class="sheet-head"><b>${esc(f.label)}</b></div>
    <div class="list looks">${f.menu.map((l) => `<button class="li ${l === now ? 'on' : ''}" data-look="${l.id}" aria-pressed="${l === now}"><span class="li-t"><b>${esc(l.name)}</b><small>${esc((f.looks.find((x) => x.id === l.id)).text)}</small></span></button>`).join('')}</div>`);
  $$('[data-look]', s.body).forEach((b) => b.addEventListener('click', () => { haptic.select(); if (b.dataset.look !== now.id) setFormLook(b.dataset.look); s.close(); }));
}

const entryRow = (n) => {
  const text = plainText(n.item.title || n.item.text || n.item.body || '') || 'Untitled';
  return `<button class="li" data-entry="${esc(n.id)}"><span class="li-t"><b>${esc(trunc(text, 120))}</b><small>${esc(KIND_ONE[n.kindKey] || '')} · ${esc(replica.clusterName(n.clusterId))} · ${rel(n.t)}</small></span></button>`;
};
/** Rows of entries open them. Chats and notes are pages, which sit under any open sheet. */
const wireRows = (box) => box.addEventListener('click', (e) => { const n = galaxy.nodeMap.get(e.target.closest('[data-entry]')?.dataset.entry); if (n) { haptic.tap(); if (n.kind !== 'memory') closeAllSheets(); app.openEntry(n.kind, n.id); } });

/** A named part of a view was tapped. */
function openPart(t) {
  if ('open' in t) { tuner.setOpts({ open: t.open }); return; }
  if (t.topic) { galaxy.setFocus(t.topic); peek('topic', t.topic); return; }
  if (t.ids.length) partSheet(t.text, t.ids);
}
function partSheet(name, ids, { onOnly } = {}) {
  const list = ids.map((id) => galaxy.nodeMap.get(id)).filter(Boolean).sort((a, b) => b.t - a.t);
  const s = openSheet(`<div class="sheet-head"><b>${esc(name)}</b><span>${plural(list.length, 'entry', 'entries')}${list.length > 60 ? ', newest 60 listed' : ''}</span></div>
    <button class="btn ghost only" data-only>Show only these on the map</button><div class="list part">${list.slice(0, 60).map(entryRow).join('')}</div>`);
  $('[data-only]', s.body).onclick = () => { haptic.press(); s.close(); onOnly?.(); closePeek(); tuner.only(ids, name); };
  wireRows(s.body);
}

/** What is worth coming back to, when it was saved, and how it splits by topic. */
function briefSheet() {
  const s = openSheet(`<div class="sheet-head"><b>Brief</b><span id="strip-dates"></span></div>
    <div class="no-drag"><canvas id="strip" width="840" height="96" role="img" aria-label="When your entries were saved"></canvas><p class="hint">Drag across the bars to show only those dates.</p></div><div id="brief"></div>`, { tall: true });
  const chart = $('#strip', s.body), body = $('#brief', s.body);
  let stats, from = null, to = null;
  const paint = () => { $('#strip-dates', s.body).textContent = paintStrip(chart, stats, galaxy.domain, from, to); };
  const draw = () => {
    stats = overview(galaxy.nodes, state.kindMask, galaxy.domain);
    const tints = formOf() && galaxy.inkMode === 'topic' ? topicTints(galaxy, stats.rows) : null;
    paint();
    body.innerHTML = (briefParts(galaxy.nodes, state.kindMask).map(({ title, list }) => `<h3 class="sec">${title}<small>${list.length.toLocaleString()}</small></h3><div class="list">${list.slice(0, 5).map(entryRow).join('')}</div>`).join('') || `<p class="hint">${galaxy.nodes.length ? 'No entries match what you’re showing.' : 'Your first entry starts the map.'}</p>`)
      + (stats.rows.length ? `<h3 class="sec">Topics<small>${stats.total.toLocaleString()}</small></h3><div class="list">${stats.rows.map((g) => `<button class="li topic" data-group="${g.group}">${tints ? `<i class="li-dot" style="background:${tints.get(g.group)}"></i>` : ''}<span class="li-t"><b>${esc(galaxy.clusterInfo[g.group].name)}</b></span><small>${g.n.toLocaleString()}</small></button>`).join('')}</div>` : '');
  };
  chart.onpointerdown = (e) => { chart.setPointerCapture(e.pointerId); from = to = stripBin(chart, e.clientX); paint(); };
  chart.onpointermove = (e) => { if (from == null) return; to = stripBin(chart, e.clientX); paint(); };
  chart.onpointerup = () => { if (from == null) return; haptic.select(); const [a, b] = stripRange(galaxy.domain, from, to); from = to = null; tuner.dates(a, b); draw(); };
  chart.onpointercancel = () => { from = to = null; paint(); };
  wireRows(body);
  body.addEventListener('click', (e) => {
    const g = e.target.closest('[data-group]');
    const row = g && stats.rows.find((x) => x.group === +g.dataset.group);
    if (row) { haptic.tap(); partSheet(galaxy.clusterInfo[row.group].name, row.ids, { onOnly: s.close }); }
  });
  draw();
}

function guideSheet() {
  const m = VIEWS.find((x) => x.id === galaxy.mode) || VIEWS[0];
  const f = formOf(), grey = f && galaxy.inkMode !== 'kind', key = f ? tuner.key() : '';
  const about = f ? lookOf(f).text : m.id === 'web' && galaxy.web3d ? 'Each topic is a ball of its chats and memories.' : ABOUT[m.id];
  const flat = f ? !!galaxy.plan?.flat : !(m.id === 'galaxy' || (m.id === 'web' && galaxy.web3d));
  const counts = {};
  const v = replica.view;
  for (const x of v.memories.values()) { const k = kindKey('memory', x); counts[k] = (counts[k] || 0) + 1; }
  counts.conversation = v.chats.size; counts.note = v.notes.size;
  const s = openSheet(`<div class="sheet-head"><b>${esc(m.label)}</b><span>${esc(about || '')}</span></div>
    ${BY_KIND.has(m.id) ? `<div class="kinds">${KINDS.map((k, i) => (counts[k.id] ? `<button data-k="${i}" class="${(state.kindMask >> i) & 1 ? 'on' : ''}"><i style="background:${grey ? '#7d7d7a' : k.color}"></i><span>${esc(k.label)}</span><small>${counts[k.id].toLocaleString()}</small></button>` : '')).join('')}</div>` : ''}
    ${key ? `<div class="ink-key">${key}</div>` : ''}
    <div class="guide">${(GUIDE[m.id] || []).map(([k, t]) => `<div><b>${k}</b><span>${esc(t)}</span></div>`).join('')}
      <div><b>Touch</b><span>${flat ? TOUCH.flat : TOUCH.round}</span></div></div>`);
  $$('[data-k]', s.body).forEach((b) => b.addEventListener('click', () => {
    haptic.select();
    const next = state.kindMask ^ (1 << +b.dataset.k);
    setKinds(next & 255 ? next : 255);
    $$('[data-k]', s.body).forEach((x) => x.classList.toggle('on', !!((state.kindMask >> +x.dataset.k) & 1)));
  }));
}

// ---------------------------------------------------------------- the card for what you tapped
export function peek(kind, id) {
  const v = replica.view;
  let k = '', dot = '', title = '', text = '', meta = '', open = null;
  if (kind === 'topic') {
    const c = v.clusters.get(id);
    if (!c) return;
    const of = (m) => [...m.values()].filter((x) => x.clusterId === id).length;
    k = 'Topic'; title = c.name;
    text = c.hub?.gist || plainText(c.summary || '');
    meta = [plural(of(v.memories), 'memory', 'memories'), plural(of(v.chats), 'chat'), plural(of(v.notes), 'note')].filter((x) => !/^0 /.test(x)).join(' · ');
    open = () => app.openTopic(id);
  } else if (kind === 'seed') {
    const s = v.seeds.get(id);
    if (!s) return;
    k = `Idea · ${SEED_WORD[s.status] || s.status}`; text = s.text; meta = s.firstStep ? `First step: ${trunc(s.firstStep, 80)}` : '';
    galaxy.selectSeed(id);
    open = () => app.openEntry('seed', id);
  } else {
    const it = kind === 'chat' ? v.chats.get(id) : kind === 'note' ? v.notes.get(id) : v.memories.get(id);
    if (!it) return;
    const kk = kindKey(kind, it);
    dot = (KINDS.find((x) => x.id === kk) || {}).color;
    k = `${KIND_ONE[kk]} · ${esc(replica.clusterName(it.clusterId))}`;
    if (kind === 'memory') text = it.text;
    else { title = it.title || 'Untitled'; text = plainText(it.summary || it.body || ''); }
    const c = galaxy.connectionsOf(id);
    meta = [kind === 'chat' ? `${label(it.provider || it.source)}` : '', rel(it.updatedAt || it.createdAt), c.linked.length && `${c.linked.length} linked`, c.related.length && `${c.related.length} related`].filter(Boolean).join(' · ');
    galaxy.hold(id);
    open = () => app.openEntry(kind, id);
  }
  const card = $('#peek');
  card.innerHTML = `<button class="pk-main"><span class="pk-k">${dot ? `<i style="background:${dot}"></i>` : ''}${k}</span>
      ${title ? `<b>${esc(title)}</b>` : ''}${text ? `<p class="${title ? 'sub' : ''}">${esc(trunc(text, 220))}</p>` : ''}
      ${meta ? `<small>${esc(meta)}</small>` : ''}</button>
    <div class="pk-side"><button class="icon-btn sm" data-x aria-label="Close">${ICON.close}</button><button class="icon-btn sm" data-go aria-label="Open">${ICON.chevron}</button></div>`;
  card.hidden = false;
  card.style.transform = '';
  requestAnimationFrame(() => card.classList.add('in'));
  const go = () => { haptic.tap(); open(); };
  $('.pk-main', card).onclick = go;
  $('[data-go]', card).onclick = go;
  $('[data-x]', card).onclick = () => { haptic.tap(); closePeek(); };
  dragAway(card);
}
export function closePeek() {
  const card = $('#peek');
  if (!card || card.hidden) return false;
  card.classList.remove('in');
  card.hidden = true;
  galaxy.hold(null);
  galaxy.selectSeed(null);
  if (galaxy.focusId) galaxy.home();
  return true;
}
function dragAway(card) {
  let y0 = null, dy = 0;
  card.ontouchstart = (e) => { y0 = e.touches[0].clientY; dy = 0; card.style.transition = 'none'; };
  card.ontouchmove = (e) => { if (y0 == null) return; dy = Math.max(0, e.touches[0].clientY - y0); card.style.transform = `translateY(${dy}px)`; };
  card.ontouchend = () => { y0 = null; card.style.transition = ''; if (dy > 46) closePeek(); else card.style.transform = ''; };
}

// ---------------------------------------------------------------- lighting entries on the map
export function showOnMap(ids, text) {
  app.switchTab('brain');
  if (!galaxy) return;
  closePeek();
  if (ids.some((id) => galaxy.nodeMap.has(id) && !visible(galaxy.nodeMap.get(id)))) showAll(); // a filter would hide what was asked for
  galaxy.light(ids);
  const bar = $('#lit-bar');
  if (bar) { bar.hidden = false; $('#lit-text').textContent = `${plural(ids.length, 'entry', 'entries')} lit · ${text}`; }
}
function clearLit() { galaxy?.unlight(); const bar = $('#lit-bar'); if (bar) bar.hidden = true; }

export function setLinks(on) { setPref('links', on); galaxy?.setLinks(on); if ($('#map-tools')) renderTools(); tuner?.render(); }
export function setWords(on) { setPref('words', on); galaxy?.setWords(on); tuner?.render(); }
export function setDots(id) { setPref('dots', id); galaxy?.setDots(DOTS[id] || DOTS.s); }
/** Back on the Map tab: close the card first, then whatever is lit. */
export function mapBack() {
  if (closePeek()) return true;
  if ($('#lit-bar') && !$('#lit-bar').hidden) { clearLit(); return true; }
  return false;
}
