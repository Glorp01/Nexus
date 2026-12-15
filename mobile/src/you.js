// You: your account and the link to your PC, your topics, memories, the loop, your twin,
// settings, and Updates (new versions of this app come from your PC, no reinstalling).
import { replica } from './replica.js';
import { app } from './ctx.js';
import { topicHex, KINDS, kindKey } from '../../renderer/galaxy.js';
import {
  $, $$, esc, el, md, rel, trunc, ICON, toast, pushPage, closePage, choose, confirmSheet, promptSheet, openSheet,
  collapseOnScroll, lazyList, plural, plainText, label,
} from './ui.js';
import { haptic, prefs, setPref, deviceInfo, updater, isNative, ensureNotifyPermission, scheduleReminders } from './native.js';
import * as db from './db.js';
import * as offline from './offline.js';
import icon from './img/icon.png';
import { setDots, setLinks } from './map.js';
import { openModels } from './models.js';

let me = null;
let latest = null; // the newest app version your PC has

export async function initYou() {
  me = await deviceInfo();
  $('#tab-you').innerHTML = `<div class="scroller" id="you-scroll">
      <header class="hdr"><h1>You</h1><div class="hdr-acts"><button class="icon-btn" id="you-gear" aria-label="Settings">${ICON.gear}</button></div></header>
      <div id="you-body"></div></div>`;
  collapseOnScroll($('#you-scroll'), $('#tab-you .hdr'));
  $('#you-gear').onclick = () => { haptic.tap(); openSettings(); };
  let dirty = true;
  replica.on('change', () => { dirty = true; if (document.body.dataset.tab === 'you') { clearTimeout(initYou.t); initYou.t = setTimeout(render, 300); } });
  replica.on('state', () => { if (document.body.dataset.tab === 'you') renderAccountCard(); });
  replica.on('app', (info) => setLatest(info));
  const prev = app.emitTab;
  app.emitTab = (name) => { prev?.(name); if (name === 'you' && dirty) { dirty = false; render(); } };
  render();
  if (replica.app) setLatest(replica.app);
}

function setLatest(info) {
  latest = info || null;
  const waiting = !!(latest && me && latest.versionCode > me.appBuild);
  if (waiting && !app.updateWaiting) toast(`Nexus ${latest.versionName} is ready on your PC.`, { kind: 'gold', action: { label: 'Update', run: openUpdates } });
  app.updateWaiting = waiting;
  app.renderSyncChip?.();
  if (document.body.dataset.tab === 'you') render();
}

// ---------------------------------------------------------------- the tab
function render() {
  const box = $('#you-body');
  if (!box) return;
  const v = replica.view;
  const acc = replica.kv.account || v.meta.profile?.account || {};
  const name = acc.name || v.meta.profile?.name || 'You';
  const topics = [...v.clusters.values()].map((c) => ({ c, n: countIn(c.id) })).filter((x) => x.n > 0).sort((a, b) => b.n - a.n);
  const seeds = [...v.seeds.values()];
  const twin = v.meta.twin;
  box.innerHTML = `
    <div class="profile glass" id="acct-card"></div>
    ${app.updateWaiting ? `<button class="update-banner" id="upd-banner">${ICON.download}<span><b>Nexus ${esc(latest.versionName)} is ready</b><small>Install it from your PC in a few seconds</small></span>${ICON.chevron}</button>` : ''}
    <div class="stats">
      <button data-go="memories"><b>${v.memories.size.toLocaleString()}</b><span>memories</span></button>
      <button data-go="chats"><b>${v.chats.size.toLocaleString()}</b><span>chats</span></button>
      <button data-go="notes"><b>${v.notes.size.toLocaleString()}</b><span>notes</span></button>
      <button data-go="topics"><b>${topics.length}</b><span>topics</span></button>
    </div>
    <h3 class="sec">Topics</h3>
    <div class="topic-grid">${topics.slice(0, 8).map(({ c, n }) => `<button class="topic" data-cl="${esc(c.id)}"><i style="background:${topicColor(c.id)}"></i><b>${esc(c.name)}</b><small>${n.toLocaleString()}</small></button>`).join('')}</div>
    ${topics.length > 8 ? `<button class="more-link" data-go="topics">All ${topics.length} topics ${ICON.chevron}</button>` : ''}
    <h3 class="sec">Your brain</h3>
    <div class="list">
      <button class="li" data-go="memories"><span class="li-ic mem">${ICON.memory}</span><span class="li-t"><b>Memories</b><small>What your AIs know about you, by topic</small></span>${ICON.chevron}</button>
      <button class="li" data-go="loop"><span class="li-ic loop">${ICON.loop}</span><span class="li-t"><b>The loop</b><small>${seeds.length ? `${plural(seeds.filter((s) => s.status === 'untested').length, 'idea')} to try · ${seeds.filter((s) => s.status === 'held').length} worked` : 'Ideas to try, found in what you’ve said'}</small></span>${ICON.chevron}</button>
      <button class="li" data-go="twin"><span class="li-ic twin">${ICON.person}</span><span class="li-t"><b>Your twin</b><small>${twin ? `A portrait of you, rebuilt ${rel(twin.at)}` : 'A portrait of you, built from the record'}</small></span>${ICON.chevron}</button>
      <button class="li" data-go="settings"><span class="li-ic">${ICON.gear}</span><span class="li-t"><b>Settings</b><small>Account, sync, map quality, reminders, updates</small></span>${app.updateWaiting ? '<i class="badge static"></i>' : ''}${ICON.chevron}</button>
    </div>
    <p class="foot-note">Nexus ${esc(me?.appVersion || '')} · build ${esc(me?.appBuild || '')}</p>`;
  renderAccountCard();
  $('#upd-banner', box)?.addEventListener('click', () => { haptic.tap(); openUpdates(); });
  $$('[data-cl]', box).forEach((b) => b.addEventListener('click', () => { haptic.tap(); openTopic(b.dataset.cl); }));
  $$('[data-go]', box).forEach((b) => b.addEventListener('click', () => {
    haptic.tap();
    const go = b.dataset.go;
    if (go === 'chats' || go === 'notes') app.switchTab(go);
    if (go === 'memories') openMemories();
    if (go === 'topics') openTopics();
    if (go === 'loop') openLoop();
    if (go === 'twin') openTwin();
    if (go === 'settings') openSettings();
  }));
}

function renderAccountCard() {
  const card = $('#acct-card');
  if (!card) return;
  const acc = replica.kv.account || {};
  const pc = replica.kv.pc?.name || replica.kv.hub?.name || 'your PC';
  const st = replica.state;
  card.innerHTML = `<div class="avatar">${esc((acc.name || '?').trim().charAt(0).toUpperCase())}</div>
    <div class="pf-main"><b>${esc(acc.name || 'You')}</b><span>${esc(acc.email || '')}</span>
      <small class="pf-link ${st}"><i></i>${st === 'online' ? `Synced with ${esc(pc)}` : st === 'connecting' ? `Connecting to ${esc(pc)}…` : `${esc(pc)} out of reach${replica.pendingCount ? ` · ${plural(replica.pendingCount, 'change')} waiting` : ''}`}</small></div>`;
  card.onclick = () => { haptic.tap(); openAccount(); };
}

function countIn(id) {
  const v = replica.view;
  let n = 0;
  for (const m of v.memories.values()) if (m.clusterId === id) n++;
  for (const c of v.chats.values()) if (c.clusterId === id) n++;
  for (const x of v.notes.values()) if (x.clusterId === id) n++;
  return n;
}
function topicColor(id) {
  const order = [...replica.view.clusters.values()].sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
  return topicHex(Math.max(0, order.findIndex((c) => c.id === id)));
}

function subPage(title, inner, { actions = '' } = {}) {
  const page = el(`<div class="sub-page"><header class="page-hdr"><button class="icon-btn" data-back>${ICON.back}</button><div class="ph-title"><b>${esc(title)}</b></div>${actions || '<span></span>'}</header><div class="scroller pad">${inner}</div></div>`);
  const close = pushPage(page);
  $('[data-back]', page).onclick = close;
  return { page, close, body: $('.scroller', page) };
}

// ---------------------------------------------------------------- topics
function openTopics() {
  const list = [...replica.view.clusters.values()].map((c) => ({ c, n: countIn(c.id) })).sort((a, b) => b.n - a.n);
  const { body } = subPage('Topics', `<div class="list">${list.map(({ c, n }) => `<button class="li" data-cl="${esc(c.id)}"><span class="li-dot" style="background:${topicColor(c.id)}"></span><span class="li-t"><b>${esc(c.name)}</b><small>${plural(n, 'entry', 'entries')}${c.hub ? ' · concept hub' : ''}</small></span>${ICON.chevron}</button>`).join('')}</div>`);
  $$('[data-cl]', body).forEach((b) => b.addEventListener('click', () => { haptic.tap(); openTopic(b.dataset.cl); }));
}

export function openTopic(id) {
  const c = replica.view.clusters.get(id);
  if (!c) return;
  const { page, body } = subPage(c.name, '', { actions: `<button class="icon-btn" data-map aria-label="Show on map">${ICON.web}</button>` });
  const draw = () => {
    const v = replica.view;
    const cc = v.clusters.get(id) || c;
    const mems = [...v.memories.values()].filter((m) => m.clusterId === id).sort((a, b) => (b.importance || 3) - (a.importance || 3) || (b.updatedAt || 0) - (a.updatedAt || 0));
    const notes = [...v.notes.values()].filter((n) => n.clusterId === id);
    const chats = [...v.chats.values()].filter((x) => x.clusterId === id).sort((a, b) => b.updatedAt - a.updatedAt);
    const h = cc.hub;
    const sec = (t, list) => (list?.length ? `<div class="hub-sec"><h4>${t}</h4>${list.map((s) => `<button class="hub-line" data-src="${esc((s.sources || []).join(','))}"><p>${esc(s.text)}</p>${s.sources?.length ? `<small>${plural(s.sources.length, 'source')} · tap to light them</small>` : ''}</button>`).join('')}</div>` : '');
    body.innerHTML = `
      <div class="topic-hero"><i style="background:${topicColor(id)}"></i><div><b>${esc(cc.name)}</b><small>${plural(mems.length, 'memory', 'memories')} · ${plural(chats.length, 'chat')} · ${plural(notes.length, 'note')}</small></div></div>
      ${h ? `<div class="hub glass"><div class="hub-k">${ICON.sparkle}<span>Concept hub · built ${rel(h.at)}</span></div>${h.gist ? `<p class="hub-gist">${esc(h.gist)}</p>` : ''}${sec('What it is', h.what)}${sec('What was found', h.found)}${sec('Still to do', h.todo)}</div>`
        : cc.summary ? `<div class="md summary glass">${md(cc.summary)}</div>` : ''}
      <button class="btn glass wide" data-hub>${ICON.sparkle}<span>${h ? 'Rebuild the concept hub' : 'Build a concept hub'}</span></button>
      <p class="hint center">Your distiller AI on your PC writes what this topic is, what was found and what’s left, every line quoting the entries it rests on.</p>
      ${mems.length ? `<h3 class="sec">Memories</h3><div class="list" id="t-mems"></div>` : ''}
      ${notes.length ? `<h3 class="sec">Notes</h3><div class="list">${notes.map((n) => `<button class="li" data-note="${esc(n.id)}"><span class="li-ic note">${ICON.note}</span><span class="li-t"><b>${esc(n.title || 'Untitled')}</b><small>${esc(trunc(plainText(n.body), 80))}</small></span></button>`).join('')}</div>` : ''}
      ${chats.length ? `<h3 class="sec">Chats</h3><div class="list" id="t-chats"></div>` : ''}`;
    if (mems.length) lazyList($('#t-mems', body), mems, memRow, { scroller: body, step: 40 });
    if (chats.length) lazyList($('#t-chats', body), chats, (x) => el(`<button class="li" data-chat="${esc(x.id)}"><span class="li-ic">${ICON.chat}</span><span class="li-t"><b>${esc(x.title)}</b><small>${esc(label(x.source))} · ${rel(x.updatedAt)}</small></span></button>`), { scroller: body, step: 30 });
    $$('[data-src]', body).forEach((b) => b.addEventListener('click', () => { const ids = b.dataset.src.split(',').filter(Boolean); if (ids.length) { haptic.tap(); app.showOnMap(ids, trunc(b.textContent, 40)); } }));
    $('[data-hub]', body).onclick = (e) => buildHub(id, e.currentTarget);
  };
  body.addEventListener('click', (e) => {
    const n = e.target.closest('[data-note]'); if (n) { app.openNote(n.dataset.note); return; }
    const ch = e.target.closest('[data-chat]'); if (ch) { app.openChat(ch.dataset.chat); return; }
    const m = e.target.closest('[data-mem]'); if (m) app.openEntry('memory', m.dataset.mem);
  });
  $('[data-map]', page).onclick = () => {
    const v = replica.view;
    const ids = [...v.memories.values(), ...v.chats.values(), ...v.notes.values()].filter((x) => x.clusterId === id).map((x) => x.id);
    app.showOnMap(ids, c.name);
  };
  draw();
  const off = replica.on('change', () => { if (page.isConnected) { clearTimeout(draw.t); draw.t = setTimeout(draw, 400); } else off(); });
}

async function buildHub(id, btn) {
  if (!replica.online) { toast('Your PC builds concept hubs. Try again when it’s reachable.'); return; }
  btn.disabled = true;
  btn.innerHTML = '<span class="spin"></span><span>Reading everything in this topic…</span>';
  try {
    const r = await replica.rpc('cluster:synthesize', { id }, { timeout: 6 * 60 * 1000 });
    if (!r?.ok) throw new Error(r?.error || 'it didn’t finish');
    haptic.success();
    toast('Concept hub ready', { kind: 'gold' });
  } catch (err) {
    toast(`Couldn’t build it: ${err.message}`, { kind: 'error' });
    btn.disabled = false;
    btn.innerHTML = `${ICON.sparkle}<span>Try again</span>`;
  }
}

function memRow(m) {
  const kk = kindKey('memory', m);
  const color = (KINDS.find((k) => k.id === kk) || {}).color || '#dcdcd8';
  return el(`<button class="li mem-row" data-mem="${esc(m.id)}"><i class="kbar" style="background:${color}"></i><span class="li-t"><b class="wrap">${esc(m.text)}</b><small>${esc(replica.clusterName(m.clusterId))} · ${rel(m.updatedAt || m.createdAt)}${m.pinned ? ' · every AI' : ''}</small></span></button>`);
}

// ---------------------------------------------------------------- memories
function openMemories() {
  let q = '';
  let kind = 'all';
  const kinds = [['all', 'All'], ['fact', 'Facts'], ['idea', 'Ideas'], ['decision', 'Decisions'], ['plan', 'Plans'], ['question', 'Questions'], ['dead_end', 'Dead ends']];
  const { page, body } = subPage('Memories', `
    <div class="search-field">${ICON.search}<input id="m-q" placeholder="Search memories" autocomplete="off" /></div>
    <div class="chips">${kinds.map(([k, l]) => `<button data-k="${k}" class="${k === kind ? 'on' : ''}">${l}</button>`).join('')}</div>
    <div class="list" id="m-list"></div>`, { actions: `<button class="icon-btn" data-add aria-label="Add a memory">${ICON.plus}</button>` });
  let stop = null;
  const draw = () => {
    let list = [...replica.view.memories.values()];
    if (kind !== 'all') list = list.filter((m) => kindKey('memory', m) === kind);
    if (q) list = list.filter((m) => m.text.toLowerCase().includes(q));
    list.sort((a, b) => (b.updatedAt || b.createdAt || 0) - (a.updatedAt || a.createdAt || 0));
    stop?.();
    const box = $('#m-list', body);
    if (!list.length) { box.innerHTML = `<div class="empty-hint">${ICON.memory}<p>Nothing here.</p></div>`; return; }
    stop = lazyList(box, list, memRow, { scroller: body, step: 50 });
  };
  $('#m-q', body).addEventListener('input', (e) => { q = e.target.value.trim().toLowerCase(); draw(); });
  $$('[data-k]', body).forEach((b) => b.addEventListener('click', () => { haptic.select(); kind = b.dataset.k; $$('[data-k]', body).forEach((x) => x.classList.toggle('on', x === b)); draw(); }));
  body.addEventListener('click', (e) => { const m = e.target.closest('[data-mem]'); if (m) app.openEntry('memory', m.dataset.mem); });
  $('[data-add]', page).onclick = async () => {
    const text = await promptSheet('Remember', { placeholder: 'Something every AI should know', multiline: true, ok: 'Remember' });
    if (!text) return;
    replica.addMemory({ text, cluster: 'About me' });
    haptic.success();
  };
  draw();
  const off = replica.on('change', () => { if (page.isConnected) { clearTimeout(draw.t); draw.t = setTimeout(draw, 400); } else off(); });
}

// ---------------------------------------------------------------- the loop
function openLoop() {
  const { page, body } = subPage('The loop', '');
  const ST = [['testing', 'Trying'], ['untested', 'To try'], ['held', 'Worked'], ['dead_end', 'Dead ends']];
  const draw = () => {
    const seeds = [...replica.view.seeds.values()];
    body.innerHTML = `<p class="lede">Ideas Nexus found in your chats and notes that you haven’t tried yet. Try one with an AI, then save how it went, so every AI knows the result.</p>
      <button class="btn glass wide" data-grow>${ICON.sparkle}<span>Suggest more</span></button>
      ${ST.map(([s, t]) => { const list = seeds.filter((x) => x.status === s); return list.length ? `<h3 class="sec">${t}</h3><div class="list">${list.map((x) => `<button class="li" data-seed="${esc(x.id)}"><span class="li-ic loop st-${s}">${ICON.loop}</span><span class="li-t"><b class="wrap">${esc(x.text)}</b>${x.outcome ? `<small>${esc(trunc(x.outcome, 90))}</small>` : x.why ? `<small>${esc(trunc(x.why, 90))}</small>` : ''}</span></button>`).join('')}</div>` : ''; }).join('')}
      ${seeds.length ? '' : `<div class="empty-hint">${ICON.loop}<p>No ideas yet. Nexus can suggest some from your chats and notes.</p></div>`}`;
    $$('[data-seed]', body).forEach((b) => b.addEventListener('click', () => { haptic.tap(); app.openEntry('seed', b.dataset.seed); }));
    $('[data-grow]', body).onclick = async (e) => {
      if (!replica.online) { toast('Your PC finds new ideas. Try again when it’s reachable.'); return; }
      const btn = e.currentTarget;
      btn.disabled = true;
      btn.innerHTML = '<span class="spin"></span><span>Reading your brain…</span>';
      try {
        const r = await replica.rpc('seeds:generate', {}, { timeout: 5 * 60 * 1000 });
        if (!r?.ok) throw new Error(r?.error || 'it didn’t finish');
        haptic.success();
        toast(`${plural(r.seeds?.length || 0, 'new idea')}`, { kind: 'gold' });
      } catch (err) { toast(`Couldn’t find ideas: ${err.message}`, { kind: 'error' }); btn.disabled = false; btn.innerHTML = `${ICON.sparkle}<span>Suggest more</span>`; }
    };
  };
  draw();
  const off = replica.on('change', () => { if (page.isConnected) { clearTimeout(draw.t); draw.t = setTimeout(draw, 400); } else off(); });
}

// ---------------------------------------------------------------- your twin
function openTwin() {
  const { page, body } = subPage('Your twin', '');
  const draw = () => {
    const t = replica.view.meta.twin;
    body.innerHTML = `${t ? `<div class="twin glass md">${md(t.text)}</div><p class="hint center">Rebuilt ${rel(t.at)}${t.by ? ` by ${esc(t.by)}` : ''} from ${plural(t.entries || 0, 'entry', 'entries')}.</p>` : `<div class="empty-hint">${ICON.person}<p>Your twin is a portrait of you, rebuilt from everything in your record.</p></div>`}
      <button class="btn glass wide" data-re>${ICON.sparkle}<span>${t ? 'Rebuild it' : 'Build my twin'}</span></button>`;
    $('[data-re]', body).onclick = async (e) => {
      if (!replica.online) { toast('Your PC builds your twin. Try again when it’s reachable.'); return; }
      const btn = e.currentTarget;
      btn.disabled = true;
      btn.innerHTML = '<span class="spin"></span><span>Reading your whole record…</span>';
      try {
        const r = await replica.rpc('twin:rebuild', {}, { timeout: 6 * 60 * 1000 });
        if (!r?.ok) throw new Error(r?.error || 'it didn’t finish');
        haptic.success();
      } catch (err) { toast(`Couldn’t rebuild: ${err.message}`, { kind: 'error' }); btn.disabled = false; btn.innerHTML = `${ICON.sparkle}<span>Try again</span>`; }
    };
  };
  draw();
  const off = replica.on('change', () => { if (page.isConnected) draw(); else off(); });
}

// ---------------------------------------------------------------- settings
function openSettings() {
  const { page, body } = subPage('Settings', '');
  const draw = () => {
    const q = prefs.quality || 'balanced';
    body.innerHTML = `
      <div class="list">
        <button class="li" data-go="account"><span class="li-ic">${ICON.person}</span><span class="li-t"><b>Account &amp; sync</b><small>${esc(replica.kv.account?.email || '')}</small></span>${ICON.chevron}</button>
        <button class="li" data-go="models"><span class="li-ic">${ICON.sparkle}</span><span class="li-t"><b>AI models</b><small>Which model and effort each AI answers with</small></span>${ICON.chevron}</button>
        <button class="li" data-go="phoneai"><span class="li-ic">${ICON.bolt}</span><span class="li-t"><b>Chat without your PC</b><small>${offline.keyed().length ? `${offline.keyed().map(label).join(', ')} can answer on this phone` : 'Add an API key for when it’s off'}</small></span>${ICON.chevron}</button>
        <button class="li" data-go="updates"><span class="li-ic">${ICON.download}</span><span class="li-t"><b>Updates</b><small>${app.updateWaiting ? `Nexus ${esc(latest.versionName)} is ready to install` : `You have ${esc(me.appVersion)}`}</small></span>${app.updateWaiting ? '<i class="badge static"></i>' : ''}${ICON.chevron}</button>
      </div>
      <h3 class="sec">The map</h3>
      <div class="seg" data-seg="quality">${[['battery', 'Battery saver'], ['balanced', 'Balanced'], ['best', 'Best']].map(([k, l]) => `<button data-v="${k}" class="${q === k ? 'on' : ''}">${l}</button>`).join('')}</div>
      <p class="hint">${q === 'best' ? 'Full resolution and refresh rate. Uses the most battery.' : q === 'battery' ? 'Lower resolution and 30 fps when you’re not touching it.' : 'Sharp, and full speed while you touch it; 60 fps otherwise.'}</p>
      <div class="list">
        ${toggle('links', 'Neural links', 'Lines between entries that belong together', prefs.links !== false)}
        ${toggle('words', 'Words on the map', 'Now and then a memory’s text appears beside its dot', prefs.words !== false)}
        <div class="li set-row"><span class="li-t"><b>Dot size</b></span><div class="seg mini" data-seg="dots">${[['s', 'Small'], ['m', 'Medium'], ['l', 'Large']].map(([k, l]) => `<button data-v="${k}" class="${(prefs.dots || 's') === k ? 'on' : ''}">${l}</button>`).join('')}</div></div>
      </div>
      <h3 class="sec">This phone</h3>
      <div class="list">
        ${toggle('reminders', 'Reminders', 'Notifications for notes with a reminder, here as well as on your PC', prefs.reminders !== false)}
        ${toggle('agentAlerts', 'Agent alerts', 'Tells you when an agent on your PC needs an answer', prefs.agentAlerts !== false)}
        ${toggle('haptics', 'Vibration', 'A light tap when you press things', prefs.haptics !== false)}
      </div>
      <p class="foot-note">Nexus for Android ${esc(me.appVersion)} (build ${esc(me.appBuild)})</p>`;
    $$('[data-go]', body).forEach((b) => b.addEventListener('click', () => { haptic.tap(); if (b.dataset.go === 'account') openAccount(); else if (b.dataset.go === 'models') openModels('all'); else if (b.dataset.go === 'phoneai') openPhoneAI(); else openUpdates(); }));
    $$('[data-seg="quality"] button', body).forEach((b) => b.addEventListener('click', () => { haptic.select(); if (b.dataset.v !== prefs.quality) app.setQuality(b.dataset.v); }));
    $$('[data-seg="dots"] button', body).forEach((b) => b.addEventListener('click', () => { haptic.select(); setDots(b.dataset.v); draw(); }));
    $$('[data-toggle]', body).forEach((b) => b.addEventListener('click', async () => {
      haptic.select();
      const k = b.dataset.toggle;
      const on = !(prefs[k] !== false);
      setPref(k, on);
      if (k === 'words') app.galaxy?.setWords(on);
      if (k === 'links') setLinks(on);
      if (k === 'agentAlerts' && on) await ensureNotifyPermission();
      if (k === 'reminders') { if (on) await ensureNotifyPermission(); scheduleReminders([...replica.view.notes.values()]); }
      draw();
    }));
  };
  draw();
  const off = replica.on('phoneAI', () => { if (page.isConnected) draw(); else off(); });
}
const toggle = (k, title, hint, on) => `<button class="li" data-toggle="${k}"><span class="li-t"><b>${title}</b><small>${hint}</small></span><span class="switch ${on ? 'on' : ''}"><i></i></span></button>`;

function openAccount() {
  const { page, body } = subPage('Account & sync', '');
  const draw = async () => {
    const acc = replica.kv.account || {};
    const pc = replica.kv.pc?.name || replica.kv.hub?.name || 'Your PC';
    const st = replica.state;
    const addr = replica.link?.lastGood || replica.kv.hub?.lastGood || '';
    const used = await db.usage();
    const v = replica.view;
    body.innerHTML = `
      <div class="profile glass static"><div class="avatar">${esc((acc.name || '?').charAt(0).toUpperCase())}</div><div class="pf-main"><b>${esc(acc.name || '')}</b><span>${esc(acc.email || '')}</span></div></div>
      <h3 class="sec">Linked PC</h3>
      <div class="list">
        <div class="li static"><span class="li-ic">${ICON.pc}</span><span class="li-t"><b>${esc(pc)}</b><small class="pf-link ${st}"><i></i>${st === 'online' ? `Connected${addr ? ` · ${/^100\./.test(addr) ? 'Tailscale' : 'Wi-Fi'} ${esc(addr)}` : ''}` : st === 'connecting' ? 'Connecting…' : `Out of reach · last synced ${rel(replica.kv.syncedAt) || 'never'}`}</small></span></div>
        <button class="li" data-sync><span class="li-ic">${ICON.sync}</span><span class="li-t"><b>${replica.pendingCount ? `${plural(replica.pendingCount, 'change')} waiting` : 'Everything is synced'}</b><small>${st === 'online' ? 'Tap to sync now' : 'They go to your PC when this app is open and can reach it'}</small></span></button>
      </div>
      <h3 class="sec">This phone</h3>
      <div class="list">
        <button class="li" data-rename><span class="li-ic">${ICON.phone}</span><span class="li-t"><b>${esc(replica.kv.device?.name || me.name)}</b><small>How it’s listed on your PC · tap to rename</small></span>${ICON.edit}</button>
        <div class="li static"><span class="li-ic">${ICON.layers}</span><span class="li-t"><b>${(v.memories.size + v.chats.size + v.notes.size).toLocaleString()} entries on this phone</b><small>${used ? `${(used / 1048576).toFixed(1)} MB` : ''} · readable offline</small></span></div>
      </div>
      <p class="hint">To use your phone away from home, install Tailscale on your PC and your phone and sign in to both with the same account. Nexus uses it by itself.</p>
      <button class="btn danger wide" data-out>Sign out of this phone</button>`;
    $('[data-sync]', body).onclick = () => { haptic.tap(); replica.kick(); if (replica.online) { replica.link.sync(replica.kv.rev || 0, replica.kv.epoch); replica.flush(); toast('Syncing…'); } else toast('Trying to reach your PC…'); };
    $('[data-rename]', body).onclick = async () => {
      const name = await promptSheet('Name this phone', { value: replica.kv.device?.name || me.name });
      if (!name) return;
      if (!replica.online) { toast('Renaming needs your PC.'); return; }
      try { const r = await replica.rpc('device:rename', { name }); replica.setKV('device', { ...replica.kv.device, name: r.name }); draw(); toast('Renamed'); } catch (err) { toast(err.message, { kind: 'error' }); }
    };
    $('[data-out]', body).onclick = async () => {
      const pending = replica.pendingCount;
      const ok = await confirmSheet('Sign out of this phone?', `Everything synced is removed from this phone; it stays on your PC.${pending ? ` ${plural(pending, 'change')} made here hasn’t reached your PC yet and will be lost.` : ''}`, { ok: 'Sign out', danger: true });
      if (!ok) return;
      await replica.forget();
      location.reload();
    };
  };
  draw();
  const offs = [replica.on('state', () => { if (page.isConnected) draw(); }), replica.on('outbox', () => { if (page.isConnected) draw(); })];
  const obs = new MutationObserver(() => { if (!page.isConnected) { offs.forEach((f) => f()); obs.disconnect(); } });
  obs.observe($('#pages'), { childList: true });
}

// ---------------------------------------------------------------- chatting while the PC is off
function openPhoneAI() {
  const { body } = subPage('Chat without your PC', '');
  const draw = () => {
    const has = offline.keyed();
    body.innerHTML = `
      <p class="lede">When your PC is off, your AIs can answer straight from this phone. That needs an API key from the AI’s company, because the subscriptions you use on your PC only work there.</p>
      <div class="list">${offline.AIS.map((p) => {
    const k = offline.phoneKey(p);
    return `<button class="li" data-ai="${p}"><span class="av ${p}">${ICON.chat}</span><span class="li-t"><b>${esc(label(p))}</b><small>${k ? `${esc(k.model)} · key ends in ${esc(k.hint)}` : 'No key on this phone'}</small></span>${k ? ICON.chevron : ICON.plus}</button>`;
  }).join('')}</div>
      <p class="hint">Keys are billed by each company for what you use, separately from any subscription. They’re stored encrypted on this phone only: not synced, and not sent to your PC.</p>
      <div class="list"><button class="li" data-mem ${has.length ? '' : 'disabled'}><span class="li-t"><b>Make memories here too</b><small>${has.length ? 'With your key, when you close a chat' : 'Needs a key above'}</small></span><span class="switch ${offline.makesMemories() ? 'on' : ''}"><i></i></span></button></div>
      <p class="hint">Otherwise your PC makes the memories when it’s back.</p>
      <p class="hint">Without a key you can still ask anything: the question waits, and your PC answers it when it’s back. “All” always waits for your PC. Everything said here goes into Nexus on your PC the next time this app is open and can reach it.</p>`;
    $$('[data-ai]', body).forEach((b) => b.addEventListener('click', () => { haptic.tap(); const p = b.dataset.ai; if (offline.phoneKey(p)) keyMenu(p); else addKey(p); }));
    $('[data-mem]', body).onclick = async () => { if (!has.length) return; haptic.select(); await offline.setMakesMemories(!offline.makesMemories()); draw(); };
  };
  const changed = () => { draw(); replica.emit('phoneAI'); replica.emit('change'); };

  function addKey(p) {
    const s = openSheet(`<div class="sheet-head"><b>${esc(label(p))} API key</b><span>From ${esc(offline.vendor(p))}</span></div>
      <div class="sheet-form"><input class="input" type="password" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="Paste the key" /><p class="form-err"></p>
        <p class="hint">Get one at <a class="link" href="${offline.KEY_PAGES[p]}" target="_blank" rel="noopener">${esc(offline.KEY_PAGES[p].replace('https://', ''))}</a>. Setting a spending limit there is a good idea.</p></div>
      <div class="sheet-actions"><button class="btn ghost" data-no>Cancel</button><button class="btn primary" data-yes>Add</button></div>`);
    const f = $('.input', s.body);
    const err = $('.form-err', s.body);
    const go = $('[data-yes]', s.body);
    setTimeout(() => f.focus(), 280);
    $('[data-no]', s.body).onclick = () => s.close();
    go.onclick = async () => {
      err.textContent = '';
      go.disabled = true;
      go.textContent = 'Checking…';
      try {
        const model = await offline.addKey(p, f.value);
        haptic.success();
        s.close();
        toast(`${label(p)} can answer on this phone now, with ${model}.`, { kind: 'gold' });
        changed();
      } catch (e) {
        haptic.warn();
        err.textContent = e.message;
        go.disabled = false;
        go.textContent = 'Add';
      }
    };
  }

  async function keyMenu(p) {
    const pick = await choose(label(p), [
      { label: 'Choose the model', hint: offline.phoneKey(p).model, value: 'model', icon: ICON.sparkle },
      { label: 'Replace the key', value: 'key', icon: ICON.edit },
      { label: 'Remove the key', value: 'remove', icon: ICON.trash, danger: true },
    ]);
    if (pick === 'key') addKey(p);
    if (pick === 'remove') { await offline.removeKey(p); toast(`Removed. ${label(p)} answers through your PC again.`); changed(); }
    if (pick === 'model') {
      toast('Getting the list of models…');
      try {
        const list = await offline.modelsFor(p);
        const m = await choose('Model', list.map((x) => ({ label: x.name, hint: x.name === x.id ? '' : x.id, value: x.id, ...(x.id === offline.phoneKey(p).model ? { icon: ICON.check } : {}) })));
        if (m) { await offline.setModel(p, m); changed(); }
      } catch (e) { toast(e.message, { kind: 'error' }); }
    }
  }
  draw();
}

// ---------------------------------------------------------------- updates
function openUpdates() {
  const { body } = subPage('Updates', '');
  let state = 'idle';
  let progress = 0;
  let err = '';
  const draw = () => {
    const have = `${me.appVersion} (build ${me.appBuild})`;
    const newer = latest && latest.versionCode > me.appBuild;
    const notes = newer && latest.notes?.length ? `<ul class="upd-notes">${latest.notes.map((n) => `<li>${esc(n)}</li>`).join('')}</ul>` : '';
    let main;
    if (state === 'checking') main = `<div class="upd-state"><span class="spin big"></span><b>Asking your PC…</b></div>`;
    else if (state === 'download') main = `<div class="upd-state"><b>Downloading ${esc(latest.versionName)} from your PC</b><div class="bar"><i style="width:${Math.round(progress * 100)}%"></i></div><small>${Math.round(progress * 100)}% of ${(latest.size / 1048576).toFixed(1)} MB</small></div>`;
    else if (state === 'install') main = `<div class="upd-state"><span class="spin big"></span><b>Installing…</b><small>Android will ask you to confirm. Nexus closes and the new version starts fresh with all your data.</small></div>`;
    else if (state === 'permission') main = `<div class="upd-state"><b>One-time step: let Nexus install its updates</b><small>Android needs your OK once. Turn on <b>Allow from this source</b> for Nexus, come back, and tap Update again.</small><button class="btn primary wide" data-perm>Open the setting</button></div>`;
    else if (newer) main = `<div class="upd-state"><b>Nexus ${esc(latest.versionName)} is ready</b><small>${(latest.size / 1048576).toFixed(1)} MB from your PC${latest.builtAt ? ` · built ${rel(latest.builtAt)}` : ''}</small>${notes}<button class="btn primary wide" data-go>${ICON.download}<span>Update now</span></button></div>`;
    else main = `<div class="upd-state"><span class="upd-ok">${ICON.check}</span><b>You’re up to date</b><small>${replica.online ? 'Your PC has nothing newer.' : 'Connect to your PC to check.'}</small><button class="btn glass wide" data-check>Check again</button></div>`;
    body.innerHTML = `<div class="upd-hero"><div class="upd-icon"><img src="${icon}" alt="" /></div><b>Nexus for Android</b><small>You have ${esc(have)}</small></div>${main}
      ${err ? `<p class="form-err center">${esc(err)}</p>` : ''}
      <p class="hint center">New versions come from Nexus on your PC: when it has one, this page offers it and installs it over this one. Your brain, sign-in and settings stay.</p>`;
    $('[data-check]', body)?.addEventListener('click', check);
    $('[data-go]', body)?.addEventListener('click', install);
    $('[data-perm]', body)?.addEventListener('click', () => { updater.openSettings(); state = 'idle'; setTimeout(draw, 500); });
  };
  async function check() {
    if (!replica.online) { err = 'Your PC is out of reach. Updates come from it.'; draw(); return; }
    state = 'checking'; err = ''; draw();
    try { setLatest(await replica.rpc('app:latest', {})); } catch (e) { err = e.message; }
    state = 'idle';
    draw();
  }
  async function install() {
    err = '';
    if (!updater.available) { err = 'Updating works in the Android app.'; draw(); return; }
    if (!replica.online) { err = 'Your PC is out of reach. Updates come from it.'; draw(); return; }
    if (!(await updater.canInstall())) { state = 'permission'; draw(); return; }
    try {
      haptic.tap();
      const t = await replica.rpc('app:ticket', {});
      const host = replica.link.lastGood;
      const url = `http://${host}:${replica.link.hub.port}${t.path}`;
      state = 'download'; progress = 0; draw();
      let lastDraw = 0;
      const res = await updater.download({ url, sha256: t.sha256, size: t.size }, (p) => { progress = p; if (Date.now() - lastDraw > 120) { lastDraw = Date.now(); draw(); } });
      state = 'install'; draw();
      haptic.success();
      await updater.install(res.path);
    } catch (e) {
      state = 'idle';
      err = /permission/i.test(e.message) ? 'Nexus isn’t allowed to install updates yet.' : `The update didn’t finish: ${e.message}`;
      draw();
    }
  }
  updater.onStatus((st) => {
    if (state !== 'install') return;
    state = 'idle';
    // 3 = cancelled by you; anything else is a real failure
    err = st.status === 3 ? 'The update was cancelled. Tap Update now to try again.' : `Android couldn’t install it${st.message ? `: ${st.message}` : '.'}`;
    if (body.isConnected) draw();
  });
  draw();
  if (replica.online) check();
}

Object.assign(app, { openTopic, openLoop, openAccount, openUpdates, openPhoneAI });
