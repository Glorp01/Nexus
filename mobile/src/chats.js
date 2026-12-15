// Chats: the list of every conversation (yours in Nexus, imported, and recorded from your tools),
// and the chat screen, where replies from your AIs (running on your PC, or answering this phone
// directly when the PC is off: offline.js) stream in as they're written.
import { replica, newId } from './replica.js';
import * as offline from './offline.js';
import { app } from './ctx.js';
import {
  $, $$, esc, el, md, rel, trunc, label, provOf, ICON, toast, pushPage, closePage, choose, confirmSheet, promptSheet,
  collapseOnScroll, lazyList, dayGroup, plural, onLongPress, swipeRow, hydrateImages, openLightbox, prepImage, pickImages, whenText,
} from './ui.js';
import { haptic, prefs, setPref, copyText, share, hideKeyboard } from './native.js';
import { modelButton, openModels } from './models.js';

const FILTERS = [
  { id: 'all', label: 'All' },
  { id: 'nexus', label: 'In Nexus', test: (c) => c.source === 'nexus' },
  { id: 'claude', label: 'Claude', test: (c) => provOf(c.provider || c.source) === 'claude' },
  { id: 'openai', label: 'ChatGPT', test: (c) => provOf(c.provider || c.source) === 'openai' },
  { id: 'gemini', label: 'Gemini', test: (c) => provOf(c.provider || c.source) === 'gemini' },
  { id: 'imported', label: 'Imported', test: (c) => !!c.importedFrom },
];
let filter = 'all';
let query = '';
let stopList = null;
let listDirty = true;

export function initChats() {
  const t = $('#tab-chats');
  t.innerHTML = `<div class="scroller" id="chats-scroll">
      <header class="hdr"><h1>Chats</h1><div class="hdr-acts"><button class="icon-btn" id="chat-new" aria-label="New chat">${ICON.edit}</button></div></header>
      <div class="search-field">${ICON.search}<input id="chat-q" placeholder="Search chats" enterkeyhint="search" autocomplete="off" /></div>
      <div class="chips" id="chat-filters">${FILTERS.map((f) => `<button data-f="${f.id}" class="${f.id === filter ? 'on' : ''}">${f.label}</button>`).join('')}</div>
      <div id="chat-list" class="rows"></div>
    </div>`;
  collapseOnScroll($('#chats-scroll'), $('#tab-chats .hdr'));
  $('#chat-new').onclick = () => { haptic.tap(); openChat(null); };
  $('#chat-q').addEventListener('input', (e) => { query = e.target.value.trim().toLowerCase(); renderList(); });
  $$('#chat-filters button').forEach((b) => b.addEventListener('click', () => {
    haptic.select();
    filter = b.dataset.f;
    $$('#chat-filters button').forEach((x) => x.classList.toggle('on', x === b));
    renderList();
  }));
  replica.on('change', () => { listDirty = true; if (document.body.dataset.tab === 'chats') renderListSoon(); });
  const prev = app.emitTab;
  app.emitTab = (name) => { prev?.(name); if (name === 'chats' && listDirty) renderList(); };
  renderList();
}

function renderListSoon() { clearTimeout(renderListSoon.t); renderListSoon.t = setTimeout(renderList, 250); }

function renderList() {
  listDirty = false;
  const box = $('#chat-list');
  if (!box) return;
  const f = FILTERS.find((x) => x.id === filter);
  let list = [...replica.view.chats.values()];
  if (f.test) list = list.filter(f.test);
  if (query) list = list.filter((c) => `${c.title} ${c.summary || ''}`.toLowerCase().includes(query));
  list.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  stopList?.();
  if (!list.length) {
    box.innerHTML = `<div class="empty-hint">${ICON.chat}<p>${query ? `No chats match “${esc(query)}”.` : replica.view.chats.size ? 'No chats here yet.' : 'No chats yet. Start one with the pencil, or the + button.'}</p></div>`;
    return;
  }
  // date headers go in as their own rows
  const rows = [];
  let last = '';
  for (const c of list) {
    const g = dayGroup(c.updatedAt || c.createdAt || 0);
    if (g !== last) { rows.push({ head: g }); last = g; }
    rows.push(c);
  }
  stopList = lazyList(box, rows, (r) => (r.head ? el(`<h3 class="sec">${esc(r.head)}</h3>`) : chatRow(r)), { scroller: $('#chats-scroll'), step: 50 });
}

function chatRow(c) {
  const p = provOf(c.provider || c.source) || (c.provider === 'all' ? 'all' : 'nexus');
  const sub = c.summary ? plainSummary(c.summary) : `${label(c.source)}${c.messageCount ? ` · ${plural(c.messageCount, 'message')}` : ''}`;
  const row = el(`<div class="row-wrap"><button class="chat-row" data-id="${esc(c.id)}">
      <span class="av ${p}">${p === 'all' ? ICON.sparkle : ICON.chat}</span>
      <span class="cr-main"><span class="cr-top"><b>${esc(c.title || 'Untitled')}</b><time>${rel(c.updatedAt)}</time></span><span class="cr-sub">${esc(trunc(sub, 120))}</span></span>
    </button></div>`);
  const btn = row.firstElementChild;
  btn.addEventListener('click', () => { haptic.tap(); openChat(c.id); });
  onLongPress(btn, () => chatMenu(c.id));
  swipeRow(row, { onAction: () => deleteChat(c.id) });
  return row;
}
const plainSummary = (s) => String(s).replace(/[#*_`>]+/g, '').replace(/\s+/g, ' ').trim();

async function chatMenu(id) {
  const c = replica.view.chats.get(id);
  if (!c) return;
  const pick = await choose(trunc(c.title, 60), [
    { label: 'Rename', value: 'rename', icon: ICON.edit },
    { label: 'Turn into memories', hint: 'Your distiller AI reads it and files what matters', value: 'distill', icon: ICON.sparkle },
    { label: 'Show on the map', value: 'map', icon: ICON.web },
    { label: 'Delete', value: 'delete', icon: ICON.trash, danger: true },
  ]);
  if (pick === 'rename') {
    const t = await promptSheet('Rename chat', { value: c.title });
    if (t) replica.renameChat(id, t);
  }
  if (pick === 'distill') distill(id);
  if (pick === 'map') app.showOnMap([id], trunc(c.title, 40));
  if (pick === 'delete') deleteChat(id);
}

async function distill(id) {
  if (!replica.online) {
    if (!offline.keyed().length) {
      replica.op('chat:queueDistill', { id });
      toast('Your PC will do it when it’s back.');
      return;
    }
    toast('Reading the chat for memories…');
    try {
      const n = await offline.makeMemories(id);
      haptic.success();
      toast(n ? plural(n, 'new memory', 'new memories') : 'Nothing new to remember there.', { kind: 'gold' });
    } catch (err) { toast(`Couldn’t distill: ${err.message}`, { kind: 'error' }); }
    return;
  }
  toast('Reading the chat for memories…');
  try {
    const r = await replica.rpc('chat:distill', { id }, { timeout: 5 * 60 * 1000 });
    if (!r?.ok) throw new Error(r?.error || 'it didn’t work');
    haptic.success();
    toast(`${plural(r.added?.length || 0, 'new memory', 'new memories')}, ${r.updated?.length || 0} updated`, { kind: 'gold' });
  } catch (err) { toast(`Couldn’t distill: ${err.message}`, { kind: 'error' }); }
}

function deleteChat(id) {
  const c = replica.view.chats.get(id);
  const op = replica.deleteChat(id);
  toast(`Deleted “${trunc(c?.title || 'chat', 32)}”`, { action: { label: 'Undo', run: async () => { if (await replica.cancel(await op)) toast('Restored'); } } });
}

// ---------------------------------------------------------------- one chat
const open = new Map(); // chatId -> page state (so a chat is never open twice)

export function openChat(chatId, opts = {}) {
  if (chatId && open.has(chatId)) return;
  const st = { chatId, streaming: false, attach: [], provider: null, streamEl: null, streamText: '', shown: 60, msgs: [], opts, remote: null };
  const c = chatId ? replica.view.chats.get(chatId) : null;
  const page = el(`<div class="chat-page">
      <header class="page-hdr"><button class="icon-btn" data-back>${ICON.back}</button>
        <div class="ph-title"><b id="ct-title">${esc(c?.title || 'New chat')}</b><small id="ct-sub"></small></div>
        <button class="icon-btn" data-more>${ICON.more}</button></header>
      <div class="msgs scroller" id="msgs"></div>
      <footer class="composer">
        <button class="offline-note" hidden>${ICON.offline}<span></span></button>
        <div class="prov-row" id="prov-row"></div>
        <div class="att-row" hidden></div>
        <div class="comp">
          <button class="icon-btn att" aria-label="Add a picture">${ICON.image}</button>
          <textarea rows="1" placeholder="Message" enterkeyhint="send"></textarea>
          <button class="send" aria-label="Send">${ICON.send}</button>
        </div>
      </footer>
    </div>`);
  const msgsEl = $('#msgs', page);
  const ta = $('textarea', page);
  const sendBtn = $('.send', page);
  const offs = [];
  const close = pushPage(page, {
    onClose: () => {
      offs.forEach((f) => f());
      if (st.chatId) open.delete(st.chatId);
      for (const a of st.attach) URL.revokeObjectURL(a.url);
      // talked here with the PC off: file it into memories now, if that's how you set it up
      if (st.answeredHere && !st.streaming && !replica.online && offline.makesMemories()) offline.makeMemories(st.chatId).catch((err) => console.warn('memories:', err.message));
    },
  });
  if (chatId) open.set(chatId, st);
  $('[data-back]', page).onclick = () => { hideKeyboard(); close(); };
  $('[data-more]', page).onclick = () => { if (st.chatId) chatMenu(st.chatId); };

  // ---- header and AI picker
  const updateHeader = () => {
    const cc = st.chatId ? replica.view.chats.get(st.chatId) : null;
    if (st.chatId && !cc && !st.streaming && !st.isNew) { close(); return; }
    $('#ct-title', page).textContent = cc?.title || 'New chat';
    $('#ct-sub', page).textContent = cc ? `${label(cc.source)}${cc.messageCount ? ` · ${plural(cc.messageCount, 'message')}` : ''}` : 'Every AI shares your memory';
  };
  const ai = () => replica.view.meta.ai || { providers: {} };
  const readyList = () => offline.available().filter((p) => p !== 'all');
  const pickDefault = () => {
    const ready = readyList();
    const chatProv = c && provOf(c.provider);
    const want = [st.provider, chatProv, prefs.provider, ai().defaultProvider, ...ready].find((p) => offline.available().includes(p));
    st.provider = want || ready[0] || 'claude';
  };
  const renderProviders = () => {
    pickDefault();
    const ready = readyList();
    const row = $('#prov-row', page);
    if (!Object.keys(ai().providers).length && !ready.length) { row.innerHTML = ''; return; }
    const opts = [...['claude', 'openai', 'gemini'].map((p) => ({ id: p, ok: ready.includes(p), label: label(p) })), { id: 'all', ok: offline.available().includes('all'), label: 'All' }];
    row.innerHTML = opts.map((o) => `<button class="pchip ${o.id} ${st.provider === o.id ? 'on' : ''}" data-p="${o.id}" ${o.ok ? '' : 'disabled'}><i></i>${o.label}</button>`).join('') + (offline.available().includes(st.provider) ? modelButton(st.provider) : '');
    $('[data-model]', row)?.addEventListener('click', () => { haptic.tap(); hideKeyboard(); openModels(st.provider); });
    $$('.pchip', row).forEach((b) => b.addEventListener('click', () => {
      haptic.select();
      st.provider = b.dataset.p;
      setPref('provider', st.provider);
      renderProviders();
      renderOnline();
    }));
    ta.placeholder = st.provider === 'all' ? 'Ask all your AIs' : `Message ${label(st.provider)}`;
  };
  const pcName = () => replica.kv.pc?.name || 'your PC';
  const renderOnline = () => {
    const off = !replica.online;
    const note = $('.offline-note', page);
    note.hidden = !off;
    if (off) {
      const how = offline.route(st.provider);
      $('span', note).textContent = how === 'phone' ? `${pcName()} is away. ${label(st.provider)} answers on this phone with your API key.`
        : st.provider !== 'all' && offline.phoneKey(st.provider) ? 'No internet. Your question is kept, and your PC answers when it’s back.'
          : `${pcName()} is away. Send anyway: it answers when it’s back.${st.provider === 'all' ? '' : ' Tap to get answers now.'}`;
      note.onclick = how === 'later' && st.provider !== 'all' && !offline.phoneKey(st.provider) ? () => { haptic.tap(); hideKeyboard(); app.openPhoneAI(); } : null;
    }
    updateSend();
  };
  function updateSend() {
    sendBtn.classList.toggle('stop', st.streaming);
    sendBtn.innerHTML = st.streaming ? ICON.stop : ICON.send;
    sendBtn.disabled = !st.streaming && (!ta.value.trim() && !st.attach.length);
  }

  // ---- messages
  const render = async (keepScroll = false) => {
    const msgs = st.chatId ? await replica.messages(st.chatId).catch(() => null) : [];
    if (msgs == null) {
      msgsEl.innerHTML = `<div class="empty-hint">${ICON.offline}<p>This conversation isn’t on your phone yet. It will be once your PC is reachable.</p></div>`;
      return;
    }
    st.msgs = msgs;
    const atBottom = msgsEl.scrollHeight - msgsEl.scrollTop - msgsEl.clientHeight < 140;
    if (!msgs.length && !st.chatId) { msgsEl.innerHTML = emptyChat(); wireEmpty(); return; }
    const from = Math.max(0, msgs.length - st.shown);
    msgsEl.innerHTML = `${from > 0 ? `<button class="earlier" data-earlier>Show ${Math.min(from, 60)} earlier</button>` : ''}${msgs.slice(from).map(msgHTML).join('')}`;
    hydrateImages(msgsEl, (f) => replica.imageUrl(f));
    $$('img[data-file]', msgsEl).forEach((img) => { if (!img.src) replica.imageUrl(img.dataset.file).then((u) => { if (u) img.src = u; }); });
    if (!keepScroll || atBottom) msgsEl.scrollTop = msgsEl.scrollHeight;
  };
  msgsEl.addEventListener('click', (e) => {
    const earlier = e.target.closest('[data-earlier]');
    if (earlier) { const h = msgsEl.scrollHeight; st.shown += 60; render(true).then(() => { msgsEl.scrollTop = msgsEl.scrollHeight - h; }); return; }
    const img = e.target.closest('.msg-imgs img, .md img');
    if (img?.src) { openLightbox(img.src, img.alt); return; }
    const note = e.target.closest('[data-note]');
    if (note) { haptic.tap(); app.openNote(note.dataset.note); return; }
    const undo = e.target.closest('[data-undo]');
    if (undo) { undoAction(undo.dataset.undo, undo); return; }
    const alt = e.target.closest('[data-alts]');
    if (alt) alt.nextElementSibling.hidden = !alt.nextElementSibling.hidden;
  });
  onLongPress(msgsEl, (target) => {
    const m = target.closest?.('.msg');
    if (!m || !m.dataset.id) return;
    const msg = st.msgs.find((x) => x.id === m.dataset.id);
    if (msg) messageMenu(msg);
  });

  function emptyChat() {
    const ready = readyList();
    return `<div class="chat-empty">
      <div class="ce-orb">${ICON.sparkle}</div>
      <b>Ask anything</b>
      <p>${ready.length ? 'Claude, ChatGPT and Gemini share one memory: whichever you ask knows what you told the others.' : 'Set up an AI on your PC first (Settings → AI providers there), or add an API key under You → Settings.'}</p>
      <div class="ce-sugg">${['What do you know about me?', 'What did I decide recently?', 'Remind me tomorrow at 9 to ', 'Summarize what I worked on this week'].map((s) => `<button data-sugg="${esc(s)}">${esc(s.trim())}${s.endsWith(' ') ? '…' : ''}</button>`).join('')}</div>
    </div>`;
  }
  function wireEmpty() {
    $$('[data-sugg]', msgsEl).forEach((b) => b.addEventListener('click', () => { haptic.tap(); ta.value = b.dataset.sugg; autosize(); ta.focus(); updateSend(); }));
  }

  // ---- composing
  function autosize() { ta.style.height = 'auto'; ta.style.height = `${Math.min(ta.scrollHeight, 168)}px`; }
  ta.addEventListener('input', () => { autosize(); updateSend(); });
  ta.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && matchMedia('(pointer: fine)').matches) { e.preventDefault(); send(); } });
  sendBtn.addEventListener('click', () => { haptic.press(); send(); });
  const renderAttach = () => {
    const row = $('.att-row', page);
    row.hidden = !st.attach.length;
    row.innerHTML = st.attach.map((a, i) => `<div class="att"><img src="${a.url}" alt="" /><button data-rm="${i}">${ICON.close}</button></div>`).join('');
    $$('[data-rm]', row).forEach((b) => b.addEventListener('click', () => { const [a] = st.attach.splice(+b.dataset.rm, 1); URL.revokeObjectURL(a.url); renderAttach(); updateSend(); }));
  };
  const addFiles = async (files) => {
    for (const f of files.slice(0, 10 - st.attach.length)) {
      try { const p = await prepImage(f); st.attach.push({ ...p, url: URL.createObjectURL(p.blob) }); } catch (err) { toast(err.message, { kind: 'error' }); }
    }
    renderAttach();
    updateSend();
  };
  $('.att', page).addEventListener('click', async () => {
    haptic.tap();
    const how = await choose('Add a picture', [{ label: 'Photo library', value: 'lib', icon: ICON.image }, { label: 'Take a photo', value: 'cam', icon: ICON.camera }]);
    if (!how) return;
    addFiles(await pickImages({ multiple: how === 'lib', camera: how === 'cam' }));
  });

  async function send() {
    if (st.streaming) {
      if (st.where === 'phone') offline.stop(st.chatId);
      else if (st.chatId && replica.online) replica.rpc('chat:stop', { id: st.chatId }).catch(() => {});
      return;
    }
    const text = ta.value.trim();
    if (!text && !st.attach.length) return;
    if (!readyList().length) { toast('Set up an AI on your PC first (Settings → AI providers), or add an API key under You → Settings.', { kind: 'error' }); return; }
    const imgs = st.attach;
    st.attach = [];
    renderAttach();
    ta.value = '';
    autosize();
    const isNew = !st.chatId;
    if (isNew) { msgsEl.innerHTML = ''; st.chatId = newId('ch'); st.isNew = true; open.set(st.chatId, st); }
    const provider = st.provider;
    const q = offline.question(text, imgs);
    msgsEl.insertAdjacentHTML('beforeend', msgHTML({ id: q.id, role: 'user', content: text, images: imgs.map((a) => ({ url: a.url, name: a.name })) }));
    st.streamEl = el(provider === 'all' ? allPendingHTML(readyList()) : `<div class="msg ai"><div class="who"><span class="dot ${provider}"></span><b>${esc(label(provider))}</b><span></span></div><div class="md"><span class="thinking"><i></i><i></i><i></i></span></div></div>`);
    msgsEl.appendChild(st.streamEl);
    msgsEl.scrollTop = msgsEl.scrollHeight;
    st.streamText = '';
    st.streaming = true;
    st.where = null;
    updateSend();
    let r;
    try {
      r = await offline.ask({
        chatId: st.chatId, isNew, q, provider,
        onStart: (where) => {
          st.where = where;
          const via = $('.who span:last-child', st.streamEl);
          if (provider !== 'all' && via) via.textContent = where === 'phone' ? 'on this phone' : ai().providers[provider]?.via || '';
        },
        onText: (t) => { st.streamText += t; drawStream(() => st.streamEl); },
      });
    } catch (err) { r = { ok: false, error: err.message }; }
    if (isNew && (r?.ok || r?.later || r?.chatId || st.where === 'phone')) st.opts.onChat?.(st.chatId);
    if (r?.ok && st.where === 'phone') st.answeredHere = true;
    const from = st.where;
    st.streaming = false;
    st.isNew = false;
    st.where = null;
    st.msgs = [...st.msgs, q, ...(r?.message ? [r.message] : [])];
    if (r?.ok && r.message) {
      st.streamEl.replaceWith(el(msgHTML(r.message)));
      haptic.tap();
      if (r.message.notes?.length) toast(r.message.notes.length === 1 ? `Saved a note: ${r.message.notes[0].title}` : `${r.message.notes.length} notes saved`, { kind: 'gold', action: { label: 'Open', run: () => app.openNote(r.message.notes[0].id) } });
    } else if (r?.later || from === 'phone') {
      // it's in the chat already: draw it from there, as waiting (or with the part that was answered)
      st.streamEl = null;
      await render(true);
      if (r.error && !r.message) { msgsEl.insertAdjacentHTML('beforeend', `<div class="err">${esc(r.error)}${r.later ? ' Your question is kept, and your PC answers when it’s back.' : ''}</div>`); haptic.warn(); } else haptic.tap();
      if (r.why === 'dropped') toast('The connection to your PC dropped. The answer shows up here once you’re back in touch.', { ms: 5000 });
    } else {
      $('.thinking', st.streamEl)?.remove();
      st.streamEl.insertAdjacentHTML('beforeend', `<div class="err">${esc(r?.error || 'No answer')}</div>`);
      if (!r?.chatId) { // it never started: give back what was typed
        if (isNew) { open.delete(st.chatId); st.chatId = null; }
        st.msgs = st.msgs.filter((m) => m !== q);
        if (!ta.value) { ta.value = text; autosize(); }
        st.attach = imgs;
        renderAttach();
      }
      haptic.warn();
    }
    if (st.attach !== imgs) for (const a of imgs) setTimeout(() => URL.revokeObjectURL(a.url), 30000);
    st.streamEl = null;
    updateSend();
    updateHeader();
    msgsEl.scrollTop = msgsEl.scrollHeight;
  }

  // ---- live: replies streaming in, turns started on your PC, synced messages
  let drawPending = false;
  const drawStream = (target) => {
    if (drawPending) return;
    drawPending = true;
    requestAnimationFrame(() => {
      drawPending = false;
      const node = target();
      if (!node) return;
      const near = msgsEl.scrollHeight - msgsEl.scrollTop - msgsEl.clientHeight < 140;
      const mdEl = $('.md', node);
      if (mdEl) mdEl.innerHTML = md(hideBlocks(node === st.streamEl ? st.streamText : st.remote?.text || ''));
      if (near) msgsEl.scrollTop = msgsEl.scrollHeight;
    });
  };
  offs.push(replica.on('ev', ({ ch, d }) => {
    if (!d || d.chatId !== st.chatId) return;
    if (ch === 'chat:delta') {
      if (st.streaming && st.streamEl) { st.streamText += d.text; drawStream(() => st.streamEl); }
      else if (st.remote) { st.remote.text += d.text; drawStream(() => st.remote.el); }
    } else if (ch === 'chat:start' && !st.streaming && d.userMessage) {
      // someone typed on your PC (or another device) in this chat, or your PC is getting to a question you left: follow along
      if (!d.resumed && !st.msgs.some((m) => m.id === d.userMessage.id)) msgsEl.insertAdjacentHTML('beforeend', msgHTML(d.userMessage));
      $(`.msg[data-id="${d.userMessage.id}"] .waiting`, msgsEl)?.remove();
      const p = d.provider === 'all' ? 'all' : d.provider;
      st.remote = { text: '', el: el(`<div class="msg ai"><div class="who"><span class="dot ${esc(p)}"></span><b>${p === 'all' ? 'All AIs' : esc(label(p))}</b></div><div class="md"><span class="thinking"><i></i><i></i><i></i></span></div></div>`) };
      msgsEl.appendChild(st.remote.el);
      msgsEl.scrollTop = msgsEl.scrollHeight;
    } else if (ch === 'chat:all' && st.streamEl?.classList.contains('all-pending')) {
      if (d.state === 'judging') { $('.judge', st.streamEl)?.removeAttribute('hidden'); return; }
      const rowEl = $(`.cand[data-p="${d.provider}"] .st`, st.streamEl);
      if (!rowEl) return;
      rowEl.classList.remove('thinking-text');
      if (d.state === 'done') { rowEl.textContent = `answered · ${(d.ms / 1000).toFixed(1)}s`; rowEl.classList.add('ok'); }
      if (d.state === 'failed') { rowEl.textContent = `skipped`; rowEl.classList.add('off'); }
    }
  }));
  offs.push(replica.on('msgs', (ids) => { if (st.chatId && ids.includes(st.chatId) && !st.streaming) { st.remote = null; render(true); } }));
  offs.push(replica.on('change', () => { updateHeader(); renderProviders(); renderOnline(); }));
  offs.push(replica.on('state', renderOnline));

  // ---- start
  updateHeader();
  renderProviders();
  renderOnline();
  render();
  if (opts.draft) { ta.value = opts.draft; autosize(); updateSend(); }
  if (opts.images?.length) addFiles(opts.images.map((im) => new File([im.blob], im.name || 'image.jpg', { type: im.blob.type || im.mime || 'image/jpeg' })));
  if (!chatId) setTimeout(() => ta.focus(), 380);
}

// ---------------------------------------------------------------- one message
const hideBlocks = (t) => String(t || '').replace(/<nexus-(note|action)>[\s\S]*?(<\/nexus-\1>|$)/g, '');

function msgHTML(m) {
  if (m.role === 'user') {
    const pics = (m.images || []).map((im) => (im.url ? `<img src="${esc(im.url)}" alt="${esc(im.name || '')}" />` : `<img data-file="${esc(im.file)}" alt="${esc(im.name || '')}" />`)).join('');
    return `<div class="msg user" data-id="${esc(m.id)}">${pics ? `<div class="msg-imgs n${Math.min(m.images.length, 3)}">${pics}</div>` : ''}${m.content ? `<div class="bubble">${esc(m.content)}</div>` : ''}${m.from && !m.waiting ? `<div class="from">${ICON.phone}<span>${esc(m.from)}</span></div>` : ''}${m.waiting ? `<div class="from waiting">${ICON.clock}<span>${m.waiting === 'all' ? 'All your AIs answer' : `${esc(label(m.waiting))} answers`} when your PC is back</span></div>` : ''}</div>`;
  }
  const p = m.provider || 'nexus';
  const a = m.all;
  const acts = (m.actions || []).map((x) => `<span class="act-chip ${x.ok ? '' : 'bad'} ${x.undone ? 'undone' : ''}"><i></i>${esc(x.label || x.do)}${x.undoId && !x.undone ? `<button data-undo="${esc(x.undoId)}">Undo</button>` : ''}</span>`).join('');
  const notes = (m.notes || []).map((n) => `<button class="note-chip" data-note="${esc(n.id)}">${ICON.note}<span>Saved note: ${esc(n.title)}${n.remindAt ? ` · ${esc(whenText(n.remindAt))}` : ''}</span></button>`).join('');
  const alts = a?.alternatives?.length
    ? `<button class="alts-btn" data-alts>See the other ${a.alternatives.length === 1 ? 'answer' : `${a.alternatives.length} answers`}</button><div class="alts" hidden>${a.alternatives.map((x) => `<div class="alt"><div class="who"><span class="dot ${esc(x.provider)}"></span><b>${esc(label(x.provider))}</b></div><div class="md">${md(x.content)}</div></div>`).join('')}</div>`
    : '';
  return `<div class="msg ai" data-id="${esc(m.id)}">
    <div class="who"><span class="dot ${esc(provOf(p) || p)}"></span><b>${esc(label(p))}</b>${m.model ? `<span>${esc(m.model)}</span>` : ''}${/phone/.test(m.via || '') ? '<span>on phone</span>' : ''}${a ? `<span class="tag gold">best of ${a.candidates.filter((x) => x.ok).length}</span>` : ''}</div>
    ${acts ? `<div class="act-chips">${acts}</div>` : ''}
    <div class="md">${md(m.content)}</div>
    ${a?.reason ? `<div class="pick">${esc(a.reason)}</div>` : ''}${alts}
    ${notes ? `<div class="note-chips">${notes}</div>` : ''}
    ${m.note ? `<div class="err soft">${esc(m.note)}</div>` : ''}
  </div>`;
}

function allPendingHTML(list) {
  return `<div class="msg ai all-pending"><div class="who"><span class="dot all"></span><b>All AIs</b><span>asking ${list.length}…</span></div>
    <div class="board">${list.map((p) => `<div class="cand" data-p="${p}"><span class="dot ${p}"></span><b>${esc(label(p))}</b><span class="st thinking-text">thinking…</span></div>`).join('')}</div>
    <div class="judge" hidden><span class="thinking"><i></i><i></i><i></i></span><span>Comparing the answers…</span></div></div>`;
}

async function messageMenu(m) {
  const text = m.content || '';
  const pick = await choose(null, [
    { label: 'Copy', value: 'copy', icon: ICON.copy },
    { label: 'Share', value: 'share', icon: ICON.share },
    ...(m.role === 'assistant' ? [{ label: 'Save as note', value: 'note', icon: ICON.note }] : []),
    { label: 'Remember this', hint: 'As a memory every AI gets', value: 'mem', icon: ICON.memory },
  ]);
  if (pick === 'copy') { await copyText(text); toast('Copied'); }
  if (pick === 'share') share({ title: 'From Nexus', text });
  if (pick === 'note') { const title = trunc(text.replace(/[#*_`>]/g, '').split('\n').find((l) => l.trim()) || 'From a chat', 60); app.newNote({ title, body: text, open: false }); toast('Saved to your notes', { kind: 'gold' }); }
  if (pick === 'mem') {
    const t = await promptSheet('Remember', { value: trunc(text, 400), multiline: true, ok: 'Remember' });
    if (t) { replica.addMemory({ text: t }); toast('Remembered', { kind: 'gold' }); }
  }
}

async function undoAction(id, btn) {
  if (!replica.online) { toast('Undo needs your PC.'); return; }
  btn.disabled = true;
  try {
    const r = await replica.rpc('action:undo', { id });
    if (!r?.ok) throw new Error(r?.error || 'it can’t be undone any more');
    btn.closest('.act-chip')?.classList.add('undone');
    btn.remove();
    toast('Undone');
  } catch (err) { btn.disabled = false; toast(`Couldn’t undo: ${err.message}`, { kind: 'error' }); }
}

app.openChat = openChat;
