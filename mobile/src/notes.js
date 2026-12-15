// Notes: everything you write in Nexus, on every device. Edits save as you type and sync to your PC
// (and on to your other devices); offline, they wait on the phone and go when it can reach the PC.
import { replica } from './replica.js';
import { app } from './ctx.js';
import {
  $, $$, esc, el, md, rel, trunc, ICON, toast, pushPage, choose, confirmSheet, promptSheet, openSheet, collapseOnScroll, lazyList,
  plural, onLongPress, swipeRow, hydrateImages, openLightbox, prepImage, pickImages, whenText, plainText, NOTE_IMG_RE,
} from './ui.js';
import { haptic, share, copyText, hideKeyboard, ensureNotifyPermission } from './native.js';

let query = '';
let stopList = null;
let dirty = true;

export function initNotes() {
  $('#tab-notes').innerHTML = `<div class="scroller" id="notes-scroll">
      <header class="hdr"><h1>Notes</h1><div class="hdr-acts"><button class="icon-btn" id="note-new" aria-label="New note">${ICON.plus}</button></div></header>
      <div class="search-field">${ICON.search}<input id="note-q" placeholder="Search notes" enterkeyhint="search" autocomplete="off" /></div>
      <div id="note-list"></div>
    </div>`;
  collapseOnScroll($('#notes-scroll'), $('#tab-notes .hdr'));
  $('#note-new').onclick = () => { haptic.tap(); newNote({}); };
  $('#note-q').addEventListener('input', (e) => { query = e.target.value.trim().toLowerCase(); renderList(); });
  replica.on('change', () => { dirty = true; if (document.body.dataset.tab === 'notes') { clearTimeout(initNotes.t); initNotes.t = setTimeout(renderList, 250); } });
  const prev = app.emitTab;
  app.emitTab = (name) => { prev?.(name); if (name === 'notes' && dirty) renderList(); };
  renderList();
}

function renderList() {
  dirty = false;
  const box = $('#note-list');
  if (!box) return;
  let list = [...replica.view.notes.values()];
  if (query) list = list.filter((n) => `${n.title} ${plainText(n.body)}`.toLowerCase().includes(query));
  list.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  stopList?.();
  if (!list.length) {
    box.innerHTML = `<div class="empty-hint">${ICON.note}<p>${query ? `No notes match “${esc(query)}”.` : 'No notes yet. Tap + to write one. Pin a note to give it to every AI.'}</p></div>`;
    return;
  }
  const now = Date.now();
  const pinned = list.filter((n) => n.pinned);
  const soon = list.filter((n) => !n.pinned && n.remindAt && n.remindAt > now && !n.remindedAt).sort((a, b) => a.remindAt - b.remindAt);
  const rest = list.filter((n) => !pinned.includes(n) && !soon.includes(n));
  const rows = [
    ...(pinned.length ? [{ head: 'Given to every AI' }, ...pinned] : []),
    ...(soon.length ? [{ head: 'Reminders' }, ...soon] : []),
    ...(rest.length && (pinned.length || soon.length) ? [{ head: 'Notes' }] : []), ...rest,
  ];
  stopList = lazyList(box, rows, (r) => (r.head ? el(`<h3 class="sec">${esc(r.head)}</h3>`) : noteCard(r)), { scroller: $('#notes-scroll'), step: 40 });
}

function noteCard(n) {
  const imgs = [...String(n.body || '').matchAll(NOTE_IMG_RE)].map((m) => m[2]);
  const preview = plainText(n.body);
  const row = el(`<div class="row-wrap"><button class="note-card ${n.pending ? 'pending' : ''}" data-id="${esc(n.id)}">
      <span class="nc-main">
        <span class="nc-top"><b>${esc(n.title || trunc(preview, 40) || 'Untitled')}</b><time>${rel(n.updatedAt)}</time></span>
        ${preview && n.title ? `<span class="nc-body">${esc(trunc(preview, 180))}</span>` : ''}
        <span class="nc-foot">${n.pinned ? `<span class="nchip gold">${ICON.pin}Every AI</span>` : ''}${n.remindAt && !n.remindedAt ? `<span class="nchip">${ICON.bell}${esc(whenText(n.remindAt))}</span>` : ''}${n.madeOn ? `<span class="nchip dim">${ICON.phone}${esc(n.madeOn)}</span>` : ''}${n.pending ? '<span class="sync-dot" title="Not on your PC yet"></span>' : ''}</span>
      </span>
      ${imgs.length ? `<span class="nc-thumb"><img data-file="${esc(imgs[0])}" alt="" />${imgs.length > 1 ? `<i>+${imgs.length - 1}</i>` : ''}</span>` : ''}
    </button></div>`);
  const btn = row.firstElementChild;
  btn.addEventListener('click', () => { haptic.tap(); openNote(n.id); });
  onLongPress(btn, () => noteMenu(n.id));
  swipeRow(row, { onAction: () => deleteNote(n.id) });
  const img = $('img[data-file]', row);
  if (img) replica.imageUrl(img.dataset.file).then((u) => { if (u) img.src = u; });
  return row;
}

async function noteMenu(id, { inEditor = false } = {}) {
  const n = replica.view.notes.get(id);
  if (!n) return null;
  const pick = await choose(n.title || 'Note', [
    { label: n.pinned ? 'Stop giving it to every AI' : 'Give it to every AI', hint: n.pinned ? '' : 'Sent along with every message you write', value: 'pin', icon: ICON.pin },
    { label: 'Ask an AI about it', value: 'ask', icon: ICON.sparkle },
    { label: 'Share', value: 'share', icon: ICON.share },
    { label: 'Copy text', value: 'copy', icon: ICON.copy },
    { label: 'Show on the map', value: 'map', icon: ICON.web },
    { label: 'Delete', value: 'delete', icon: ICON.trash, danger: true },
  ]);
  if (pick === 'pin') { replica.updateNote(id, { pinned: !n.pinned }); haptic.tap(); toast(n.pinned ? 'No longer given to every AI' : 'Every AI will get this note with every message'); }
  if (pick === 'ask') askAbout(n);
  if (pick === 'share') share({ title: n.title || 'Note', text: `${n.title ? `${n.title}\n\n` : ''}${n.body.replace(NOTE_IMG_RE, '[image]')}` });
  if (pick === 'copy') { await copyText(n.body.replace(NOTE_IMG_RE, '[image]')); toast('Copied'); }
  if (pick === 'map') app.showOnMap([id], n.title || 'note');
  if (pick === 'delete' && (!inEditor || await confirmSheet('Delete this note?', 'It’s removed from your PC and every device.', { ok: 'Delete', danger: true }))) deleteNote(id);
  return pick;
}

function askAbout(n) {
  app.openChat(null, { draft: `About my note “${n.title || 'Untitled'}”:\n\n${n.body.replace(NOTE_IMG_RE, '[image: $1]').slice(0, 6000)}\n\n` });
}

function deleteNote(id) {
  const n = replica.view.notes.get(id);
  const op = replica.deleteNote(id);
  haptic.press();
  toast(`Deleted “${trunc(n?.title || 'note', 30)}”`, { action: { label: 'Undo', run: async () => { if (await replica.cancel(await op)) toast('Restored'); } } });
}

// ---------------------------------------------------------------- new notes
export async function newNote({ title = '', body = '', images = [], photo = false, remind = false, open = true } = {}) {
  let text = body;
  for (const im of images) {
    try {
      const p = await prepImage(new File([im.blob], im.name || 'image.jpg', { type: im.blob.type || im.mime || 'image/jpeg' }));
      const file = await replica.addImage(p.blob, p.mime);
      text += `${text ? '\n\n' : ''}![${p.name.replace(/[[\]()]/g, '')}](nexus-img://i/${file})`;
    } catch (err) { toast(err.message, { kind: 'error' }); }
  }
  const id = replica.addNote({ title, body: text });
  if (open) openNote(id, { fresh: true, photo, remind });
  return id;
}

// ---------------------------------------------------------------- the editor
const editing = new Set();

export function openNote(id, { fresh = false, photo = false, remind = false } = {}) {
  if (editing.has(id)) return;
  const n0 = replica.view.notes.get(id);
  if (!n0) { toast('That note isn’t here any more.'); return; }
  editing.add(id);
  const page = el(`<div class="note-page">
      <header class="page-hdr"><button class="icon-btn" data-back>${ICON.back}</button>
        <div class="ph-title"><small id="n-state"></small></div>
        <button class="icon-btn" data-pin aria-label="Give to every AI">${ICON.pin}</button>
        <button class="icon-btn" data-more>${ICON.more}</button></header>
      <div class="scroller note-scroll">
        <input class="note-title" placeholder="Title" enterkeyhint="next" />
        <div class="note-meta"><button class="nchip" data-topic></button><button class="nchip" data-remind></button><span class="nchip gold" data-every hidden>${ICON.pin}Every AI</span></div>
        <textarea class="note-body" placeholder="Start writing…"></textarea>
        <div class="note-preview md" hidden></div>
        <div class="note-imgs" hidden></div>
      </div>
      <footer class="note-tools">
        <button data-view aria-label="Preview">${ICON.note}<span>Preview</span></button>
        <button data-check aria-label="Checklist"><svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="4" width="16" height="16" rx="3.5"/><path d="M8.5 12.2l2.4 2.4 4.8-5"/></svg></button>
        <button data-img aria-label="Add a picture">${ICON.image}</button>
        <button data-cam aria-label="Take a photo">${ICON.camera}</button>
        <button data-bell aria-label="Remind me">${ICON.bell}</button>
        <button data-ask aria-label="Ask AI">${ICON.sparkle}</button>
      </footer>
    </div>`);
  const titleEl = $('.note-title', page);
  const bodyEl = $('.note-body', page);
  const prevEl = $('.note-preview', page);
  let saved = { title: n0.title || '', body: n0.body || '' };
  let lastInput = 0;
  let previewing = false;
  const offs = [];
  const close = pushPage(page, {
    onClose: () => {
      flush();
      offs.forEach((f) => f());
      editing.delete(id);
      const n = replica.view.notes.get(id);
      if (n && !n.title.trim() && !n.body.trim()) replica.deleteNote(id).then((o) => { o.holdUntil = 0; replica.flush(); }); // drop untouched blank notes
    },
  });
  $('[data-back]', page).onclick = () => { hideKeyboard(); close(); };

  titleEl.value = saved.title;
  bodyEl.value = saved.body;
  const grow = () => { bodyEl.style.height = 'auto'; bodyEl.style.height = `${Math.max(bodyEl.scrollHeight, 220)}px`; };
  requestAnimationFrame(grow);

  // ---- saving as you type
  let t = null;
  function flush() {
    clearTimeout(t);
    t = null;
    const patch = {};
    if (titleEl.value !== saved.title) patch.title = titleEl.value;
    if (bodyEl.value !== saved.body) patch.body = bodyEl.value;
    if (!Object.keys(patch).length) return;
    saved = { title: titleEl.value, body: bodyEl.value };
    replica.updateNote(id, patch);
  }
  const onInput = () => { lastInput = Date.now(); clearTimeout(t); t = setTimeout(flush, 450); showState('Saving…'); };
  titleEl.addEventListener('input', onInput);
  bodyEl.addEventListener('input', () => { grow(); onInput(); renderImgs(); });
  titleEl.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); bodyEl.focus(); } });
  // a checklist line continues on Enter
  bodyEl.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' || e.isComposing) return;
    const pos = bodyEl.selectionStart;
    const lineStart = bodyEl.value.lastIndexOf('\n', pos - 1) + 1;
    const line = bodyEl.value.slice(lineStart, pos);
    const m = line.match(/^(\s*)([-*] \[[ xX]\] |[-*] |\d+\. )/);
    if (!m) return;
    e.preventDefault();
    if (line.trim() === m[2].trim()) { bodyEl.setRangeText('', lineStart, pos, 'end'); } else {
      const next = /\[[ xX]\]/.test(m[2]) ? `${m[2].replace(/\[[xX]\]/, '[ ]')}` : /^\d+\. $/.test(m[2]) ? `${Number(m[2]) + 1}. ` : m[2];
      bodyEl.setRangeText(`\n${m[1]}${next}`, pos, pos, 'end');
    }
    grow();
    onInput();
  });

  function showState(text) {
    const n = replica.view.notes.get(id);
    const s = $('#n-state', page);
    if (text) { s.textContent = text; return; }
    s.textContent = !n ? '' : n.pending ? (replica.online ? 'Saved · syncing' : 'Saved on this phone') : `Synced · ${rel(n.updatedAt)}`;
  }

  // ---- chips: topic, reminder, every AI
  function renderMeta() {
    const n = replica.view.notes.get(id);
    if (!n) return;
    $('[data-topic]', page).innerHTML = `${ICON.layers}<span>${esc(replica.clusterName(n.clusterId))}</span>`;
    const rem = $('[data-remind]', page);
    rem.hidden = !(n.remindAt && !n.remindedAt);
    rem.innerHTML = n.remindAt ? `${ICON.bell}<span>${esc(whenText(n.remindAt))}</span>` : '';
    $('[data-every]', page).hidden = !n.pinned;
    $('[data-pin]', page).classList.toggle('on', !!n.pinned);
    showState();
  }
  $('[data-topic]', page).onclick = () => pickTopic(id);
  $('[data-remind]', page).onclick = () => pickReminder(id);
  $('[data-bell]', page).onclick = () => { haptic.tap(); pickReminder(id); };
  $('[data-pin]', page).onclick = () => {
    const n = replica.view.notes.get(id);
    haptic.tap();
    replica.updateNote(id, { pinned: !n.pinned });
    toast(n.pinned ? 'No longer given to every AI' : 'Every AI gets this note with every message');
  };
  $('[data-more]', page).onclick = async () => { flush(); const p = await noteMenu(id, { inEditor: true }); if (p === 'delete' && !replica.view.notes.get(id)) close(); };
  $('[data-ask]', page).onclick = () => { flush(); askAbout(replica.view.notes.get(id)); };

  // ---- preview (Markdown, with tickable checklists)
  function renderPreview() {
    prevEl.innerHTML = md(bodyEl.value) || '<p class="dim">Nothing written yet.</p>';
    hydrateImages(prevEl, (f) => replica.imageUrl(f));
    $$('input[type="checkbox"]', prevEl).forEach((cb, i) => { cb.disabled = false; cb.dataset.i = i; });
  }
  $('[data-view]', page).onclick = () => {
    haptic.select();
    previewing = !previewing;
    flush();
    if (previewing) { hideKeyboard(); renderPreview(); }
    bodyEl.hidden = previewing;
    prevEl.hidden = !previewing;
    $('[data-view] span', page).textContent = previewing ? 'Edit' : 'Preview';
    $('[data-view]', page).classList.toggle('on', previewing);
  };
  prevEl.addEventListener('click', (e) => {
    const cb = e.target.closest('input[type="checkbox"]');
    if (cb) {
      haptic.select();
      let k = -1;
      bodyEl.value = bodyEl.value.replace(/^(\s*[-*] )\[([ xX])\]/gm, (all, pre, mark) => (++k === +cb.dataset.i ? `${pre}[${mark === ' ' ? 'x' : ' '}]` : all));
      flush();
      return;
    }
    const img = e.target.closest('img');
    if (img?.src) openLightbox(img.src, img.alt);
  });
  $('[data-check]', page).onclick = () => {
    haptic.tap();
    if (previewing) $('[data-view]', page).click();
    const pos = bodyEl.selectionStart ?? bodyEl.value.length;
    const atLineStart = pos === 0 || bodyEl.value[pos - 1] === '\n';
    bodyEl.setRangeText(`${atLineStart ? '' : '\n'}- [ ] `, pos, pos, 'end');
    bodyEl.focus();
    grow();
    onInput();
  };

  // ---- pictures
  async function addPictures(files) {
    if (!files.length) return;
    showState('Adding…');
    let insert = '';
    for (const f of files.slice(0, 10)) {
      try {
        const p = await prepImage(f);
        const file = await replica.addImage(p.blob, p.mime);
        insert += `\n![${p.name.replace(/[[\]()]/g, '')}](nexus-img://i/${file})\n`;
      } catch (err) { toast(err.message, { kind: 'error' }); }
    }
    if (!insert) { showState(); return; }
    const pos = bodyEl.selectionStart ?? bodyEl.value.length;
    bodyEl.setRangeText(insert, pos, pos, 'end');
    grow();
    flush();
    renderImgs();
    if (previewing) renderPreview();
    haptic.success();
  }
  $('[data-img]', page).onclick = async () => { haptic.tap(); addPictures(await pickImages({ multiple: true })); };
  $('[data-cam]', page).onclick = async () => { haptic.tap(); addPictures(await pickImages({ multiple: false, camera: true })); };
  function renderImgs() {
    const files = [...bodyEl.value.matchAll(NOTE_IMG_RE)].map((m) => ({ alt: m[1], file: m[2] }));
    const box = $('.note-imgs', page);
    box.hidden = !files.length || previewing;
    if (box.dataset.sig === files.map((f) => f.file).join()) return;
    box.dataset.sig = files.map((f) => f.file).join();
    box.innerHTML = files.map((f) => `<button data-f="${esc(f.file)}"><img alt="${esc(f.alt)}" /></button>`).join('');
    $$('button', box).forEach((b) => {
      replica.imageUrl(b.dataset.f).then((u) => { if (u) $('img', b).src = u; });
      b.addEventListener('click', () => { const src = $('img', b).src; if (src) openLightbox(src); });
      onLongPress(b, async () => {
        if (!await confirmSheet('Remove this picture?', 'It’s taken out of the note.', { ok: 'Remove', danger: true })) return;
        bodyEl.value = bodyEl.value.replace(new RegExp(`\\n?!\\[[^\\]]*\\]\\(nexus-img://i/${b.dataset.f.replace('.', '\\.')}\\)\\n?`), '\n');
        grow();
        flush();
        renderImgs();
      });
    });
  }

  // ---- changed on your PC (or another device) while open here
  offs.push(replica.on('change', () => {
    const n = replica.view.notes.get(id);
    if (!n) { if (page.isConnected) { toast('This note was deleted on another device.'); close(); } return; }
    renderMeta();
    const typing = Date.now() - lastInput < 2500;
    if (!typing && !t && (n.title !== saved.title || n.body !== saved.body) && !n.pending) {
      const focused = document.activeElement === bodyEl ? bodyEl.selectionStart : null;
      saved = { title: n.title, body: n.body };
      titleEl.value = n.title;
      bodyEl.value = n.body;
      if (focused != null) bodyEl.setSelectionRange(Math.min(focused, n.body.length), Math.min(focused, n.body.length));
      grow();
      renderImgs();
      if (previewing) renderPreview();
    }
  }));
  offs.push(replica.on('state', () => showState()));

  renderMeta();
  renderImgs();
  if (fresh) setTimeout(() => (saved.body ? bodyEl : titleEl).focus(), 380);
  if (photo) setTimeout(async () => addPictures(await pickImages({ multiple: false, camera: true })), 420);
  if (remind) setTimeout(() => pickReminder(id), 420);
}

async function pickTopic(id) {
  const n = replica.view.notes.get(id);
  const list = [...replica.view.clusters.values()].sort((a, b) => a.name.localeCompare(b.name));
  const pick = await choose('Topic', [
    ...list.map((c) => ({ label: c.name, value: c.name, icon: c.id === n?.clusterId ? ICON.check : '' })),
    { label: 'New topic…', value: '__new', icon: ICON.plus },
  ]);
  if (!pick) return;
  let name = pick;
  if (pick === '__new') {
    name = await promptSheet('New topic', { placeholder: 'e.g. Robotics' });
    if (!name) return;
  }
  replica.updateNote(id, { cluster: name });
}

async function pickReminder(id) {
  const n = replica.view.notes.get(id);
  const at = (d, h, m = 0) => { const x = new Date(); x.setDate(x.getDate() + d); x.setHours(h, m, 0, 0); return x.getTime(); };
  const now = new Date();
  const opts = [
    { label: 'In 1 hour', value: Date.now() + 3600e3 },
    ...(now.getHours() < 17 ? [{ label: 'This evening', hint: '6:00 PM', value: at(0, 18) }] : []),
    { label: 'Tomorrow morning', hint: whenText(at(1, 9)), value: at(1, 9) },
    { label: 'Next week', hint: whenText(at(7 - ((now.getDay() + 6) % 7), 9)), value: at(7 - ((now.getDay() + 6) % 7), 9) },
    { label: 'Pick a date & time…', value: 'pick', icon: ICON.clock },
    ...(n?.remindAt ? [{ label: 'Remove reminder', value: 'none', icon: ICON.close, danger: true }] : []),
  ];
  let pick = await choose('Remind me', opts, { subtitle: n?.remindAt && !n.remindedAt ? `Now: ${whenText(n.remindAt)}` : 'On this phone and your PC' });
  if (pick == null) return;
  if (pick === 'pick') {
    pick = await new Promise((resolve) => {
      let val = null;
      const d = new Date(Date.now() + 3600e3);
      const local = new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
      const s = openSheet(`<div class="sheet-head"><b>Remind me at</b></div><div class="sheet-form"><input class="input" type="datetime-local" value="${local}" /></div>
        <div class="sheet-actions"><button class="btn ghost" data-no>Cancel</button><button class="btn primary" data-yes>Set reminder</button></div>`, { onClose: () => resolve(val) });
      $('[data-no]', s.body).onclick = () => s.close();
      $('[data-yes]', s.body).onclick = () => { const v = $('input', s.body).value; val = v ? new Date(v).getTime() : null; s.close(); };
    });
    if (!pick) return;
  }
  if (pick === 'none') { replica.updateNote(id, { remindAt: null }); toast('Reminder removed'); return; }
  if (pick < Date.now()) { toast('Pick a time in the future.', { kind: 'error' }); return; }
  replica.updateNote(id, { remindAt: pick });
  haptic.success();
  ensureNotifyPermission();
  toast(`I’ll remind you ${whenText(pick)}`, { kind: 'gold' });
}

Object.assign(app, { openNote, newNote });
