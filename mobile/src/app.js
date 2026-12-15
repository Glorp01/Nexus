// Nexus for Android: start-up, linking to your PC, the tabs, the map and search.
import '@fontsource-variable/inter';
import './styles.css';
import { KINDS, kindKey } from '../../renderer/galaxy.js';
import { BM25 } from '../../src/search.js';
import { replica } from './replica.js';
import { app } from './ctx.js';
import {
  $, $$, esc, el, md, rel, trunc, plural, label, provOf, ICON, toast, pushPage, closePage, openSheet, choose,
  confirmSheet, promptSheet, setTabBack, collapseOnScroll, hydrateImages, plainText, whenText,
} from './ui.js';
import {
  isNative, haptic, prefs, setPref, onResume, onPause, onUrl, onNetwork, onShared, onReminderTap, discover, deviceInfo, ensureNotifyPermission,
} from './native.js';
import mark from './img/mark.png';
import { parseLinkUrl, fingerprint } from './link.js';
import { scanQR } from './scan.js';
import { initChats } from './chats.js';
import { initNotes } from './notes.js';
import { initYou } from './you.js';
import { initAgents } from './agents.js';
import { makeGalaxy, initMap, renderMapTab, updateMapRun, markMapDirty, showOnMap, closePeek, mapBack } from './map.js';
import { resume } from './offline.js';

let tab = 'brain';

// ---------------------------------------------------------------- start
async function boot() {
  buildShell();
  await replica.load();
  if (replica.linked) {
    enterApp(false);
    await resume().catch((err) => console.error('resume:', err));
    replica.start();
  } else {
    showWelcome();
  }
  wireGlobal();
  requestAnimationFrame(() => document.body.classList.add('ready'));
}

function buildShell() {
  $('#tabbar').innerHTML = `
    <button data-tab="brain" class="on">${ICON.web}<span>Map</span></button>
    <button data-tab="chats">${ICON.chat}<span>Chats</span></button>
    <button data-tab="agents">${ICON.agents}<span>Agents</span><i class="badge" id="ag-badge" hidden></i></button>
    <button data-tab="notes">${ICON.note}<span>Notes</span></button>
    <button data-tab="you">${ICON.you}<span>You</span><i class="badge" id="you-badge" hidden></i></button>`;
  $$('#tabbar [data-tab]').forEach((b) => b.addEventListener('click', () => { haptic.select(); switchTab(b.dataset.tab, { tapped: true }); }));
}

// ---------------------------------------------------------------- welcome and linking
function showWelcome() {
  document.body.classList.add('welcome');
  const w = $('#welcome');
  w.hidden = false;
  w.innerHTML = `
    <div class="w-hero">
      <div class="w-mark"><img src="${mark}" alt="" /></div>
      <h1>Nexus</h1>
      <p>Your second brain, on your phone.<br/>Everything stays in step with Nexus on your PC.</p>
    </div>
    <div class="w-actions">
      <button class="btn primary big" id="w-scan">${ICON.qr}<span>Scan the code on your PC</span></button>
      <button class="btn glass big" id="w-email">${ICON.mail}<span>Sign in with email</span></button>
      <p class="w-hint">On your PC: <b>Nexus → Settings → Devices &amp; sync → Link a phone</b>.</p>
    </div>`;
  $('#w-scan').onclick = async () => {
    haptic.tap();
    const text = await scanQR();
    if (!text) return;
    const hub = parseLinkUrl(text);
    if (!hub) { toast('That isn’t a Nexus code. Use the one under Link a phone on your PC.', { kind: 'error' }); return; }
    linkFlow(hub, { t: 'pair', code: hub.code });
  };
  $('#w-email').onclick = () => { haptic.tap(); emailSignIn(); };
}

function emailSignIn(prefill = {}) {
  const page = el(`<div class="signin">
    <header class="page-hdr"><button class="icon-btn" data-back>${ICON.back}</button><div class="ph-title"><b>Sign in</b></div><span></span></header>
    <div class="scroller pad">
      <p class="lede">Use the email and password of the Nexus account you made on your PC.</p>
      <label class="field"><span>Email</span><input class="input" id="si-email" type="email" autocomplete="email" inputmode="email" spellcheck="false" value="${esc(prefill.email || '')}" /></label>
      <label class="field"><span>Password</span><input class="input" id="si-pw" type="password" autocomplete="current-password" /></label>
      <div class="field"><span>Your PC</span><div id="si-pcs" class="pc-list"><div class="pc-row finding"><span class="spin"></span><span>Looking for your PC on this Wi-Fi…</span></div></div></div>
      <details class="manual" id="si-manual"><summary>Type its address instead</summary>
        <div class="row2"><input class="input" id="si-addr" placeholder="192.168.0.12" inputmode="decimal" spellcheck="false" /><input class="input port" id="si-port" placeholder="47821" inputmode="numeric" /></div>
        <p class="hint">On your PC: Settings → Devices &amp; sync shows its address.</p></details>
      <p class="form-err" id="si-err"></p>
      <button class="btn primary big wide" id="si-go">Sign in</button>
    </div></div>`);
  const close = pushPage(page);
  $('[data-back]', page).onclick = close;
  let chosen = null;
  const pcs = $('#si-pcs', page);
  const pick = (found) => {
    chosen = found;
    $$('.pc-row', pcs).forEach((r) => r.classList.toggle('on', r.dataset.k === found.k));
  };
  (async () => {
    const found = await discover(2200);
    if (!page.isConnected) return;
    if (!found.length) {
      pcs.innerHTML = `<div class="pc-row none"><span>${isNative ? 'No PC found on this Wi-Fi. Type its address below.' : 'Type your PC’s address below.'}</span></div>`;
      $('#si-manual', page).open = true;
      return;
    }
    const rows = await Promise.all(found.map(async (f) => ({ ...f, fp: await fingerprint(f.k) })));
    pcs.innerHTML = rows.map((f) => `<button class="pc-row" data-k="${esc(f.k)}">${ICON.pc}<span><b>${esc(f.n || 'PC')}</b><small>${esc(f.addr)} · code ${esc(f.fp)}</small></span>${ICON.check}</button>`).join('');
    $$('.pc-row', pcs).forEach((r, i) => r.addEventListener('click', () => { haptic.select(); pick(rows[i]); }));
    pick(rows[0]);
  })();
  const err = (t) => { $('#si-err', page).textContent = t || ''; };
  $('#si-go', page).onclick = async (e) => {
    err('');
    const email = $('#si-email', page).value.trim();
    const password = $('#si-pw', page).value;
    if (!email || !password) return err('Enter your email and password.');
    const addr = $('#si-addr', page).value.trim();
    const port = Number($('#si-port', page).value.trim()) || 47821;
    let hub;
    e.target.disabled = true;
    e.target.textContent = 'Finding your PC…';
    try {
      if (addr) {
        const p = await replica.probe(addr, port);
        const ok = await confirmSheet(`Is this your PC?`, `${p.name} — check that its Devices & sync page shows the code ${p.fingerprint}.`, { ok: 'Yes, sign in' });
        if (!ok) throw new Error('');
        hub = { pub: p.pub, addrs: p.addrs, port: p.port, name: p.name };
      } else if (chosen) {
        hub = { pub: chosen.k, addrs: [chosen.addr], port: chosen.p || 47821, name: chosen.n };
      } else throw new Error('Pick your PC, or type its address.');
      close();
      await linkFlow(hub, { t: 'login', email, password }, { onFail: () => emailSignIn({ email }) });
    } catch (x) {
      err(x.message === 'Failed to fetch' || x.name === 'AbortError' ? 'Can’t reach that address. Is Nexus open on your PC, on the same Wi-Fi?' : x.message);
    } finally { if (e.target.isConnected) { e.target.disabled = false; e.target.textContent = 'Sign in'; } }
  };
}

const LINK_ERRORS = {
  'code-expired': 'That code has expired or was already used. On your PC, press Link a phone again for a fresh one.',
  'wrong-password': 'That email and password don’t match the account on your PC.',
  'slow-down': 'Too many tries. Wait a minute, then try again.',
  unreachable: 'Can’t reach your PC. Make sure Nexus is open there and your phone is on the same Wi-Fi. If Windows asked about Nexus and the network, it needs to be allowed.',
};

/** Link to the PC, then copy the brain over, showing progress. */
async function linkFlow(hub, how, { onFail } = {}) {
  const ov = el(`<div class="linking"><div class="lk-card glass">
      <div class="lk-orb"><span class="spin big"></span></div>
      <b id="lk-title">Linking to ${esc(hub.name || 'your PC')}…</b>
      <p id="lk-sub">Checking it’s really your PC.</p>
      <div class="bar"><i id="lk-bar"></i></div>
    </div></div>`);
  document.body.appendChild(ov);
  requestAnimationFrame(() => ov.classList.add('in'));
  const off = [];
  const end = () => { off.forEach((f) => f()); ov.classList.remove('in'); setTimeout(() => ov.remove(), 300); };
  try {
    await replica.linkTo(hub, how);
  } catch (err) {
    end();
    haptic.warn();
    const why = err.why || (/unreachable|timeout|closed/.test(err.message) ? 'unreachable' : '');
    toast(LINK_ERRORS[why] || `Couldn’t link: ${err.message}`, { kind: 'error', ms: 7000 });
    onFail?.();
    return false;
  }
  haptic.success();
  $('#lk-title', ov).textContent = 'Linked!';
  $('#lk-sub', ov).textContent = 'Copying your brain to this phone…';
  let total = 0;
  off.push(replica.on('progress', (p) => {
    if (!p) return;
    total = Math.max(total, p.got + p.left);
    $('#lk-bar', ov).style.width = `${Math.round((p.got / Math.max(total, 1)) * 100)}%`;
    $('#lk-sub', ov).textContent = `Copying your brain… ${p.left.toLocaleString()} to go`;
  }));
  await new Promise((resolve) => {
    const t = setTimeout(resolve, 60000);
    off.push(replica.on('synced', () => { clearTimeout(t); resolve(); }));
  });
  $('#lk-bar', ov).style.width = '100%';
  await new Promise((r) => setTimeout(r, 380));
  end();
  enterApp(true);
  ensureNotifyPermission();
  const n = replica.view;
  toast(`Your brain is here: ${plural(n.memories.size, 'memory', 'memories')}, ${plural(n.chats.size, 'chat')}, ${plural(n.notes.size, 'note')}.`, { kind: 'gold', ms: 5000 });
  return true;
}

function enterApp(fresh) {
  document.body.classList.remove('welcome');
  $('#welcome').hidden = true;
  $('#welcome').innerHTML = '';
  if (fresh) markMapDirty();
  initMap(() => tab === 'brain' && !document.body.classList.contains('paged'));
  makeGalaxy();
  renderMapTab();
  renderSyncChip();
  initChats();
  initAgents();
  initNotes();
  initYou();
  switchTab('brain');
}

// ---------------------------------------------------------------- tabs
function switchTab(name, { tapped = false } = {}) {
  if (tapped && name === tab) { $(`#tab-${name} .scroller`)?.scrollTo({ top: 0, behavior: 'smooth' }); return; }
  tab = name;
  $$('#tabs .tab').forEach((t) => t.classList.toggle('on', t.dataset.tab === name));
  $$('#tabbar [data-tab]').forEach((b) => b.classList.toggle('on', b.dataset.tab === name));
  document.body.dataset.tab = name;
  updateMapRun();
  app.emitTab?.(name);
}
setTabBack(() => { if (tab === 'brain' && replica.linked && mapBack()) return true; if (tab !== 'brain' && replica.linked) { switchTab('brain'); return true; } return false; });

// ---------------------------------------------------------------- how the link to your PC is doing
function renderSyncChip() {
  const chip = $('#sync-chip');
  if (!chip) return;
  const st = replica.state;
  const pending = replica.pendingCount;
  let cls = 'off', text = 'Offline';
  if (st === 'online') { cls = replica.syncing ? 'busy' : 'on'; text = replica.syncing ? 'Syncing…' : 'Synced'; }
  else if (st === 'connecting') { cls = 'busy'; text = 'Connecting…'; }
  chip.className = `sync-chip ${cls}`;
  $('span', chip).textContent = text;
  // changes waiting for the PC: a small count beside the state
  let n = $('b', chip);
  if (pending && st !== 'online') { if (!n) { n = document.createElement('b'); chip.appendChild(n); } n.textContent = pending; chip.title = `${pending} waiting to sync`; } else n?.remove();
  // the You tab shows a dot when an update is waiting
  const b = $('#you-badge');
  if (b) b.hidden = !app.updateWaiting;
}

function syncSheet() {
  const pc = replica.kv.pc?.name || replica.kv.hub?.name || 'your PC';
  const st = replica.state;
  const addr = replica.link?.lastGood || replica.kv.hub?.lastGood || '';
  const pending = replica.pendingCount;
  const tailscale = /^100\./.test(addr);
  const s = openSheet(`<div class="sheet-head"><b>${st === 'online' ? `Connected to ${esc(pc)}` : st === 'connecting' ? `Connecting to ${esc(pc)}…` : `${esc(pc)} is out of reach`}</b>
      <span>${st === 'online' ? `${tailscale ? 'Through Tailscale' : 'On your Wi-Fi'}${addr ? ` · ${esc(addr)}` : ''}` : replica.kv.syncedAt ? `Last synced ${rel(replica.kv.syncedAt)}` : ''}</span></div>
    <div class="sync-facts">
      <div>${ICON.sync}<span>${pending ? `${plural(pending, 'change')} waiting to go to your PC` : 'Everything on this phone is on your PC'}</span></div>
      ${st !== 'online' ? `<div>${ICON.info}<span>Keep going: notes, memories and chats are all kept here. They go to your PC by themselves when this app is open and can reach it: Nexus open there, and the same Wi-Fi (or Tailscale on both for anywhere).</span></div>` : ''}
    </div>
    <div class="sheet-actions"><button class="btn glass" data-acc>Account &amp; sync</button><button class="btn primary" data-now>${st === 'online' ? 'Sync now' : 'Try now'}</button></div>`);
  $('[data-now]', s.body).onclick = () => { haptic.tap(); replica.kick(); if (replica.online) { replica.link.sync(replica.kv.rev || 0, replica.kv.epoch); replica.flush(); } s.close(); };
  $('[data-acc]', s.body).onclick = () => { s.close(); app.openAccount?.(); };
}

// ---------------------------------------------------------------- an entry from the map, search, a topic…
function openEntry(kind, id) {
  const v = replica.view;
  if (kind === 'chat') { app.openChat(id); return; }
  if (kind === 'note') { app.openNote(id); return; }
  if (kind === 'seed') { seedSheet(id); return; }
  const m = v.memories.get(id);
  if (!m) return;
  const src = (m.sources || []).map((s) => v.chats.get(s)).filter(Boolean)[0];
  const kk = kindKey('memory', m);
  const KIND_ONE = { idea: 'Idea', question: 'Question', fact: 'Fact', decision: 'Decision', plan: 'Plan', dead_end: 'Dead end' };
  const kindLabel = KIND_ONE[kk] || 'Memory';
  const kindColor = (KINDS.find((k) => k.id === kk) || {}).color || '#dcdcd8';
  // the same connections as the lines on the map
  const tied = (app.galaxy?.connectionsOf(m.id).related || []).slice(0, 8);
  const tiedRow = ({ node, why }) => {
    const t = node.kind === 'memory' ? node.item.text : node.item.title || 'Untitled';
    return `<button class="li" data-rel="${esc(node.kind)}" data-id="${esc(node.id)}"><i class="kdot" style="background:${KINDS[node.kindIdx].color}"></i><span class="li-t"><b class="wrap">${esc(trunc(t, 130))}</b><small>${esc(replica.clusterName(node.clusterId))}${why.length ? ` · both mention ${esc(why.join(', '))}` : ''}</small></span></button>`;
  };
  const s = openSheet(`<div class="entry">
      <div class="e-tags"><span class="tag"><i class="kdot" style="background:${kindColor}"></i>${esc(kindLabel)}</span><button class="tag" data-topic>${esc(replica.clusterName(m.clusterId))}</button>${m.pinned ? `<span class="tag">${ICON.pin} every AI</span>` : ''}</div>
      <p class="e-text">${esc(m.text)}</p>
      <div class="e-meta">${src ? `From <button class="link" data-chat="${esc(src.id)}">${esc(trunc(src.title, 44))}</button> · ` : `${esc(label(m.origin))} · `}${rel(m.createdAt)}${m.revisions?.length ? ` · <button class="link" data-hist>${plural(m.revisions.length, 'earlier wording')}</button>` : ''}</div>
      <div class="e-hist" hidden>${(m.revisions || []).slice().reverse().map((r) => `<div><small>${rel(r.at)}</small><p>${esc(r.text)}</p></div>`).join('')}</div>
      ${tied.length ? `<div class="e-rel"><h4>Related</h4><div class="list">${tied.map(tiedRow).join('')}</div></div>` : ''}
      <div class="e-acts">
        <button class="act" data-edit>${ICON.edit}<span>Edit</span></button>
        <button class="act" data-pin>${ICON.pin}<span>${m.pinned ? 'Unpin' : 'Every AI'}</span></button>
        <button class="act" data-ask>${ICON.sparkle}<span>Ask AI</span></button>
        <button class="act danger" data-del>${ICON.trash}<span>Forget</span></button>
      </div></div>`);
  const b = s.body;
  $$('[data-rel]', b).forEach((x) => x.addEventListener('click', () => { haptic.tap(); s.close(); openEntry(x.dataset.rel, x.dataset.id); }));
  $('[data-topic]', b).onclick = () => { s.close(); app.openTopic(m.clusterId); };
  $('[data-chat]', b)?.addEventListener('click', (e) => { s.close(); app.openChat(e.target.dataset.chat); });
  $('[data-hist]', b)?.addEventListener('click', () => { $('.e-hist', b).hidden = !$('.e-hist', b).hidden; });
  $('[data-edit]', b).onclick = async () => {
    const t = await promptSheet('Edit memory', { value: m.text, multiline: true });
    if (t && t !== m.text) { replica.updateMemory(m.id, { text: t }); toast('Memory updated. The old wording is kept in its history.'); }
    s.close();
  };
  $('[data-pin]', b).onclick = () => { haptic.tap(); replica.updateMemory(m.id, { pinned: !m.pinned }); toast(m.pinned ? 'Unpinned' : 'Every AI will see this in every chat'); s.close(); };
  $('[data-ask]', b).onclick = () => { s.close(); app.openChat(null, { draft: `About this memory of mine: “${m.text}”\n\n` }); };
  $('[data-del]', b).onclick = async () => {
    if (await confirmSheet('Forget this memory?', 'No AI will be given it again. This removes it from your PC too.', { ok: 'Forget', danger: true })) { replica.deleteMemory(m.id); s.close(); toast('Forgotten'); }
  };
}

function seedSheet(id) {
  const sd = replica.view.seeds.get(id);
  if (!sd) return;
  const ST = { untested: 'To try', testing: 'Trying', held: 'Worked', dead_end: 'Dead end' };
  const s = openSheet(`<div class="entry">
      <div class="e-tags"><span class="tag">Idea</span><span class="tag st-${esc(sd.status)}">${ST[sd.status] || sd.status}</span></div>
      <p class="e-text">${esc(sd.text)}</p>
      ${sd.why ? `<p class="e-why"><b>Why it came up</b>${esc(sd.why)}</p>` : ''}
      ${sd.firstStep ? `<p class="e-why"><b>First step</b>${esc(sd.firstStep)}</p>` : ''}
      ${sd.outcome ? `<p class="e-why"><b>What happened</b>${esc(sd.outcome)}</p>` : ''}
      <div class="e-acts">
        <button class="act" data-test>${ICON.sparkle}<span>${sd.status === 'testing' && sd.chatId ? 'Open the chat' : 'Try with AI'}</span></button>
        <button class="act" data-wb>${ICON.edit}<span>Save result</span></button>
        <button class="act danger" data-del>${ICON.trash}<span>Discard</span></button>
      </div></div>`);
  $('[data-test]', s.body).onclick = () => {
    s.close();
    if (sd.status === 'testing' && sd.chatId && replica.view.chats.has(sd.chatId)) { app.openChat(sd.chatId); return; }
    replica.updateSeed(sd.id, { status: 'testing' });
    app.openChat(null, {
      draft: `I want to test an idea from my own record: "${sd.text}".${sd.why ? `\nWhy it came up: ${sd.why}` : ''}${sd.firstStep ? `\nSuggested first test: ${sd.firstStep}` : ''}\n\nHelp me run this test properly: exactly what to do, what result would show it holds, and what would show it's a dead end.`,
      onChat: (chatId) => replica.updateSeed(sd.id, { chatId }),
    });
  };
  $('[data-wb]', s.body).onclick = async () => {
    s.close();
    const outcome = await promptSheet('What happened?', { placeholder: 'What you tried and what you found', multiline: true, ok: 'Next' });
    if (outcome == null) return;
    const held = await choose('Did it work?', [{ label: 'It worked', hint: 'Keep it as something that works', value: 'held', icon: ICON.check }, { label: 'Dead end', hint: 'Record it so no one tries it again blindly', value: 'dead', icon: ICON.close }]);
    if (!held) return;
    replica.writeBackSeed(sd.id, outcome, held === 'held');
    haptic.success();
    toast('Saved to your brain', { kind: 'gold' });
  };
  $('[data-del]', s.body).onclick = async () => { if (await confirmSheet('Discard this idea?', 'It’s removed from the loop.', { ok: 'Discard', danger: true })) { replica.deleteSeed(sd.id); s.close(); } };
}

// ---------------------------------------------------------------- search everything (works offline)
let index = null;
let indexAt = -1;
let changeTick = 0;
function searchIndex() {
  if (index && indexAt === changeTick) return index;
  const v = replica.view;
  const docs = [];
  for (const m of v.memories.values()) docs.push({ id: `mem:${m.id}`, text: m.text, boost: 1 + (m.importance || 3) * 0.05 });
  for (const n of v.notes.values()) docs.push({ id: `note:${n.id}`, text: `${n.title} ${n.title} ${plainText(n.body)}`, boost: 1.15 });
  for (const c of v.chats.values()) docs.push({ id: `chat:${c.id}`, text: `${c.title} ${c.title} ${c.summary || ''}`, boost: 1 });
  for (const c of v.clusters.values()) docs.push({ id: `cl:${c.id}`, text: `${c.name} ${c.name} ${c.name} ${c.summary || ''}`, boost: 1.3 });
  index = new BM25(docs);
  indexAt = changeTick;
  return index;
}

function openSearch() {
  const page = el(`<div class="search-page">
    <header class="search-hdr"><button class="icon-btn" data-back>${ICON.back}</button><div class="search-box">${ICON.search}<input id="q" placeholder="Search memories, notes, chats" enterkeyhint="search" autocomplete="off" /></div></header>
    <div class="scroller pad" id="sr"><div class="empty-hint">${ICON.search}<p>Search everything in your brain, even offline.</p></div></div></div>`);
  const close = pushPage(page);
  $('[data-back]', page).onclick = close;
  const input = $('#q', page);
  setTimeout(() => input.focus(), 300);
  let t = null;
  input.addEventListener('input', () => { clearTimeout(t); t = setTimeout(run, 120); });
  function run() {
    const q = input.value.trim();
    const box = $('#sr', page);
    if (!q) { box.innerHTML = `<div class="empty-hint">${ICON.search}<p>Search everything in your brain, even offline.</p></div>`; return; }
    const v = replica.view;
    const hits = searchIndex().search(q, 60);
    const groups = { cl: [], note: [], mem: [], chat: [] };
    for (const h of hits) { const [k, id] = h.id.split(/:(.+)/); groups[k]?.push(id); }
    // titles that contain the words go first even if BM25 ranks them lower
    const ql = q.toLowerCase();
    for (const n of v.notes.values()) if (n.title.toLowerCase().includes(ql) && !groups.note.includes(n.id)) groups.note.unshift(n.id);
    for (const c of v.chats.values()) if (c.title.toLowerCase().includes(ql) && !groups.chat.includes(c.id)) groups.chat.unshift(c.id);
    const total = groups.cl.length + groups.note.length + groups.mem.length + groups.chat.length;
    if (!total) { box.innerHTML = `<div class="empty-hint">${ICON.search}<p>Nothing matches “${esc(q)}”.</p></div>`; return; }
    const ids = [...groups.mem, ...groups.note, ...groups.chat];
    box.innerHTML = `
      ${ids.length ? `<button class="map-btn" id="sr-map">${ICON.web}<span>Show ${plural(ids.length, 'result')} on the map</span></button>` : ''}
      ${groups.cl.length ? `<h3 class="sec">Topics</h3><div class="list">${groups.cl.slice(0, 5).map((id) => { const c = v.clusters.get(id); return c ? `<button class="li" data-cl="${esc(id)}"><span class="li-ic">${ICON.layers}</span><span class="li-t"><b>${esc(c.name)}</b>${c.summary ? `<small>${esc(trunc(plainText(c.summary), 90))}</small>` : ''}</span>${ICON.chevron}</button>` : ''; }).join('')}</div>` : ''}
      ${groups.note.length ? `<h3 class="sec">Notes</h3><div class="list">${groups.note.slice(0, 12).map((id) => { const n = v.notes.get(id); return n ? `<button class="li" data-note="${esc(id)}"><span class="li-ic note">${ICON.note}</span><span class="li-t"><b>${esc(n.title || 'Untitled')}</b><small>${esc(trunc(plainText(n.body), 100))}</small></span></button>` : ''; }).join('')}</div>` : ''}
      ${groups.mem.length ? `<h3 class="sec">Memories</h3><div class="list">${groups.mem.slice(0, 25).map((id) => { const m = v.memories.get(id); return m ? `<button class="li" data-mem="${esc(id)}"><span class="li-ic mem">${ICON.memory}</span><span class="li-t"><b class="wrap">${esc(m.text)}</b><small>${esc(replica.clusterName(m.clusterId))}</small></span></button>` : ''; }).join('')}</div>` : ''}
      ${groups.chat.length ? `<h3 class="sec">Chats</h3><div class="list">${groups.chat.slice(0, 20).map((id) => { const c = v.chats.get(id); return c ? `<button class="li" data-chat="${esc(id)}"><span class="li-ic ${provOf(c.provider || c.source)}">${ICON.chat}</span><span class="li-t"><b>${esc(c.title)}</b><small>${esc(label(c.source))} · ${rel(c.updatedAt)}</small></span></button>` : ''; }).join('')}</div>` : ''}`;
    $('#sr-map', box)?.addEventListener('click', () => { closePage(page); showOnMap(ids, `“${q}”`); });
    $$('[data-cl]', box).forEach((b) => b.onclick = () => app.openTopic(b.dataset.cl));
    $$('[data-note]', box).forEach((b) => b.onclick = () => app.openNote(b.dataset.note));
    $$('[data-mem]', box).forEach((b) => b.onclick = () => openEntry('memory', b.dataset.mem));
    $$('[data-chat]', box).forEach((b) => b.onclick = () => app.openChat(b.dataset.chat));
  }
}

// ---------------------------------------------------------------- the + button
function quickCapture() {
  const s = openSheet(`<div class="sheet-head"><b>New</b></div>
    <div class="qc-grid">
      <button data-q="chat"><span class="qc-ic chat">${ICON.chat}</span><b>Chat</b><small>Ask any of your AIs</small></button>
      <button data-q="note"><span class="qc-ic note">${ICON.note}</span><b>Note</b><small>Write anything</small></button>
      <button data-q="photo"><span class="qc-ic photo">${ICON.camera}</span><b>Photo note</b><small>Snap and keep it</small></button>
      <button data-q="remind"><span class="qc-ic remind">${ICON.bell}</span><b>Reminder</b><small>A note that pings you</small></button>
      <button data-q="mem" class="wide"><span class="qc-ic mem">${ICON.memory}</span><b>Remember something</b><small>A fact every AI will know about you</small></button>
    </div>`);
  $$('[data-q]', s.body).forEach((b) => b.addEventListener('click', async () => {
    haptic.tap();
    const q = b.dataset.q;
    s.close();
    if (q === 'chat') app.openChat(null);
    if (q === 'note') app.newNote({});
    if (q === 'photo') app.newNote({ photo: true });
    if (q === 'remind') app.newNote({ remind: true });
    if (q === 'mem') {
      const text = await promptSheet('Remember', { placeholder: 'e.g. I prefer short, direct answers', multiline: true, ok: 'Remember' });
      if (!text) return;
      replica.addMemory({ text, cluster: 'About me', importance: 4 });
      haptic.success();
      toast('Remembered. Every AI will know this.', { kind: 'gold' });
    }
  }));
}

// ---------------------------------------------------------------- links, shares, the network
async function handleUrl(url) {
  const u = String(url || '');
  if (/^nexus:\/\/link/i.test(u)) {
    const hub = parseLinkUrl(u);
    if (!hub) return;
    if (replica.linked) {
      if (replica.kv.hub?.pub === hub.pub) { toast(`Already linked to ${hub.name}.`); replica.kick(); return; }
      const ok = await confirmSheet(`Switch to ${hub.name}?`, `This phone is linked to ${replica.kv.pc?.name || 'another PC'}. Switching signs it out there and copies the brain from ${hub.name}.`, { ok: 'Switch' });
      if (!ok) return;
    }
    linkFlow(hub, { t: 'pair', code: hub.code });
    return;
  }
  if (!replica.linked) return;
  if (/^nexus:\/\/new\/note/i.test(u)) app.newNote({});
  else if (/^nexus:\/\/new\/chat/i.test(u)) app.openChat(null);
  else if (/^nexus:\/\/new\/photo/i.test(u)) app.newNote({ photo: true });
}

async function handleShared(d) {
  if (!replica.linked) { toast('Link Nexus to your PC first, then share again.'); return; }
  const text = [d.subject, d.text].filter(Boolean).join('\n\n').trim();
  const images = (d.images || []).map((im) => ({ name: im.name || 'image', blob: b64Blob(im.b64, im.mime), mime: im.mime }));
  const what = images.length ? (text ? `${plural(images.length, 'picture')} and text` : plural(images.length, 'picture')) : 'this';
  const pick = await choose(`Save ${what} to Nexus`, [
    { label: 'Save as a note', hint: 'Kept in your notes, on every device', value: 'note', icon: ICON.note },
    { label: 'Ask an AI about it', hint: 'Starts a chat with it attached', value: 'chat', icon: ICON.sparkle },
    ...(text && !images.length ? [{ label: 'Remember it', hint: 'A fact every AI will know', value: 'mem', icon: ICON.memory }] : []),
  ]);
  if (pick === 'note') app.newNote({ title: d.subject || '', body: d.text || '', images });
  if (pick === 'chat') app.openChat(null, { draft: text, images });
  if (pick === 'mem') { replica.addMemory({ text, cluster: 'Reference notes' }); toast('Remembered', { kind: 'gold' }); }
}
function b64Blob(b64, mime) {
  const bin = atob(b64 || '');
  const u8 = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
  return new Blob([u8], { type: mime || 'image/jpeg' });
}

function wireGlobal() {
  replica.on('change', () => {
    changeTick++;
    markMapDirty();
    if (tab === 'brain' && !document.body.classList.contains('paged')) { clearTimeout(wireGlobal.t); wireGlobal.t = setTimeout(updateMapRun, 350); }
    renderSyncChip();
  });
  replica.on('state', (s) => {
    renderSyncChip();
    if (s.reason === 'wrong-key' && !wireGlobal.warned) {
      wireGlobal.warned = true;
      toast('Your PC answered, but its Nexus account has changed. Link this phone again to keep syncing.', {
        kind: 'error', ms: 10000,
        action: { label: 'Link again', run: async () => { if (await confirmSheet('Link again?', 'This phone forgets its copy and links to your PC afresh. Changes not yet synced from here will be lost.', { ok: 'Link again', danger: true })) { await replica.forget(); location.reload(); } } },
      });
    }
  });
  replica.on('outbox', renderSyncChip);
  replica.on('synced', renderSyncChip);
  replica.on('opFailed', ({ op, error }) => toast(`Your PC couldn’t save a change (${op.m.replace(':', ' ')}): ${error}`, { kind: 'error', ms: 6000 }));
  replica.on('opWaiting', ({ error, oldPC }) => {
    if (oldPC && wireGlobal.oldPC) return;
    wireGlobal.oldPC = oldPC;
    toast(oldPC ? 'Restart Nexus on your PC to update it. Until then, what you did here stays safe on this phone.' : `Your PC couldn’t take part of a chat yet (${error}). It stays on this phone and is tried again.`, { kind: 'error', ms: 8000 });
  });
  replica.on('kept', ({ op }) => toast(`That ${op.m.split(':')[0]} changed on your PC after you last saw it, so it wasn’t deleted.`, { ms: 6000 }));
  replica.on('signedOut', async () => {
    await replica.forget();
    toast('This phone was signed out on your PC. Link it again to keep syncing.', { kind: 'error', ms: 7000 });
    location.reload();
  });
  replica.on('ev', (m) => {
    if (m.ch === 'chat:start' && m.d?.recalled?.length && app.galaxy && tab === 'brain') app.galaxy.pulse(m.d.recalled);
  });
  new MutationObserver(updateMapRun).observe(document.body, { attributes: true, attributeFilter: ['class'] });
  onResume(() => { replica.kick(); updateMapRun(); });
  onPause(() => app.galaxy?.suspend(true));
  onNetwork(() => replica.kick());
  onUrl(handleUrl);
  onShared(handleShared);
  onReminderTap((id) => app.openNote(id));
  deviceInfo();
}

Object.assign(app, { openEntry, openSearch, syncSheet, showOnMap, switchTab, quickCapture, renderSyncChip, setQuality });
function setQuality(q) {
  setPref('quality', q);
  toast('Restarting the map with the new quality…');
  setTimeout(() => location.reload(), 600);
}

boot().catch((err) => {
  console.error(err);
  document.body.innerHTML = `<div class="fatal"><b>Nexus couldn’t start</b><p>${esc(err.message || err)}</p></div>`;
});
