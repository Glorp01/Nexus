// Building blocks for the phone screens: pages that slide in, bottom sheets you can drag away,
// toasts, icons, and the small formatting helpers every screen uses.
import { marked } from 'marked';
import DOMPurify from 'dompurify';
import { haptic, onBack, minimize } from './native.js';

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const trunc = (s, n) => (String(s).length > n ? `${String(s).slice(0, n - 1).trimEnd()}…` : String(s));
export function el(html) { const t = document.createElement('template'); t.innerHTML = html.trim(); return t.content.firstElementChild; }

// ---------------------------------------------------------------- markdown (images stored in your brain load from the phone's cache)
const URI_OK = /^(?:(?:(?:f|ht)tps?|mailto|tel|nexus-img|blob):|[^a-z]|[a-z+.\-]+(?:[^a-z+.\-:]|$))/i;
marked.setOptions({ gfm: true, breaks: true });
export const md = (s) => DOMPurify.sanitize(marked.parse(String(s || '')), { ALLOWED_URI_REGEXP: URI_OK });
export const NOTE_IMG_RE = /!\[([^\]]*)\]\(nexus-img:\/\/i\/(img_[a-z0-9]+\.(?:png|jpg|gif|webp))\)/g;
export const plainText = (s) => String(s || '').replace(NOTE_IMG_RE, '').replace(/[#*_`>~-]+/g, ' ').replace(/\s+/g, ' ').trim();
/** Swap nexus-img:// sources for the cached copies (fetched from the PC when needed). */
export function hydrateImages(root, imageUrl) {
  for (const img of $$('img', root)) {
    const m = (img.getAttribute('src') || '').match(/^nexus-img:\/\/i\/(img_[a-z0-9]+\.(?:png|jpg|gif|webp))$/);
    if (!m) continue;
    img.removeAttribute('src');
    img.classList.add('loading');
    img.dataset.file = m[1];
    imageUrl(m[1]).then((u) => { if (u) { img.src = u; img.classList.remove('loading'); } else img.classList.add('missing'); });
  }
}

// ---------------------------------------------------------------- time
const DAY = 864e5;
export function rel(ts) {
  if (!ts) return '';
  const d = Date.now() - ts;
  if (d < 45000) return 'just now';
  if (d < 3600000) return `${Math.max(1, Math.round(d / 60000))} min ago`;
  if (d < DAY && new Date(ts).getDate() === new Date().getDate()) return new Date(ts).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  if (d < 2 * DAY) return 'yesterday';
  if (d < 7 * DAY) return new Date(ts).toLocaleDateString([], { weekday: 'long' });
  return new Date(ts).toLocaleDateString([], { month: 'short', day: 'numeric', ...(new Date(ts).getFullYear() !== new Date().getFullYear() ? { year: 'numeric' } : {}) });
}
export function dayGroup(ts) {
  const now = new Date();
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  if (ts >= start) return 'Today';
  if (ts >= start - DAY) return 'Yesterday';
  if (ts >= start - 6 * DAY) return 'This week';
  if (ts >= start - 30 * DAY) return 'This month';
  return new Date(ts).toLocaleDateString([], { month: 'long', year: 'numeric' });
}
export function whenText(ts) {
  const d = new Date(ts);
  const now = new Date();
  const time = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const days = Math.round((new Date(d.getFullYear(), d.getMonth(), d.getDate()) - new Date(now.getFullYear(), now.getMonth(), now.getDate())) / DAY);
  if (days === 0) return `today at ${time}`;
  if (days === 1) return `tomorrow at ${time}`;
  if (days === -1) return `yesterday at ${time}`;
  if (days > 1 && days < 7) return `${d.toLocaleDateString([], { weekday: 'long' })} at ${time}`;
  return `${d.toLocaleDateString([], { month: 'short', day: 'numeric' })} at ${time}`;
}
export const greeting = () => { const h = new Date().getHours(); return h < 5 ? 'Up late' : h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening'; };
export const plural = (n, one, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`;

// ---------------------------------------------------------------- labels and colours
export const LABEL = { claude: 'Claude', openai: 'ChatGPT', gemini: 'Gemini', all: 'All AIs', nexus: 'Nexus', mcp: 'an app', manual: 'You', you: 'You', 'claude-desktop': 'Claude Desktop', 'claude-code': 'Claude Code', 'gemini-cli': 'Gemini CLI', codex: 'Codex' };
export const label = (p) => LABEL[p] || p || 'Nexus';
export const provOf = (p) => ({ claude: 'claude', openai: 'openai', chatgpt: 'openai', gemini: 'gemini', codex: 'openai', 'claude-code': 'claude', 'claude-desktop': 'claude', 'gemini-cli': 'gemini' }[p] || '');

// ---------------------------------------------------------------- icons
const I = (d, extra = '') => `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" ${extra}>${d}</svg>`;
export const ICON = {
  brain: I('<circle cx="12" cy="12" r="2.6"/><path d="M4.5 12c0-1.7 3.4-3 7.5-3s7.5 1.3 7.5 3-3.4 3-7.5 3-7.5-1.3-7.5-3z"/><circle cx="19" cy="6" r=".9" fill="currentColor"/><circle cx="5" cy="17.5" r=".9" fill="currentColor"/><circle cx="16.5" cy="19" r=".7" fill="currentColor"/>'),
  web: I('<circle cx="12" cy="11.5" r="2.5"/><circle cx="5" cy="6" r="1.7"/><circle cx="19" cy="7" r="1.7"/><circle cx="6.5" cy="18.5" r="1.7"/><circle cx="17.5" cy="18" r="1.7"/><path d="M10 10 6.4 7M14.2 10.3l3.3-2.3M10.4 13.5l-2.9 3.7M13.7 13.3l2.8 3.4"/>'),
  agents: I('<path d="M4 6h9M4 12h6M4 18h9"/><path d="M15.5 12.2l2 2 3.5-4"/><circle cx="18" cy="6" r="1.3" fill="currentColor"/><circle cx="18" cy="18" r="1.3" fill="currentColor"/>'),
  play: I('<path d="M8 5.5v13l10.5-6.5z"/>'),
  chat: I('<path d="M20 12.5a7.5 7.5 0 0 1-11 6.6L4.5 20l1.1-3.9A7.5 7.5 0 1 1 20 12.5z"/>'),
  note: I('<path d="M6 3.5h8.5L19 8v11.5a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1v-15a1 1 0 0 1 1-1z"/><path d="M14 3.5V8h5M8.5 12.5h7M8.5 16h5"/>'),
  you: I('<circle cx="12" cy="8.5" r="3.6"/><path d="M4.8 20c1.2-3.6 4-5.3 7.2-5.3s6 1.7 7.2 5.3"/>'),
  plus: I('<path d="M12 5v14M5 12h14"/>', 'stroke-width="2.2"'),
  search: I('<circle cx="11" cy="11" r="6.5"/><path d="M20 20l-4.2-4.2"/>'),
  back: I('<path d="M15 5l-7 7 7 7"/>', 'stroke-width="2.1"'),
  close: I('<path d="M6 6l12 12M18 6L6 18"/>'),
  more: I('<circle cx="5.5" cy="12" r="1.3" fill="currentColor"/><circle cx="12" cy="12" r="1.3" fill="currentColor"/><circle cx="18.5" cy="12" r="1.3" fill="currentColor"/>'),
  send: I('<path d="M12 19V5M5.5 11.5L12 5l6.5 6.5"/>', 'stroke-width="2.2"'),
  stop: '<svg viewBox="0 0 24 24" width="16" height="16"><rect x="6" y="6" width="12" height="12" rx="2.5" fill="currentColor"/></svg>',
  image: I('<rect x="3.5" y="4.5" width="17" height="15" rx="2.5"/><circle cx="9" cy="10" r="1.7"/><path d="M20.5 15.5l-4.8-4.8L6 19.5"/>'),
  camera: I('<path d="M4 8.5a1.5 1.5 0 0 1 1.5-1.5h2.2L9.5 4.5h5L16.3 7h2.2A1.5 1.5 0 0 1 20 8.5v9a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 17.5z"/><circle cx="12" cy="13" r="3.4"/>'),
  pin: I('<path d="M9.5 3.5h5l-.8 5.3 3.3 3.2v1.5H7V12l3.3-3.2z"/><path d="M12 13.5V20"/>'),
  bell: I('<path d="M6.5 16.5V11a5.5 5.5 0 0 1 11 0v5.5l1.5 1.5H5z"/><path d="M10 20.5a2.2 2.2 0 0 0 4 0"/>'),
  trash: I('<path d="M4.5 7h15M9.5 7V4.5h5V7M6.5 7l.9 12.5h9.2L17.5 7"/>'),
  edit: I('<path d="M15.5 4.5l4 4L9 19H5v-4z"/>'),
  share: I('<path d="M12 15V3.5M7.5 8L12 3.5 16.5 8"/><path d="M5 12.5v6a1.5 1.5 0 0 0 1.5 1.5h11a1.5 1.5 0 0 0 1.5-1.5v-6"/>'),
  copy: I('<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V5.5A1.5 1.5 0 0 0 14.5 4h-9A1.5 1.5 0 0 0 4 5.5v9A1.5 1.5 0 0 0 5.5 16H8"/>'),
  check: I('<path d="M5 12.5l4.5 4.5L19 7.5"/>', 'stroke-width="2.2"'),
  sync: I('<path d="M19.5 12a7.5 7.5 0 0 1-13 5.1M4.5 12a7.5 7.5 0 0 1 13-5.1"/><path d="M17.5 3.5v3.4h-3.4M6.5 20.5v-3.4h3.4"/>'),
  offline: I('<path d="M3 3l18 18M8.6 8.7A9.6 9.6 0 0 0 4 11M12 5c3 0 5.8 1.2 8 3.2M7.2 14.3a6.5 6.5 0 0 1 3-1.5M14.3 12.9a6.4 6.4 0 0 1 2.5 1.4"/><circle cx="12" cy="18.5" r="1.2" fill="currentColor"/>'),
  gear: I('<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>', 'stroke-width="1.6"'),
  chevron: I('<path d="M9.5 5.5L16 12l-6.5 6.5"/>', 'stroke-width="2"'),
  sparkle: I('<path d="M12 3.5l1.7 5.1 5.3 1.7-5.3 1.7L12 17.1l-1.7-5.1-5.3-1.7 5.3-1.7z"/><path d="M18.5 15.5l.7 2 2 .7-2 .7-.7 2-.7-2-2-.7 2-.7z"/>'),
  download: I('<path d="M12 4v11M7.5 10.5L12 15l4.5-4.5"/><path d="M5 19.5h14"/>'),
  link: I('<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 1 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 1 0 5.7 5.7l1-1"/>'),
  qr: I('<rect x="4" y="4" width="6" height="6" rx="1"/><rect x="14" y="4" width="6" height="6" rx="1"/><rect x="4" y="14" width="6" height="6" rx="1"/><path d="M14 14h2.5v2.5H14zM17.5 17.5H20V20h-2.5zM14 20h1.5M20 14v1.5"/>'),
  mail: I('<rect x="3.5" y="5.5" width="17" height="13" rx="2.2"/><path d="M4 7l8 6 8-6"/>'),
  pc: I('<rect x="3.5" y="4.5" width="17" height="11.5" rx="1.8"/><path d="M9 20h6M12 16v4"/>'),
  phone: I('<rect x="6.5" y="2.5" width="11" height="19" rx="2.6"/><path d="M10.6 18.6h2.8"/>'),
  layers: I('<path d="M12 4l8.5 4.5L12 13 3.5 8.5z"/><path d="M3.5 12.5L12 17l8.5-4.5M3.5 16.5L12 21l8.5-4.5"/>'),
  clock: I('<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>'),
  loop: I('<path d="M12 21c-4.4 0-8-3.6-8-8 0-3 1.6-5.6 4-7"/><path d="M12 3c4.4 0 8 3.6 8 8 0 3-1.6 5.6-4 7"/><circle cx="12" cy="12" r="2.2"/>'),
  person: I('<circle cx="12" cy="9" r="3.4"/><path d="M5.5 19.5c1.1-3.2 3.6-4.7 6.5-4.7s5.4 1.5 6.5 4.7"/><circle cx="12" cy="12" r="9"/>', 'stroke-width="1.5"'),
  bolt: I('<path d="M13 3L5 13.5h6L10.5 21 19 10.5h-6z"/>'),
  info: I('<circle cx="12" cy="12" r="8.5"/><path d="M12 11v5.5M12 7.6v.1"/>'),
  memory: I('<path d="M12 3.5l2.2 4.6 5 .7-3.6 3.5.9 5-4.5-2.4-4.5 2.4.9-5L4.8 8.8l5-.7z"/>'),
  mic: I('<rect x="9" y="3.5" width="6" height="11" rx="3"/><path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21"/>'),
};

// ---------------------------------------------------------------- toasts
export function toast(text, { kind = 'info', action, ms = 3600 } = {}) {
  const box = $('#toasts');
  const t = el(`<div class="toast ${kind}"><span>${esc(text)}</span>${action ? `<button>${esc(action.label)}</button>` : ''}</div>`);
  box.appendChild(t);
  requestAnimationFrame(() => t.classList.add('in'));
  const kill = () => { t.classList.remove('in'); setTimeout(() => t.remove(), 300); };
  if (action) $('button', t).onclick = () => { haptic.tap(); action.run(); kill(); };
  setTimeout(kill, action ? Math.max(ms, 5200) : ms);
  return kill;
}

// ---------------------------------------------------------------- pages that slide in over the tabs
const stack = [];
export function pushPage(page, { onClose } = {}) {
  const host = $('#pages');
  page.classList.add('page');
  host.appendChild(page);
  const entry = { page, onClose };
  stack.push(entry);
  document.body.classList.add('paged');
  requestAnimationFrame(() => requestAnimationFrame(() => page.classList.add('in')));
  stack.length > 1 && stack[stack.length - 2].page.classList.add('under');
  enableEdgeSwipe(page);
  return () => closePage(page);
}
export function closePage(page) {
  const i = stack.findIndex((e) => e.page === page);
  if (i < 0) return;
  const [entry] = stack.splice(i, 1);
  page.classList.remove('in');
  page.classList.add('out');
  if (stack.length) stack[stack.length - 1].page.classList.remove('under');
  else document.body.classList.remove('paged');
  entry.onClose?.();
  setTimeout(() => page.remove(), 340);
}
export const topPage = () => stack[stack.length - 1]?.page || null;
export const pageCount = () => stack.length;

/** Swipe from the left edge to go back, like the system gesture but drawn by the page. */
function enableEdgeSwipe(page) {
  let s = null;
  page.addEventListener('touchstart', (e) => {
    const t = e.touches[0];
    if (t.clientX > 26 || e.touches.length > 1) return;
    s = { x: t.clientX, y: t.clientY, dx: 0, locked: false };
  }, { passive: true });
  page.addEventListener('touchmove', (e) => {
    if (!s) return;
    const t = e.touches[0];
    s.dx = Math.max(0, t.clientX - s.x);
    if (!s.locked && Math.abs(t.clientY - s.y) > 24 && s.dx < 20) { s = null; return; }
    s.locked = true;
    page.style.transition = 'none';
    page.style.transform = `translateX(${s.dx}px)`;
  }, { passive: true });
  page.addEventListener('touchend', () => {
    if (!s) return;
    const far = s.dx > window.innerWidth * 0.32;
    page.style.transition = '';
    page.style.transform = '';
    s = null;
    if (far) { haptic.tap(); closePage(page); }
  });
}

// ---------------------------------------------------------------- bottom sheets
const sheets = [];
export function openSheet(content, { onClose, tall = false, cls = '' } = {}) {
  const host = $('#sheets');
  const scrim = el('<div class="scrim"></div>');
  const sheet = el(`<div class="sheet ${tall ? 'tall' : ''} ${cls}"><div class="grab"><i></i></div><div class="sheet-body"></div></div>`);
  const body = $('.sheet-body', sheet);
  if (typeof content === 'string') body.innerHTML = content; else body.appendChild(content);
  host.append(scrim, sheet);
  const entry = { sheet, scrim, onClose };
  sheets.push(entry);
  requestAnimationFrame(() => requestAnimationFrame(() => { scrim.classList.add('in'); sheet.classList.add('in'); }));
  const close = () => closeSheet(sheet);
  scrim.addEventListener('click', close);
  // drag the handle (or the top of the sheet) down to dismiss
  let drag = null;
  const startDrag = (y) => { drag = { y, dy: 0 }; sheet.style.transition = 'none'; };
  sheet.addEventListener('touchstart', (e) => {
    const inGrab = e.target.closest('.grab, .sheet-head');
    if (!inGrab && body.scrollTop > 0) return;
    if (!inGrab && e.target.closest('input, textarea, .no-drag')) return;
    startDrag(e.touches[0].clientY);
  }, { passive: true });
  sheet.addEventListener('touchmove', (e) => {
    if (!drag) return;
    drag.dy = Math.max(0, e.touches[0].clientY - drag.y);
    if (drag.dy > 0 && body.scrollTop <= 0) sheet.style.transform = `translateY(${drag.dy}px)`;
  }, { passive: true });
  sheet.addEventListener('touchend', () => {
    if (!drag) return;
    const far = drag.dy > Math.min(160, sheet.offsetHeight * 0.3);
    sheet.style.transition = '';
    sheet.style.transform = '';
    drag = null;
    if (far) close();
  });
  return { sheet, body, close };
}
export function closeSheet(sheet) {
  const i = sheets.findIndex((e) => e.sheet === sheet);
  if (i < 0) return;
  const [entry] = sheets.splice(i, 1);
  entry.sheet.classList.remove('in');
  entry.scrim.classList.remove('in');
  entry.onClose?.();
  setTimeout(() => { entry.sheet.remove(); entry.scrim.remove(); }, 320);
}
export const closeAllSheets = () => { while (sheets.length) closeSheet(sheets[sheets.length - 1].sheet); };

/** A list of choices in a sheet; resolves with the chosen value (or null). */
export function choose(title, items, { subtitle = '' } = {}) {
  return new Promise((resolve) => {
    let picked = null;
    const html = `${title ? `<div class="sheet-head"><b>${esc(title)}</b>${subtitle ? `<span>${esc(subtitle)}</span>` : ''}</div>` : ''}
      <div class="menu">${items.map((it, i) => `<button class="menu-item ${it.danger ? 'danger' : ''}" data-i="${i}">${it.icon ? `<span class="mi-ic">${it.icon}</span>` : ''}<span class="mi-t"><b>${esc(it.label)}</b>${it.hint ? `<small>${esc(it.hint)}</small>` : ''}</span></button>`).join('')}</div>`;
    const s = openSheet(html, { onClose: () => resolve(picked) });
    $$('.menu-item', s.body).forEach((b) => b.addEventListener('click', () => { haptic.tap(); picked = items[+b.dataset.i].value; s.close(); }));
  });
}
/** "Are you sure?" as a sheet. */
export function confirmSheet(title, text, { ok = 'OK', danger = false } = {}) {
  return new Promise((resolve) => {
    let yes = false;
    const s = openSheet(`<div class="sheet-head"><b>${esc(title)}</b></div><p class="sheet-text">${esc(text)}</p>
      <div class="sheet-actions"><button class="btn ghost" data-no>Cancel</button><button class="btn ${danger ? 'danger' : 'primary'}" data-yes>${esc(ok)}</button></div>`,
    { onClose: () => resolve(yes) });
    $('[data-no]', s.body).onclick = () => s.close();
    $('[data-yes]', s.body).onclick = () => { yes = true; haptic.press(); s.close(); };
  });
}
/** Ask for a line of text in a sheet. */
export function promptSheet(title, { value = '', placeholder = '', ok = 'Save', multiline = false } = {}) {
  return new Promise((resolve) => {
    let out = null;
    const field = multiline ? `<textarea class="input area" rows="4" placeholder="${esc(placeholder)}">${esc(value)}</textarea>` : `<input class="input" value="${esc(value)}" placeholder="${esc(placeholder)}" />`;
    const s = openSheet(`<div class="sheet-head"><b>${esc(title)}</b></div><div class="sheet-form">${field}</div>
      <div class="sheet-actions"><button class="btn ghost" data-no>Cancel</button><button class="btn primary" data-yes>${esc(ok)}</button></div>`, { onClose: () => resolve(out) });
    const f = $('.input', s.body);
    setTimeout(() => { f.focus(); if (!multiline) f.select(); }, 280);
    const done = () => { out = f.value.trim(); s.close(); };
    $('[data-no]', s.body).onclick = () => s.close();
    $('[data-yes]', s.body).onclick = done;
    if (!multiline) f.addEventListener('keydown', (e) => { if (e.key === 'Enter') done(); });
  });
}

// ---------------------------------------------------------------- back button: sheets, then pages, then tabs
let tabBack = null;
export function setTabBack(fn) { tabBack = fn; }
export function back() {
  if (document.body.classList.contains('lightbox-open')) { closeLightbox(); return; }
  if (sheets.length) { closeSheet(sheets[sheets.length - 1].sheet); return; }
  if (stack.length) { closePage(stack[stack.length - 1].page); return; }
  if (tabBack?.()) return;
  minimize();
}
onBack(back);

// ---------------------------------------------------------------- touch helpers
/** Long-press (with a little vibration) on touch screens; right-click on a desktop browser. */
export function onLongPress(node, fn, ms = 430) {
  let t = null, start = null, fired = false;
  node.addEventListener('touchstart', (e) => {
    fired = false;
    start = { x: e.touches[0].clientX, y: e.touches[0].clientY };
    const target = e.target;
    t = setTimeout(() => { fired = true; haptic.press(); fn(target, e); }, ms);
  }, { passive: true });
  node.addEventListener('touchmove', (e) => { if (start && Math.hypot(e.touches[0].clientX - start.x, e.touches[0].clientY - start.y) > 9) clearTimeout(t); }, { passive: true });
  node.addEventListener('touchend', (e) => { clearTimeout(t); if (fired) e.preventDefault(); });
  node.addEventListener('contextmenu', (e) => { e.preventDefault(); if (!fired) fn(e.target, e); });
  node.addEventListener('click', (e) => { if (fired) { e.stopPropagation(); e.preventDefault(); fired = false; } }, true);
}

/** Swipe a row left to reveal an action (delete). */
export function swipeRow(row, { label: text = 'Delete', onAction }) {
  let s = null;
  const inner = row.firstElementChild;
  row.classList.add('swipe');
  row.insertAdjacentHTML('beforeend', `<div class="swipe-act">${ICON.trash}<span>${esc(text)}</span></div>`);
  row.addEventListener('touchstart', (e) => { s = { x: e.touches[0].clientX, y: e.touches[0].clientY, dx: 0, lock: null }; inner.style.transition = 'none'; }, { passive: true });
  row.addEventListener('touchmove', (e) => {
    if (!s) return;
    const dx = e.touches[0].clientX - s.x, dy = e.touches[0].clientY - s.y;
    if (s.lock == null && Math.abs(dx) + Math.abs(dy) > 8) s.lock = Math.abs(dx) > Math.abs(dy) * 1.2 ? 'x' : 'y';
    if (s.lock !== 'x') return;
    row.classList.add('swiping');
    s.dx = Math.min(0, dx);
    inner.style.transform = `translateX(${Math.max(-row.offsetWidth * 0.8, s.dx)}px)`;
    row.classList.toggle('armed', s.dx < -row.offsetWidth * 0.38);
  }, { passive: true });
  row.addEventListener('touchend', () => {
    if (!s) return;
    inner.style.transition = '';
    const go = s.dx < -row.offsetWidth * 0.38;
    if (go) { haptic.press(); inner.style.transform = `translateX(-${row.offsetWidth}px)`; row.classList.add('gone'); setTimeout(() => onAction(), 220); } else { inner.style.transform = ''; row.classList.remove('armed'); setTimeout(() => row.classList.remove('swiping'), 260); }
    s = null;
  });
}

/** Fill a list a screenful at a time as you scroll (lists of thousands stay quick). */
export function lazyList(container, items, render, { step = 60, scroller } = {}) {
  container.innerHTML = '';
  let shown = 0;
  const sentinel = el('<div class="sentinel"></div>');
  const more = () => {
    const frag = document.createDocumentFragment();
    for (const it of items.slice(shown, shown + step)) { const n = render(it); if (n) frag.appendChild(n); }
    shown += step;
    container.appendChild(frag);
    if (shown < items.length) container.appendChild(sentinel); else sentinel.remove();
  };
  more();
  const io = new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting)) more(); }, { root: scroller || null, rootMargin: '600px' });
  io.observe(sentinel);
  return () => io.disconnect();
}

/** Headers that tighten up (and get a glass backdrop) once you scroll. */
export function collapseOnScroll(scroller, header) {
  const f = () => header.classList.toggle('scrolled', scroller.scrollTop > 6);
  scroller.addEventListener('scroll', f, { passive: true });
  f();
}

// ---------------------------------------------------------------- full-screen image viewer
export function openLightbox(src, caption = '') {
  let lb = $('#lightbox');
  if (!lb) {
    lb = el('<div id="lightbox"><img alt="" /><div class="cap"></div><button class="lb-x">' + ICON.close + '</button></div>');
    document.body.appendChild(lb);
    lb.addEventListener('click', (e) => { if (e.target === lb || e.target.closest('.lb-x')) closeLightbox(); });
  }
  $('img', lb).src = src;
  $('.cap', lb).textContent = caption;
  document.body.classList.add('lightbox-open');
}
export function closeLightbox() { document.body.classList.remove('lightbox-open'); }

/** Shrink a picture to at most 2048 px / ~3 MB before it's stored or sent. */
export async function prepImage(file) {
  const MAX = 2048;
  const bmp = await createImageBitmap(file).catch(() => null);
  if (!bmp) throw new Error(`${file.name || 'That file'} isn't an image this phone can read.`);
  let { width: w, height: h } = bmp;
  const keep = /image\/(png|jpeg|webp|gif)/.test(file.type) && w <= MAX && h <= MAX && file.size <= 3.2e6;
  if (keep) { bmp.close?.(); return { blob: file, mime: file.type, w, h, name: file.name || 'image' }; }
  const k = Math.min(1, MAX / Math.max(w, h));
  w = Math.round(w * k); h = Math.round(h * k);
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  c.getContext('2d').drawImage(bmp, 0, 0, w, h);
  bmp.close?.();
  const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.86));
  return { blob, mime: 'image/jpeg', w, h, name: (file.name || 'photo').replace(/\.\w+$/, '') + '.jpg' };
}

/** Let the user pick pictures (gallery or camera). */
export function pickImages({ multiple = true, camera = false } = {}) {
  return new Promise((resolve) => {
    const input = el(`<input type="file" accept="image/*" ${multiple ? 'multiple' : ''} ${camera ? 'capture="environment"' : ''} hidden />`);
    document.body.appendChild(input);
    input.addEventListener('change', () => { resolve([...input.files]); input.remove(); }, { once: true });
    input.addEventListener('cancel', () => { resolve([]); input.remove(); }, { once: true });
    input.click();
  });
}
