// The Map tab: your brain on the whole screen, its seven views, and a card for whatever you tap.
import { Galaxy, MODES, WEB_MODE, KINDS, kindKey } from '../../renderer/galaxy.js';
import { BrainLooks, BRAIN_LOOKS } from '../../renderer/brainlooks.js';
import { replica } from './replica.js';
import { app } from './ctx.js';
import { $, $$, esc, el, trunc, rel, plural, label, plainText, ICON, openSheet } from './ui.js';
import { haptic, prefs, setPref } from './native.js';

export const VIEWS = [WEB_MODE, ...MODES];
const QUALITY = {
  battery: { maxDpr: 1.5, maxScale: 1, minScale: 0.5, fpsCap: 30 },
  balanced: { maxDpr: 2.25, maxScale: 1, minScale: 0.5, fpsCap: 60 },
  best: { maxDpr: 3, maxScale: 1, minScale: 0.6, fpsCap: 0 },
};
const DOTS = { s: 0.4, m: 0.62, l: 0.95 };
const ABOUT = {
  web: 'Each topic is a hub. Its chats hang off it, and every memory hangs off the chat it came from.',
  galaxy: 'Every memory, chat and note as a point in space, grouped by topic around one centre.',
  threads: 'One line per topic across time, with the questions, ideas and dead ends along the way.',
  strata: 'Your brain in layers by date, with the AIs that contributed sitting above them.',
  loop: 'Ideas worth testing, suggested from your own notes and chats. Try one and save what happened.',
  rings: 'A year wheel: oldest in the middle, newest at the edge, one slice per topic.',
};
const LINK_ROW = ['Links', 'Solid: a memory and its chat. Dotted: entries that share distinctive words. Tap a dot to light up its own.'];
const GUIDE = {
  web: [['Dots', 'White dots are topics. Coloured dots are entries, coloured by kind.'], ['Lines', 'Grey joins an entry to its topic.'], LINK_ROW, ['Size', 'Bigger topics hold more; bigger entries matter more.']],
  galaxy: [['Place', 'Grouped by topic around one centre.'], ['Size', 'Longer chats and more important memories are bigger.'], LINK_ROW],
  brain: [['Place', 'Each topic has its own region. The look you pick decides its shape.'], ['Colour', 'Which topic it belongs to: the dot beside each name. In Fibres, what kind of entry it is.'], LINK_ROW],
  threads: [['Place', 'One lane per topic, oldest on the left, now on the right.'], ['Lines', 'Each topic in the order it happened.']],
  strata: [['Place', 'Time runs bottom to top, one layer per period. The AIs sit above.'], ['Colour', 'When it was saved, oldest red to newest violet.'], ['Lines', 'Which AI each entry came from.']],
  loop: [['Place', 'Ideas to try in the grid; ones that worked in the circle. Tap one to open it.'], ['Colour', 'An idea’s status; your brain below by time.']],
  rings: [['Place', 'Oldest in the middle, newest at the edge, one slice per topic. The rim’s colours match the names below.'], ['Colour', 'When it was saved.']],
};
const TOUCH = {
  flat: 'Slide with one finger, pinch to zoom. Double-tap open space to move in, and again to come back.',
  round: 'Drag to turn it, pinch to zoom, two fingers to slide. Double-tap open space to move in, and again to come back.',
};
const BY_KIND = new Set(['web', 'galaxy', 'threads']);
const KIND_ONE = { conversation: 'Chat', idea: 'Idea', fact: 'Memory', note: 'Note', question: 'Question', decision: 'Decision', plan: 'Plan', dead_end: 'Dead end' };
const SEED_WORD = { untested: 'To try', testing: 'Trying', held: 'Worked', dead_end: 'Dead end' };

let galaxy = null;
let dirty = true;
let drawn = false;       // the brain this phone already holds is in place when the app opens
let shown = () => false; // whether the Map tab is the one on screen (set by the shell)
let mask = 255;          // which kinds of entry are drawn

export function makeGalaxy() {
  if (galaxy) return galaxy;
  const q = QUALITY[prefs.quality] || QUALITY.balanced;
  galaxy = new Galaxy($('#galaxy'), {
    labelsEl: $('#labels'), ...q, tall: true, look: 'graph', web3d: prefs.web3d, links: prefs.links, brain: new BrainLooks(), brainLook: prefs.brainLook,
    onSelect: (n) => { if (n) { haptic.tap(); peek(n.kind, n.id); } else closePeek(); },
    onSelectSeed: (s) => { haptic.tap(); peek('seed', s.id); },
    onCluster: (id) => { haptic.tap(); galaxy.focusCluster(id); peek('topic', id); },
    onReplay: (p, t) => replayLine(p, t),
  });
  galaxy.setWords(prefs.words);
  galaxy.setDots(DOTS[prefs.dots] || DOTS.s);
  const mode = VIEWS.some((m) => m.id === prefs.mode) ? prefs.mode : 'web';
  galaxy.setMode(mode);
  galaxy.morph = 1; // no flight on opening: it starts in place
  app.galaxy = galaxy;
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
  const brain = replica.brain();
  galaxy?.setData(brain, { animate: drawn });
  if (!drawn) galaxy?.home(true); // already framed when it first appears
  drawn = true;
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
      <div class="map-sub"><button class="sync-chip" id="sync-chip"><i></i><span></span></button><span id="map-stats"></span></div>
      <div class="lit-bar" id="lit-bar" hidden><span id="lit-text"></span><button class="icon-btn sm" id="lit-x" aria-label="Clear">${ICON.close}</button></div>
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
  $('#lit-x').onclick = () => { haptic.tap(); clearLit(); };
  $$('#views button').forEach((b) => b.addEventListener('click', () => { haptic.select(); if (b.dataset.mode === galaxy.mode) { galaxy.home(); closePeek(); } else setMode(b.dataset.mode); }));
  renderView();
  // each view is framed in the space these controls leave open
  const fit = () => {
    const top = $('.map-top', t).getBoundingClientRect().bottom, foot = $('#map-tools').getBoundingClientRect().top;
    if (foot > top) galaxy?.setFrame({ top: Math.round(top), bottom: Math.round(window.innerHeight - foot) });
  };
  const ro = new ResizeObserver(fit);
  ro.observe($('.map-top', t), { box: 'border-box' }); ro.observe($('.map-foot', t), { box: 'border-box' }); // the bars' insets arrive as padding
  window.addEventListener('resize', fit);
  fit();
}

export function setMode(mode) {
  if (!galaxy) return;
  closePeek();
  galaxy.stopReplay();
  galaxy.setMode(mode);
  setPref('mode', mode);
  renderView();
}

function renderView() {
  if (!galaxy || !$('#map-name')) return;
  const m = VIEWS.find((x) => x.id === galaxy.mode) || VIEWS[0];
  $('#map-name').textContent = m.label;
  document.body.dataset.mode = m.id;
  $$('#views button').forEach((b) => b.classList.toggle('on', b.dataset.mode === m.id));
  renderStats();
  renderTools();
}

function renderStats() {
  const box = $('#map-stats');
  if (!box || !galaxy) return;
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
  if (mode === 'brain') own = `<div class="seg mini" data-own="look">${BRAIN_LOOKS.map((l) => `<button data-v="${l.id}" class="${l.id === galaxy.brainLook ? 'on' : ''}">${esc(l.name)}</button>`).join('')}</div>`;
  if (mode === 'threads' || mode === 'strata') own = `<button class="chip-btn" data-own="replay">${ICON.play}<span>Replay</span></button>`;
  if (mode === 'loop') own = `<button class="chip-btn" data-own="ideas">${ICON.loop}<span>Your ideas</span></button>`;
  const linked = !['threads', 'strata', 'loop'].includes(mode);
  box.innerHTML = `${own}<span class="grow"></span>${linked ? `<button class="chip-btn links ${galaxy.linksOn ? 'on' : ''}" data-links role="switch" aria-checked="${galaxy.linksOn}" aria-label="Neural links"><span>Links</span><i class="sw"></i></button>` : ''}`;
  $$('[data-own="dim"] button', box).forEach((b) => b.addEventListener('click', () => { haptic.select(); galaxy.setWeb3D(b.dataset.v === '3'); setPref('web3d', galaxy.web3d); closePeek(); renderTools(); }));
  $$('[data-own="look"] button', box).forEach((b) => b.addEventListener('click', () => { haptic.select(); galaxy.setBrainLook(b.dataset.v); setPref('brainLook', galaxy.brainLook); closePeek(); renderTools(); }));
  $('[data-own="replay"]', box)?.addEventListener('click', () => { haptic.tap(); closePeek(); if (galaxy.replayingNow) galaxy.stopReplay(); else galaxy.replay(10); });
  $('[data-own="ideas"]', box)?.addEventListener('click', () => { haptic.tap(); app.openLoop(); });
  $('[data-links]', box)?.addEventListener('click', () => { haptic.select(); galaxy.setLinks(!galaxy.linksOn); setPref('links', galaxy.linksOn); renderTools(); });
}

function replayLine(p, t) {
  const b = $('[data-own="replay"]');
  if (!b) return;
  const going = t != null && p < 1;
  b.classList.toggle('on', going);
  $('span', b).textContent = going ? new Date(t).toLocaleDateString([], { month: 'short', year: 'numeric' }) : 'Replay';
}

function guideSheet() {
  const m = VIEWS.find((x) => x.id === galaxy.mode) || VIEWS[0];
  const look = BRAIN_LOOKS.find((l) => l.id === galaxy.brainLook);
  const about = m.id === 'brain' ? look?.text : m.id === 'web' && galaxy.web3d ? 'Each topic is a ball of its chats and memories.' : ABOUT[m.id];
  const flat = !(m.id === 'galaxy' || m.id === 'brain' || (m.id === 'web' && galaxy.web3d));
  const counts = {};
  const v = replica.view;
  for (const x of v.memories.values()) { const k = kindKey('memory', x); counts[k] = (counts[k] || 0) + 1; }
  counts.conversation = v.chats.size; counts.note = v.notes.size;
  const s = openSheet(`<div class="sheet-head"><b>${esc(m.label)}</b><span>${esc(about || '')}</span></div>
    ${BY_KIND.has(m.id) ? `<div class="kinds">${KINDS.map((k, i) => (counts[k.id] ? `<button data-k="${i}" class="${(mask >> i) & 1 ? 'on' : ''}"><i style="background:${k.color}"></i><span>${esc(k.label)}</span><small>${counts[k.id].toLocaleString()}</small></button>` : '')).join('')}</div>` : ''}
    <div class="guide">${(GUIDE[m.id] || []).map(([k, t]) => `<div><b>${k}</b><span>${esc(t)}</span></div>`).join('')}
      <div><b>Touch</b><span>${flat ? TOUCH.flat : TOUCH.round}</span></div></div>`);
  $$('[data-k]', s.body).forEach((b) => b.addEventListener('click', () => {
    haptic.select();
    mask ^= 1 << +b.dataset.k;
    if (!(mask & 255)) mask = 255;
    galaxy.setKindMask(mask);
    $$('[data-k]', s.body).forEach((x) => x.classList.toggle('on', !!((mask >> +x.dataset.k) & 1)));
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
  galaxy.light(ids);
  const bar = $('#lit-bar');
  if (bar) { bar.hidden = false; $('#lit-text').textContent = `${plural(ids.length, 'entry', 'entries')} lit · ${text}`; }
}
function clearLit() { galaxy?.unlight(); const bar = $('#lit-bar'); if (bar) bar.hidden = true; }

export function setLinks(on) { setPref('links', on); galaxy?.setLinks(on); if ($('#map-tools')) renderTools(); }
export function setDots(id) { setPref('dots', id); galaxy?.setDots(DOTS[id] || DOTS.s); }
/** Back on the Map tab: close the card first, then whatever is lit. */
export function mapBack() {
  if (closePeek()) return true;
  if ($('#lit-bar') && !$('#lit-bar').hidden) { clearLit(); return true; }
  return false;
}
