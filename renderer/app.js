import { Galaxy, MODES as BASE_MODES, WEB_MODE, KINDS, kindKey, topicHex } from './galaxy.js';
import { FORM_MODES, makeForms, savedView, activeItem } from './forms.js';
import { NEURAL_LOOKS as BRAIN_LOOKS } from './neural.js';
// The phone and desktop share the Brain mode. The desktop adds the particle controls.
const MODES = [...FORM_MODES, WEB_MODE, ...BASE_MODES.filter(m => !['brain', 'threads'].includes(m.id))].map((m, i) => ({ ...m, n: String(i + 1).padStart(2, '0') }));
import { createViews } from './views.js';
import { createAgents } from './agents.js';
import { createExplore } from './explore.js';
import { createWorkspace } from './workspace.js';
import { createTuner } from './tuner.js';
import { startTour } from './tour.js';
import { createModelPicker } from './modelpick.js';
import { marked } from '../node_modules/marked/lib/marked.esm.js';
import DOMPurify from '../node_modules/dompurify/dist/purify.es.mjs';

const api = window.nexus;
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
// DOMPurify's default URI rule, plus nexus-img: (images stored in your brain)
const URI_OK = /^(?:(?:(?:f|ht)tps?|mailto|tel|nexus-img):|[^a-z]|[a-z+.\-]+(?:[^a-z+.\-:]|$))/i;
const md = (s) => DOMPurify.sanitize(marked.parse(String(s || ''), { breaks: false, gfm: true }), { ALLOWED_URI_REGEXP: URI_OK });

// Images: stored once in brain/images and shown as nexus-img://i/<file>. Notes embed them as Markdown.
const imgUrl = (file) => `nexus-img://i/${file}`;
const NOTE_IMG_RE = /!\[([^\]]*)\]\(nexus-img:\/\/i\/(img_[a-z0-9]+\.(?:png|jpg|gif|webp))\)/g;
const plainBody = (s) => String(s || '').replace(NOTE_IMG_RE, (_, alt) => `[image${alt ? `: ${alt}` : ''}]`);

const LABEL = { claude: 'Claude', openai: 'ChatGPT', gemini: 'Gemini', nexus: 'Nexus', mcp: 'MCP', manual: 'You', 'claude-desktop': 'Claude Desktop', 'claude-code': 'Claude Code', 'gemini-cli': 'Gemini CLI', codex: 'Codex', ai: 'your AI' };
const label = (p) => LABEL[p] || p || 'Nexus';

const state = {
  mode: 'galaxy',
  kindMask: 255,
  selectedSeed: null,
  writingBack: null,
  testingSeed: null,
  brain: null,
  settings: null,
  provider: 'claude',
  chatId: null,
  streaming: false,
  attach: [], // images waiting in the chat box: { name, mime, data, w, h, url }
  tab: 'memories',
  query: '',
  listLimit: 200,
  detail: null, // {type, id}
  settingsSec: 'providers',
  models: {},
};

// ------------------------------------------------------------ time helpers
const DAY = 86400000;
function rel(ts) {
  if (!ts) return '';
  const d = Date.now() - ts;
  if (d < 60000) return 'just now';
  if (d < 3600000) return `${Math.round(d / 60000)} min ago`;
  if (d < DAY) return `${Math.round(d / 3600000)} h ago`;
  const days = Math.round(d / DAY);
  if (days === 1) return 'yesterday';
  if (days < 30) return `${days} days ago`;
  return new Date(ts).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}
const dateStr = (ts) => new Date(ts).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });

// ------------------------------------------------------------ galaxy
const tooltip = $('#tooltip');
const storedLook = (() => { try { return localStorage.getItem('nexus.look'); } catch { return null; } })();
const preferences = (() => {
  try {
    const looks = JSON.parse(localStorage.getItem('nexus.looks')) || {};
    const mode = localStorage.getItem('nexus.mode');
    const old = localStorage.getItem('nexus.brain') || looks.brain;
    const brain = mode === 'body' ? savedView(mode, looks.body) : savedView('brain', old);
    delete looks.body;
    looks.brain = brain.mode === 'brain' ? brain.look : 'neural';
    const target = ['body', 'brain'].includes(mode) ? brain : savedView(mode, looks[mode]);
    if (target.look) looks[target.mode] = target.look;
    return { mode: target.mode, looks };
  } catch { return { looks: {} }; }
})();
const galaxy = new Galaxy($('#galaxy'), {
  labelsEl: $('#labels'),
  look: storedLook === 'space' ? 'space' : 'graph',
  web3d: (() => { try { return localStorage.getItem('nexus.web3d') === '1'; } catch { return false; } })(),
  links: (() => { try { return localStorage.getItem('nexus.links') !== '0'; } catch { return true; } })(),
  hole: (() => { try { return { 0: false, 1: true }[localStorage.getItem('nexus.hole')] ?? null; } catch { return null; } })(),
  forms: makeForms(),
  formLooks: preferences.looks,
  onFps: (f) => { $('#fps').textContent = `${f} fps`; },
  onHover: (node, x, y) => {
    if (!node) { tooltip.classList.add('hidden'); return; }
    const it = node.item;
    const cl = clusterName(node.clusterId);
    if (node.kind === 'seed') {
      const [lab, color] = SEED_META[it.status] || SEED_META.untested;
      tooltip.innerHTML = `<div class="k"><span class="dot" style="background:${color}"></span>Idea · ${lab}</div><b>${esc(it.text)}</b>${it.why ? `<div style="color:#a4a4a4;margin-top:3px">${esc(trunc(it.why, 160))}</div>` : ''}`;
    } else if (node.kind === 'memory') {
      const kc = KINDS.find((k) => k.id === kindKey('memory', it))?.color || '#ccc';
      tooltip.innerHTML = `<div class="k"><span class="dot" style="background:${kc}"></span>${esc((it.kind || 'fact').replace('_', ' '))} · ${esc(cl)}</div>${esc(trunc(it.text, 180))}`;
    } else if (node.kind === 'note') {
      tooltip.innerHTML = `<div class="k"><span class="dot note"></span>Note · ${esc(cl)}${it.pinned ? ' · shared' : ''}</div><b>${esc(it.title || 'Untitled')}</b>${it.body ? `<div style="color:#a4a4a4;margin-top:3px">${esc(trunc(plainBody(it.body).replace(/\s+/g, ' '), 160))}</div>` : ''}`;
    } else {
      tooltip.innerHTML = `<div class="k"><span class="dot ${esc(it.provider || it.source)}"></span>${esc(label(it.provider || it.source))} chat · ${esc(cl)}</div><b>${esc(it.title)}</b>${it.summary ? `<div style="color:#a4a4a4;margin-top:3px">${esc(trunc(it.summary, 160))}</div>` : ''}`;
    }
    if (node.kind !== 'seed') {
      const c = galaxy.connectionsOf(node.id), named = (n) => trunc(n.item.title || n.item.text || 'Untitled', 46);
      const near = [...c.linked, ...c.related.map((r) => r.node)].slice(0, 2);
      const bits = [c.linked.length && `<i class="ln"></i>${c.linked.length} linked`, c.related.length && `<i class="ln dots"></i>${c.related.length} related`].filter(Boolean);
      const when = [`Saved ${dateStr(it.createdAt || node.t)}`, it.updatedAt - it.createdAt > 6e4 && `changed ${rel(it.updatedAt)}`, ...(it.tags || []).slice(0, 4).map((t) => `#${t}`)].filter(Boolean);
      tooltip.innerHTML += `<div class="tm">${esc(when.join(' · '))}</div>${bits.length ? `<div class="tl">${bits.map((x) => `<span>${x}</span>`).join('')}</div>${near.map((n) => `<div class="tn">${esc(named(n))}</div>`).join('')}` : ''}`;
    }
    tooltip.classList.remove('hidden');
    const r = tooltip.getBoundingClientRect();
    tooltip.style.left = `${Math.min(x + 14, innerWidth - r.width - 10)}px`;
    tooltip.style.top = `${Math.min(y + 14, innerHeight - r.height - 10)}px`;
  },
  onSelect: (node) => {
    if (!node) return;
    tooltip.classList.add('hidden');
    showDetail(node.kind, node.id);
  },
  onCluster: (id) => { galaxy.focusCluster(id); showDetail('cluster', id); },
  onPart: (t) => openPart(t),
  onReplay: (p, t) => onReplayUI(p, t),
  onSelectSeed: (seed) => { tooltip.classList.add('hidden'); selectSeed(seed.id, { scroll: true }); },
});

const trunc = (s, n) => (String(s).length > n ? `${String(s).slice(0, n - 1)}…` : String(s));
const clusterName = (id) => state.brain?.clusters.find((c) => c.id === id)?.name || 'Unsorted';
const byId = (id) => state.brain?.memories.find((m) => m.id === id) || state.brain?.chats.find((c) => c.id === id) || state.brain?.notes?.find((n) => n.id === id);

/** "today at 5:00 PM", "tomorrow at 9:00 AM", "Fri, Nov 20, 9:00 AM" */
function whenText(ts) {
  const d = new Date(ts);
  const now = new Date();
  const time = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const day = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((day(d) - day(now)) / 864e5);
  if (diff === 0) return `today at ${time}`;
  if (diff === 1) return `tomorrow at ${time}`;
  if (diff === -1) return `yesterday at ${time}`;
  return `${d.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })}, ${time}`;
}
const toLocalInput = (ms) => {
  const d = new Date(ms);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
};

// ------------------------------------------------------------ toasts
function toast(text, { kind = 'info', action, actions, ms = 4200, sticky = false } = {}) {
  const el = document.createElement('div');
  el.className = `toast ${kind}`;
  el.innerHTML = `<span>${esc(text)}</span>`;
  const list = [...(action ? [action] : []), ...(actions || [])];
  list.forEach((a, i) => {
    const b = document.createElement('button');
    b.className = `pill ${i === 0 ? 'primary' : ''}`;
    b.textContent = a.label;
    b.onclick = () => { a.run(); if (!a.keep) el.remove(); };
    el.appendChild(b);
  });
  if (list.length) ms = Math.max(ms, 9000);
  if (sticky) {
    const x = document.createElement('button');
    x.className = 'ghost';
    x.innerHTML = xIcon;
    x.onclick = () => el.remove();
    el.appendChild(x);
  }
  $('#toasts').appendChild(el);
  if (!sticky) setTimeout(() => { el.style.transition = 'opacity .4s'; el.style.opacity = '0'; setTimeout(() => el.remove(), 400); }, ms);
  return el;
}

// ------------------------------------------------------------ greeting + typer
const typer = { lines: [], i: 0, timer: null };
function renderGreeting() {
  const b = state.brain;
  const name = state.settings.name;
  const day = new Date().toLocaleDateString('en-US', { weekday: 'long' });
  $('#hello').textContent = `Happy ${day}, ${name}.`;
  $('#user-name').textContent = name;
  const d = b.digest;
  $('#since').textContent = b.meta.prevSeenAt ? `Since you were last here · ${rel(b.meta.prevSeenAt)}` : 'Your second brain, shared by every AI you use';
  const lines = [];
  const filled = b.clusters.filter((c) => b.memories.some((m) => m.clusterId === c.id) || b.chats.some((x) => x.clusterId === c.id)).length;
  const notes = b.notes || [];
  if (!b.memories.length && !b.chats.length && !notes.length) {
    lines.push('Your brain is empty. Import your ChatGPT, Claude or Gemini history, or just start talking.');
    lines.push('Every chat you have here becomes memories that all three AIs share.');
  } else {
    if (d.newMemories) lines.push(`${d.newMemories} new ${d.newMemories === 1 ? 'memory' : 'memories'} since your last visit${d.topCluster ? ` — ${d.topCluster} grew the most` : ''}.`);
    lines.push(`${b.memories.length} memories across ${filled} topics, from ${b.chats.length} conversations.`);
    const waiting = b.chats.filter((c) => c.distill === 'imported').length;
    if (waiting) lines.push(`${waiting} imported chats are waiting to be distilled into memories.`);
    const top = b.memories.slice().sort((a, c) => (c.recalls || 0) - (a.recalls || 0))[0];
    if (top?.recalls) lines.push(`Most recalled: "${trunc(top.text, 70)}"`);
    if (notes.length) lines.push(`${notes.length} ${notes.length === 1 ? 'note' : 'notes'} in your brain — every AI can read them.`);
    lines.push('Ask anything — Claude, ChatGPT and Gemini all share this memory.');
  }
  for (const r of (d.reminders || []).filter((x) => !x.done).reverse().slice(-3)) lines.unshift(`Reminder ${whenText(r.remindAt)}: ${trunc(r.title || 'note', 70)}`);
  renderHome();
  $('#empty-actions').classList.toggle('hidden', !!(b.memories.length || b.chats.length || notes.length));
  typer.lines = lines;
  typer.i = 0;
  if (!typer.timer) runTyper();
}

/** Under the greeting, until a chat is open: what to pick up, what needs a look, and something from the past. */
function renderHome() {
  const b = state.brain, el = $('#home');
  const chats = b.chats.filter((c) => c.messageCount !== 0).sort((x, y) => y.updatedAt - x.updatedAt).slice(0, 4);
  const old = b.memories.filter((m) => Date.now() - m.createdAt > 21 * 864e5 && ['fact', 'idea', 'decision', 'dead_end'].includes(kindOfEntry(m)));
  const past = old[Math.floor(Date.now() / 864e5) % (old.length || 1)]; // a different one each day
  const t = state.tidy, n = t ? t.same.length + t.differ.length + t.old.length : 0;
  const asks = b.memories.filter((m) => m.kind === 'question').length;
  const color = (e) => KINDS.find((k) => k.id === kindOfEntry(e)).color;
  el.innerHTML = [
    chats.length && `<section><h4>Pick up where you left off</h4>${chats.map((c) => `<button data-chat="${c.id}"><span>${esc(c.title)}</span><em>${esc(label(c.provider || c.source))} · ${rel(c.updatedAt)}</em></button>`).join('')}</section>`,
    past && `<section><h4>From your memory</h4><button class="past" data-mem="${past.id}"><b>${esc(trunc(past.text, 170))}</b><em>${esc(clusterName(past.clusterId))} · ${rel(past.createdAt)}</em></button></section>`,
    (n || asks) && `<section><h4>Worth a look</h4>${n ? `<button data-go="tidy"><span>${n} ${n === 1 ? 'thing' : 'things'} to tidy up</span><em>repeats, conflicts, old plans</em></button>` : ''}${asks ? `<button data-go="asks"><span>${asks} open ${asks === 1 ? 'question' : 'questions'}</span><em>you haven’t answered yet</em></button>` : ''}</section>`,
  ].filter(Boolean).join('');
}
$('#home').addEventListener('click', (e) => {
  const d = e.target.closest('button')?.dataset;
  if (!d) return;
  if (d.chat) { openChat(d.chat); galaxy.focusNode(d.chat); }
  else if (d.mem) { galaxy.focusNode(d.mem); showDetail('memory', d.mem); }
  else if (d.go === 'tidy') explore.open('tidy');
  else explore.open('cards', { kind: 'question' });
});

function runTyper() {
  const el = $('#typer-text');
  let line = typer.lines[typer.i % typer.lines.length] || '';
  let n = 0;
  let phase = 'type';
  const step = () => {
    if (phase === 'type') {
      n++;
      el.textContent = line.slice(0, n);
      if (n >= line.length) { phase = 'hold'; typer.timer = setTimeout(step, 4200); return; }
      typer.timer = setTimeout(step, 22 + Math.random() * 30);
    } else if (phase === 'hold') {
      phase = 'erase'; step();
    } else {
      n = Math.max(0, n - 3);
      el.textContent = line.slice(0, n);
      if (n === 0) {
        typer.i++;
        line = typer.lines[typer.i % typer.lines.length] || '';
        phase = 'type';
        typer.timer = setTimeout(step, 350);
        return;
      }
      typer.timer = setTimeout(step, 14);
    }
  };
  step();
}

// ------------------------------------------------------------ model chips
/** How an AI answers: "Claude Pro · Opus 5.5, High effort" */
const routeText = (p) => {
  const P = state.settings.providers[p];
  return `${P.mode === 'subscription' ? P.cli.status?.plan || P.cli.tool : 'API key'} · ${picker.text(p)}`;
};

const readyList = () => ['claude', 'openai', 'gemini'].filter((p) => state.settings.providers[p]?.ready);

function renderModelChips() {
  for (const b of $$('.model')) {
    const p = b.dataset.p;
    if (p === 'all') {
      const r = readyList();
      b.classList.toggle('on', state.provider === 'all');
      b.classList.toggle('nokey', r.length < 2);
      b.title = r.length >= 2 ? `Ask ${r.map(label).join(', ')} at once — the best answer is shown, and any AI that's out of usage is skipped` : 'Set up at least two AIs to compare their answers';
      continue;
    }
    const P = state.settings.providers[p];
    b.classList.toggle('on', p === state.provider);
    b.classList.toggle('nokey', !P?.ready);
    b.title = P?.ready ? `${label(p)} · ${routeText(p)}` : `Set up ${label(p)} in Settings (API key or your subscription)`;
  }
  picker.draw();
}

// which model and effort each AI uses: the line above the chat box, and Settings
const picker = createModelPicker({
  api, state, esc, label, openSettings, loadModels,
  applied: () => { renderModelChips(); if (!$('#settings').classList.contains('hidden') && state.settingsSec === 'providers') renderSettings(); },
});

$$('.model').forEach((b) => b.addEventListener('click', () => {
  const p = b.dataset.p;
  if (p === 'all' ? !readyList().length : !state.settings.providers[p].ready) { openSettings('providers'); return; }
  state.provider = p;
  renderModelChips();
  $('#input').focus();
}));

// ------------------------------------------------------------ chat thread
const messagesEl = $('#messages');

// The sidebar and assistant are docked beside the map, so the map only slides its centre
// to stay clear of a detail card floating over its right side.
function updateInset() {
  const detailOpen = !$('#detail').classList.contains('hidden');
  const stageW = $('#stage').clientWidth || innerWidth;
  const px = detailOpen && stageW > 760 && !detailEl.classList.contains('xwide') ? -((detailEl.offsetWidth || 380) + 12) : 0;
  document.body.classList.toggle('detail-open', detailOpen);
  document.documentElement.style.setProperty('--inset', `${px}px`);
  galaxy.setInset(0);
  galaxy.setFrame({ top: galaxy.fam ? 32 : 0, bottom: galaxy.fam ? 56 : 0 });
}

// ---- docked panels: the sidebar (Ctrl+P) and the assistant (Ctrl+J) remember whether they're open
function toggleAssist(force, { save = true } = {}) {
  const open = force ?? document.body.classList.contains('assist-off');
  document.body.classList.toggle('assist-off', !open);
  $('#assist-btn').classList.toggle('on', open);
  if (save) remember('nexus.assist', open ? '1' : '0');
  requestAnimationFrame(updateInset);
  if (open && force == null) $('#input').focus();
}
$('#assist-btn').addEventListener('click', () => toggleAssist());
$('#as-close').addEventListener('click', () => toggleAssist(false));
$('#chat-btn').addEventListener('click', () => { toggleAssist(true); newChat(); });
$('#search-btn').addEventListener('click', () => openPalette());

function setChatting(on) {
  document.body.classList.toggle('chatting', on);
  if (on) toggleAssist(true, { save: false });
  $('#thread').classList.toggle('hidden', !on);
  renderSeedsPanel();
  updateInset();
}

const msgText = new Map(); // message id -> text, for "Save as note" / "Copy"
const msgActions = new Map(); // message id -> what your AI did in Nexus
// hide <nexus-note>/<nexus-action> blocks while a reply streams in (complete or still arriving)
const hideBlocks = (t) => String(t || '').replace(/<nexus-(note|action)>[\s\S]*?(<\/nexus-\1>|$)/g, '');
function actionChips(m) {
  if (!m.actions?.length) return '';
  msgActions.set(m.id, m.actions);
  return `<div class="act-chips">${m.actions.map((a, i) => `<button class="act-chip ${a.ok ? '' : 'bad'} ${a.undone ? 'undone' : ''}" data-act-msg="${m.id}" data-act-i="${i}" title="${esc(a.ok ? (a.do === 'show' ? 'Light these again' : a.do === 'open' || a.do === 'table' ? 'Open it again' : a.label) : a.error || '')}"><i></i><span>${esc(a.label || a.do)}</span>${a.undoId && !a.undone ? '<em data-undo>Undo</em>' : ''}</button>`).join('')}</div>`;
}

// the model that wrote a reply, with its effort when one was picked (Gemini's names already say it)
const modelSpan = (m) => (m.model ? `<span>${esc(m.model)}${m.effort && !m.model.endsWith(`-${m.effort}`) ? `, ${esc(m.effort)} effort` : ''}</span>` : '');

function msgHTML(m) {
  if (m.role === 'user') {
    const pics = (m.images || []).map((im) => `<img src="${esc(im.url || imgUrl(im.file))}" alt="${esc(im.name || '')}" title="${esc(im.name || '')}" draggable="false" />`).join('');
    return `<div class="msg user" data-id="${m.id}">${pics ? `<div class="msg-imgs n${Math.min(m.images.length, 3)}">${pics}</div>` : ''}${m.content ? `<div class="bubble">${esc(m.content)}</div>` : ''}</div>`;
  }
  msgText.set(m.id, m.content);
  const p = m.provider || 'nexus';
  const a = m.all;
  const answered = a ? a.candidates.filter((c) => c.ok).length : 0;
  const cands = a ? a.candidates.map((c) => `<span class="cand-pill ${c.ok ? (c.provider === a.winner ? 'win' : 'ok') : 'off'}" title="${esc(c.ok ? `answered in ${((c.ms || 0) / 1000).toFixed(1)}s` : (c.error || 'no answer'))}"><span class="dot ${esc(c.provider)}"></span>${esc(label(c.provider))}${c.ok ? (c.provider === a.winner ? ' · picked' : '') : ' · skipped'}</span>`).join('') : '';
  const alts = a?.alternatives?.length
    ? `<details class="alts"><summary>See the other ${a.alternatives.length === 1 ? 'answer' : `${a.alternatives.length} answers`}</summary>${a.alternatives.map((x) => {
      if (x.content) msgText.set(`${m.id}:${x.provider}`, x.content);
      return `<div class="alt"><div class="who"><span class="dot ${esc(x.provider)}"></span><b>${esc(label(x.provider))}</b>${modelSpan(x)}${x.via ? `<span class="tag">${esc(x.via)}</span>` : ''}</div><div class="md">${md(x.content)}</div></div>`;
    }).join('')}</details>`
    : '';
  const notes = m.notes?.length
    ? `<div class="note-chips">${m.notes.map((n) => `<button class="note-chip" data-open-note="${n.id}"><span class="dot note"></span>Saved note: ${esc(n.title)}${n.remindAt ? ` · reminds you ${esc(whenText(n.remindAt))}` : ''}</button>`).join('')}</div>`
    : '';
  return `<div class="msg ai" data-id="${m.id}">
    <div class="who"><span class="dot ${esc(p)}"></span><b>${esc(label(p))}</b>${modelSpan(m)}${m.via ? `<span class="tag">${esc(m.via)}</span>` : ''}${a ? `<span class="tag gold">best of ${answered}</span>` : ''}</div>
    ${actionChips(m)}
    <div class="md">${md(m.content)}</div>
    ${a ? `${a.reason ? `<div class="pick">${esc(a.reason)}</div>` : ''}<div class="cands">${cands}</div>${alts}` : ''}
    ${notes}
    ${m.note ? `<div class="note">${esc(m.note)}</div>` : ''}
    <div class="msg-actions"><button data-save-note="${m.id}">Save as note</button><button data-copy="${m.id}">Copy</button></div>
  </div>`;
}

function allPendingHTML(list) {
  return `<div class="msg ai all-pending">
    <div class="who"><span class="dot all"></span><b>All AIs</b><span>asking ${list.length}…</span></div>
    <div class="board">${list.map((p) => `<div class="cand" data-p="${p}"><span class="dot ${p}"></span><b>${label(p)}</b><span class="st thinking-text">thinking…</span></div>`).join('')}</div>
    <div class="judge hidden"><span class="thinking"><i></i><i></i><i></i></span><span>Comparing the answers…</span></div>
  </div>`;
}

async function openChat(id) {
  const chat = state.brain.chats.find((c) => c.id === id);
  if (!chat) return;
  if (turn && turn.chatId !== id) leaveTurn();
  state.chatId = id;
  setChatting(true);
  const msgs = await api.getMessages(id);
  if (state.chatId !== id || turn) return; // another chat was opened meanwhile, or this one is on screen already
  $('#thread-title').textContent = chat.title;
  messagesEl.innerHTML = msgs.map(msgHTML).join('');
  state.shownCount = msgs.length;
  remoteTurn = null;
  if (turns.has(id)) joinTurn(turns.get(id));
  if (state.provider !== 'all' && chat.provider && state.settings.providers[chat.provider]?.ready) { state.provider = chat.provider; renderModelChips(); }
  requestAnimationFrame(() => { messagesEl.scrollTop = messagesEl.scrollHeight; });
  renderList();
}

async function reloadOpenChat() {
  const id = state.chatId;
  const msgs = await api.getMessages(id);
  if (state.chatId !== id || state.streaming) return;
  const nearBottom = messagesEl.scrollHeight - messagesEl.scrollTop - messagesEl.clientHeight < 120;
  messagesEl.innerHTML = msgs.map(msgHTML).join('');
  state.shownCount = msgs.length;
  remoteTurn = null;
  if (nearBottom) messagesEl.scrollTop = messagesEl.scrollHeight;
}

function newChat() {
  leaveTurn();
  state.chatId = null;
  messagesEl.innerHTML = '';
  $('#thread-title').textContent = 'New chat';
  setChatting(false);
  $('#input').focus();
}

function closeChat() {
  leaveTurn();
  state.chatId = null;
  setChatting(false);
  renderList();
}

// Answers being written right now. Each chat can have one, and you can leave a chat while its answer
// is still coming: it carries on, and is there (or still being written) when you come back.
const turns = new Map(); // chatId -> { chatId, provider, text, board }
let turn = null; // the one on screen
let streamEl = null;

const pendingHTML = (p) => (p === 'all'
  ? allPendingHTML(readyList())
  : `<div class="msg ai"><div class="who"><span class="dot ${p}"></span><b>${label(p)}</b><span>${esc(routeText(p))}</span></div><div class="md"><span class="thinking"><i></i><i></i><i></i></span></div></div>`);

/** Show an answer that's being written at the end of the open chat. */
function joinTurn(t) {
  const tmp = document.createElement('div');
  tmp.innerHTML = pendingHTML(t.provider);
  turn = t;
  streamEl = tmp.firstElementChild;
  messagesEl.appendChild(streamEl);
  state.streaming = true;
  updateSendBtn();
  if (t.text) renderStream();
  for (const e of t.board) showCandidate(e);
}
/** Stop showing it (it's finished, or another chat is being opened). */
function leaveTurn() {
  turn = null;
  streamEl = null;
  state.streaming = false;
  state.pendingUserEl = null;
  updateSendBtn();
}
let renderPending = false;
function renderStream() {
  if (renderPending) return;
  renderPending = true;
  requestAnimationFrame(() => {
    renderPending = false;
    if (!streamEl) return;
    const nearBottom = messagesEl.scrollHeight - messagesEl.scrollTop - messagesEl.clientHeight < 80;
    $('.md', streamEl).innerHTML = md(hideBlocks(turn.text));
    if (nearBottom) messagesEl.scrollTop = messagesEl.scrollHeight;
  });
}

/** Send what's in the chat box. If something breaks on the way, say so instead of just sitting there. */
async function send() {
  try { await sendMessage(); } catch (err) {
    console.error(err);
    leaveTurn();
    toast(`That didn’t send: ${err.message}`, { kind: 'error' });
  }
}

async function sendMessage() {
  const input = $('#input');
  const text = input.value.trim();
  if (state.streaming) { toast('Still answering. Send this when it’s done, or press the stop button first.'); return; }
  if (!text && !state.attach.length) return;
  const isAll = state.provider === 'all';
  const prov = isAll ? null : state.settings.providers[state.provider];
  if (isAll ? !readyList().length : !prov.ready) {
    toast(isAll ? 'Set up your AIs first: subscriptions or API keys.' : `Set up ${prov.label} first: your subscription or an API key.`, { action: { label: 'Open settings', run: () => openSettings('providers') } });
    return;
  }
  input.value = '';
  autosize();
  const sentImages = state.attach;
  state.attach = [];
  renderAttach();
  setChatting(true);
  if (!state.chatId) {
    messagesEl.innerHTML = '';
    $('#thread-title').textContent = trunc(text || (sentImages.length === 1 ? sentImages[0].name.replace(/\.\w+$/, '') : `${sentImages.length} images`), 48);
  }

  const tmp = document.createElement('div');
  tmp.innerHTML = msgHTML({ id: 'pending-user', role: 'user', content: text, images: sentImages.map((a) => ({ url: a.url, name: a.name })) });
  const userEl = tmp.firstElementChild;
  messagesEl.appendChild(userEl);
  const mine = { chatId: state.chatId, provider: state.provider, text: '', board: [] };
  if (mine.chatId) turns.set(mine.chatId, mine);
  joinTurn(mine);
  state.pendingUserEl = userEl;
  messagesEl.scrollTop = messagesEl.scrollHeight;
  const seed = state.testingSeed;
  state.testingSeed = null;

  let res;
  try {
    res = await api.send({
      chatId: state.chatId, text, provider: state.provider,
      images: sentImages.map(({ name, mime, data, w, h }) => ({ name, mime, data, w, h })),
    });
  } catch (err) { res = { ok: false, error: `Nexus ran into a problem: ${err.message}` }; } // never leave the chat box stuck on "answering"
  // never reached the chat (e.g. an unreadable image): put the images back in the box
  if (turn === mine && !res.ok && !res.chatId && sentImages.length) { state.attach = sentImages; renderAttach(); }
  for (const id of [mine.chatId, res.chatId]) if (turns.get(id) === mine) turns.delete(id);
  if (seed && res.chatId) api.updateSeed({ id: seed, patch: { chatId: res.chatId } });
  else if (seed && turn === mine) state.testingSeed = seed; // never got going: the next try still counts for it
  if (turn !== mine) { // you've moved to another chat: leave what's on screen alone
    if (!res.ok && res.error !== 'Stopped.') toast(`“${trunc(text, 40)}” wasn’t answered: ${res.error}`, { kind: 'error' });
    return;
  }
  state.streaming = false;
  state.shownCount = -1; // whatever the chat now holds is what's on screen
  updateSendBtn();
  if (res.chatId) state.chatId = res.chatId;
  if (res.message) {
    const tmp2 = document.createElement('div');
    tmp2.innerHTML = msgHTML(res.message);
    streamEl.replaceWith(tmp2.firstElementChild);
    if (res.message.actions?.length) applyActions(res.message.actions);
  } else if (streamEl) {
    const mdEl = $('.md', streamEl);
    if (mdEl) mdEl.innerHTML = '';
    $('.judge', streamEl)?.classList.add('hidden');
  }
  if (!res.ok) {
    const last = messagesEl.lastElementChild;
    const err = document.createElement('div');
    err.className = 'err';
    err.textContent = res.error;
    last?.appendChild(err);
    if (res.needsKey) openSettings('providers');
  }
  leaveTurn();
  messagesEl.scrollTop = messagesEl.scrollHeight;
}

function updateSendBtn() {
  const b = $('#send');
  b.classList.toggle('stop', state.streaming);
  b.innerHTML = state.streaming
    ? '<svg viewBox="0 0 24 24" width="12" height="12" fill="currentColor"><rect x="5" y="5" width="14" height="14" rx="2"/></svg>'
    : '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 19V5M5 12l7-7 7 7"/></svg>';
}

function autosize() {
  const t = $('#input');
  t.style.height = 'auto';
  t.style.height = `${Math.min(t.scrollHeight, 160)}px`;
}

$('#input').addEventListener('input', autosize);
$('#input').addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); send(); }
});
$('#send').addEventListener('click', () => { if (state.streaming) { if (state.chatId) api.stop(state.chatId); } else send(); });

// ------------------------------------------------------------ images: chat box, notes, viewer
const IMG_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'];
const isImageFile = (f) => /^image\//.test(f?.type || '') || /\.(png|jpe?g|gif|webp|bmp|avif|heic|heif)$/i.test(f?.name || '');
const MAX_EDGE = 2048;               // every AI accepts this size; larger images are scaled down
const MAX_IMG_BYTES = 3.5 * 1024 * 1024;
const MAX_ATTACH = 10;
let noteEditor = null; // { insertImages(files) } while a note is open
const smallX = '<svg viewBox="0 0 24 24" width="10" height="10" fill="none" stroke="currentColor" stroke-width="2.4"><path d="M6 6l12 12M18 6L6 18"/></svg>';

/** Read an image file or pasted blob. Anything over 2048 px or 3.5 MB is scaled down. */
async function prepImage(blob, name) {
  name = String(name || '').trim() || `Pasted image ${new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}.png`;
  let bmp;
  try { bmp = await createImageBitmap(blob); } catch { throw new Error(`Couldn't read ${name}. Use a PNG, JPG, GIF or WebP image.`); }
  const { width: w, height: h } = bmp;
  try {
    if (IMG_TYPES.includes(blob.type) && Math.max(w, h) <= MAX_EDGE && blob.size <= MAX_IMG_BYTES) {
      return { name, mime: blob.type, data: new Uint8Array(await blob.arrayBuffer()), w, h, url: URL.createObjectURL(blob) };
    }
    const s = Math.min(1, MAX_EDGE / Math.max(w, h));
    const cw = Math.max(1, Math.round(w * s));
    const ch = Math.max(1, Math.round(h * s));
    const canvas = new OffscreenCanvas(cw, ch);
    const g = canvas.getContext('2d');
    g.imageSmoothingQuality = 'high';
    let out = null;
    const base = name.replace(/\.\w+$/, '');
    if (blob.type !== 'image/jpeg') { // screenshots and graphics stay sharp as PNG when they fit
      g.drawImage(bmp, 0, 0, cw, ch);
      out = await canvas.convertToBlob({ type: 'image/png' });
      name = `${base}.png`;
    }
    if (!out || out.size > MAX_IMG_BYTES) {
      g.fillStyle = '#fff';
      g.fillRect(0, 0, cw, ch);
      g.drawImage(bmp, 0, 0, cw, ch);
      for (const q of [0.9, 0.8, 0.65, 0.5]) { out = await canvas.convertToBlob({ type: 'image/jpeg', quality: q }); if (out.size <= MAX_IMG_BYTES) break; }
      name = `${base}.jpg`;
    }
    return { name, mime: out.type, data: new Uint8Array(await out.arrayBuffer()), w: cw, h: ch, url: URL.createObjectURL(out) };
  } finally {
    bmp.close();
  }
}

const attachTray = $('#attach-tray');
function renderAttach() {
  attachTray.innerHTML = state.attach.map((a, i) => `<div class="att" title="${esc(a.name)}"><img src="${esc(a.url)}" alt="${esc(a.name)}" draggable="false" /><button class="att-x" data-i="${i}" title="Remove">${smallX}</button></div>`).join('');
  attachTray.classList.toggle('hidden', !state.attach.length);
  $('#composer').classList.toggle('has-att', state.attach.length > 0);
}

async function addAttachments(files) {
  const list = [...files].filter(isImageFile);
  for (const f of list) {
    if (state.attach.length >= MAX_ATTACH) { toast(`Up to ${MAX_ATTACH} images per message.`); break; }
    try { state.attach.push(await prepImage(f, f.name)); } catch (err) { toast(err.message, { kind: 'error' }); }
  }
  renderAttach();
  $('#input').focus();
}

attachTray.addEventListener('click', (e) => {
  const x = e.target.closest('.att-x');
  if (!x) return;
  e.stopPropagation();
  const [gone] = state.attach.splice(+x.dataset.i, 1);
  if (gone?.url) URL.revokeObjectURL(gone.url);
  renderAttach();
});

// one hidden file picker, shared by the chat box and the note editor
let pickFor = 'chat';
const imgInput = $('#img-input');
function pickImages(target) { pickFor = target; imgInput.value = ''; imgInput.click(); }
imgInput.addEventListener('change', async () => {
  const files = [...imgInput.files];
  if (!files.length) return;
  if (pickFor === 'note' && noteEditor) await noteEditor.insertImages(files);
  else await addAttachments(files);
});
$('#attach-btn').addEventListener('click', () => pickImages('chat'));

const pastedImages = (e) => [...(e.clipboardData?.files || [])].filter(isImageFile);
$('#input').addEventListener('paste', (e) => {
  const files = pastedImages(e);
  if (!files.length) return;
  if (!e.clipboardData.types.includes('text/plain')) e.preventDefault();
  addAttachments(files);
});

// full-size viewer for any image in a chat, note or the chat box
const lightbox = $('#lightbox');
function openLightbox(src, caption) {
  $('img', lightbox).src = src;
  $('.cap', lightbox).textContent = caption || '';
  lightbox.classList.remove('hidden');
}
const closeLightbox = () => { lightbox.classList.add('hidden'); $('img', lightbox).removeAttribute('src'); };
lightbox.addEventListener('click', closeLightbox);
document.addEventListener('click', (e) => {
  const img = e.target.closest('.msg-imgs img, .md img, .att img');
  if (!img || lightbox.contains(img)) return;
  e.preventDefault();
  openLightbox(img.src, img.alt);
});
window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !lightbox.classList.contains('hidden')) { e.stopImmediatePropagation(); e.preventDefault(); closeLightbox(); }
}, true);
$('#th-new').addEventListener('click', newChat);
$('#th-close').addEventListener('click', closeChat);
$('#th-distill').addEventListener('click', async () => {
  if (!state.chatId) return;
  toast('Distilling this chat into memories…');
  const r = await api.distillChat(state.chatId);
  if (!r.ok) toast(r.error, { kind: 'error' });
  else toast(`${r.added.length} new, ${r.updated.length} updated memories`, { kind: 'gold' });
});
$('#thread-title').addEventListener('dblclick', (e) => {
  if (!state.chatId) return;
  const el = e.currentTarget;
  el.contentEditable = 'true';
  el.focus();
  document.getSelection().selectAllChildren(el);
  const done = async () => {
    el.contentEditable = 'false';
    el.removeEventListener('blur', done);
    const t = el.textContent.trim();
    if (t) await api.renameChat({ id: state.chatId, title: t });
  };
  el.addEventListener('blur', done);
  el.addEventListener('keydown', (k) => { if (k.key === 'Enter') { k.preventDefault(); el.blur(); } });
});

api.on('chat:start', ({ chatId, userMessage, recalled, chat }) => {
  if (turn && (!state.chatId || state.chatId === chatId)) {
    state.chatId = chatId;
    turn.chatId = chatId;
    turns.set(chatId, turn);
    if (state.pendingUserEl) {
      state.pendingUserEl.dataset.id = userMessage.id;
      // swap the local previews for the saved copies
      const pics = $$('.msg-imgs img', state.pendingUserEl);
      (userMessage.images || []).forEach((im, i) => {
        if (!pics[i]) return;
        const old = pics[i].src;
        pics[i].src = imgUrl(im.file);
        if (old.startsWith('blob:')) setTimeout(() => URL.revokeObjectURL(old), 2000);
      });
      if (recalled?.length) {
        const b = document.createElement('button');
        b.className = 'recall';
        b.textContent = `Recalled ${recalled.length} ${recalled.length === 1 ? 'memory' : 'memories'}`;
        b.title = 'Light these on the map';
        b.onclick = () => lightEntries(recalled, 'Recalled for your question');
        state.pendingUserEl.appendChild(b);
      }
    }
    if (chat && !state.brain.chats.some((c) => c.id === chat.id)) state.brain.chats.push(chat);
  }
  if (recalled?.length) { galaxy.pulse(recalled); lightEntries(recalled, 'Recalled for your question', { stay: true }); }
});

api.on('chat:delta', ({ chatId, text }) => {
  const t = turns.get(chatId);
  if (!t) return;
  t.text += text;
  if (t === turn) renderStream();
});

// ------------------------------------------------------------ brain refresh
async function refreshBrain(evt = {}) {
  state.brain = await api.getBrain();
  galaxy.setData(state.brain, { animate: true });
  tuner.fresh();
  renderGreeting();
  renderList();
  renderCaption();
  renderLegendCounts();
  renderSeedsPanel();
  renderCounts();
  explore.refresh();
  if (state.detail?.type === 'note') { if (!byId(state.detail.id)) closeDetail(); }
  else if (state.detail) showDetail(state.detail.type, state.detail.id, { keepCamera: true });
  if (evt.addedNotes?.length) {
    setTimeout(() => galaxy.pulse(evt.addedNotes), 2800);
    if (evt.reason === 'chat') {
      const first = evt.addedNotes[0];
      toast(evt.addedNotes.length === 1 ? 'Saved to your notes' : `${evt.addedNotes.length} notes saved`, { kind: 'gold', action: { label: 'Open', run: () => showDetail('note', first) } });
    }
  }
  if (state.chatId) {
    const c = state.brain.chats.find((x) => x.id === state.chatId);
    if (c && document.activeElement !== $('#thread-title')) $('#thread-title').textContent = c.title;
    // changed on another device: deleted there, or new messages from your phone
    if (!state.streaming) {
      if (!c) { remoteTurn = null; closeChat(); }
      else if (state.shownCount === -1) state.shownCount = c.messageCount;
      else if (c.messageCount !== state.shownCount && (!remoteTurn || evt.reason === 'chat')) reloadOpenChat();
    }
  }
  if (evt.added?.length) {
    setTimeout(() => galaxy.pulse(evt.added), 2800);
    toast(`${evt.added.length} new ${evt.added.length === 1 ? 'memory' : 'memories'} added to your brain`, { kind: 'gold' });
  }
}

api.on('brain:changed', (evt) => { clearTimeout(refreshBrain.t); refreshBrain.t = setTimeout(() => refreshBrain(evt || {}), 120); });
api.on('distill:status', (s) => {
  $('#status').textContent = s.busy ? `Distilling${s.queued ? `, ${s.queued} left` : ''}…` : s.queued ? `${s.queued} waiting to distill` : '';
});
api.on('toast', (t) => toast(t.text, { kind: t.kind, action: t.noteId ? { label: 'Open', run: () => showDetail('note', t.noteId) } : t.update ? { label: 'Restart now', run: () => api.installUpdate() } : undefined }));
api.on('update:status', (u) => { state.update = u; if (state.settingsSec === 'updates' && !$('#settings').classList.contains('hidden')) renderSettings(); });
api.on('note:open', ({ id }) => showDetail('note', id));
api.on('chat:all', (e) => {
  const t = turns.get(e.chatId);
  t?.board.push(e);
  if (t && t === turn) showCandidate(e);
});
function showCandidate({ provider, state: st, ms, error }) {
  if (!streamEl || !streamEl.classList.contains('all-pending')) return;
  if (st === 'judging') { $('.judge', streamEl)?.classList.remove('hidden'); return; }
  const row = $(`.cand[data-p="${provider}"] .st`, streamEl);
  if (!row) return;
  row.classList.remove('thinking-text');
  if (st === 'done') { row.textContent = `answered · ${(ms / 1000).toFixed(1)}s`; row.classList.add('ok'); }
  if (st === 'failed') { row.textContent = `skipped — ${error || 'no answer'}`; row.title = error || ''; row.classList.add('off'); }
}
api.on('settings:changed', (s) => {
  state.settings = s;
  if (state.provider !== 'all' && !s.providers[state.provider]?.ready) {
    state.provider = ['claude', 'openai', 'gemini'].find((p) => s.providers[p].ready) || state.provider;
  }
  renderModelChips();
  if (!$('#settings').classList.contains('hidden') && ['providers', 'brain'].includes(state.settingsSec)) renderSettings();
});

// ------------------------------------------------------------ pages drawer
function togglePages(force, { save = true } = {}) {
  const open = force ?? $('#pages').classList.contains('hidden');
  $('#pages').classList.toggle('hidden', !open);
  document.body.classList.toggle('pages-open', open);
  $('#pages-btn').classList.toggle('on', open);
  if (save) remember('nexus.side', open ? '1' : '0');
  markRibbon();
  requestAnimationFrame(updateInset);
  if (open) renderList();
}
function openTab(tab) {
  state.tab = tab;
  state.listLimit = 200;
  $$('#tabs button').forEach((x) => x.classList.toggle('on', x.dataset.tab === tab));
  if ($('#pages').classList.contains('hidden')) togglePages(true); else renderList();
  markRibbon();
}
function markRibbon() {
  const side = !$('#pages').classList.contains('hidden');
  const cover = document.body.classList.contains('agents-open');
  $$('#ribbon [data-rib]').forEach((b) => {
    const r = b.dataset.rib;
    const on = cover ? r === 'agents' : (r === 'explore' && explore.isOpen()) || (side && r === state.tab) || (r === 'when' && state.detail?.type === 'when') || (r === 'table' && state.detail?.type === 'table')
      || (r === 'twin' && state.detail?.type === 'twin') || (r === 'graph' && state.detail?.type === 'brief' && !explore.isOpen());
    b.classList.toggle('on', on);
  });
}
$('#pages-btn').addEventListener('click', () => togglePages());
$('#pages-close').addEventListener('click', () => togglePages(false));
$('#ribbon').addEventListener('click', (e) => {
  const b = e.target.closest('[data-rib]');
  if (!b) return;
  const r = b.dataset.rib;
  if (r === 'agents') return agents.toggle();
  const covered = agents.isOpen();
  if (!['search', 'import', 'devices'].includes(r)) agents.close();
  if (r === 'explore') { if (covered) explore.open(); else explore.toggle(); return; }
  if (r === 'graph') {
    explore.close();
    if (state.detail?.type === 'brief') closeDetail(); else showDetail('brief', 'brief');
  }
  else if (r === 'journal' || r === 'review') explore.open(r);
  else if (r === 'search') openPalette();
  else if (['notes', 'memories', 'chats', 'clusters'].includes(r)) {
    if (state.tab === r && !covered && !$('#pages').classList.contains('hidden')) togglePages(false); else openTab(r);
  }
  else if (r === 'when') { if (state.detail?.type === 'when') closeDetail(); else showDetail('when', 'when'); }
  else if (r === 'table') { if (state.detail?.type === 'table') closeDetail(); else showDetail('table', { rows: 'topic', cols: 'month' }); }
  else if (r === 'twin') { if (state.detail?.type === 'twin') closeDetail(); else showDetail('twin', 'twin'); }
  else if (r === 'import') doImport();
  else if (r === 'devices') openSettings('devices');
  markRibbon();
});
$$('#tabs button').forEach((b) => b.addEventListener('click', () => openTab(b.dataset.tab)));
$('#search').addEventListener('input', (e) => { state.query = e.target.value.toLowerCase(); state.listLimit = 200; renderList(); });

const kindDot = (e) => { const k = KINDS.find((x) => x.id === kindOfEntry(e)); return `<i style="background:${k.color}" title="${k.label}"></i>`; };
/** The heading a row sits under: pinned first, then by how long ago it changed. */
function whenGroup(e) {
  if (e.pinned) return 'Pinned';
  const today = new Date().setHours(0, 0, 0, 0), t = e.updatedAt;
  if (t >= today) return 'Today';
  if (t >= today - 864e5) return 'Yesterday';
  if (t >= today - 6 * 864e5) return 'This week';
  return new Date(t).toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
}
const grouped = (list, one) => list.map((e, i) => (i && whenGroup(list[i - 1]) === whenGroup(e) ? '' : `<div class="when">${whenGroup(e)}</div>`) + one(e)).join('');

function renderList() {
  if ($('#pages').classList.contains('hidden') || !state.brain) return;
  const q = state.query;
  const list = $('#list');
  const b = state.brain;
  let html = '';
  let items = [];
  if (state.tab === 'memories') {
    items = b.memories.filter((m) => !q || m.text.toLowerCase().includes(q) || clusterName(m.clusterId).toLowerCase().includes(q))
      .sort((x, y) => (y.pinned - x.pinned) || y.updatedAt - x.updatedAt);
    html = grouped(items.slice(0, state.listLimit), (m) => `
      <div class="item ${state.detail?.id === m.id ? 'active' : ''}" data-type="memory" data-id="${m.id}">
        <div class="t">${kindDot(m)}${esc(m.text)}</div>
        <div class="m"><span>${esc(clusterName(m.clusterId))}</span><span>${esc(label(m.origin))}</span><span>${rel(m.updatedAt)}</span></div>
      </div>`);
    if (!items.length) html = `<div class="empty">${q ? 'No memories match.' : 'No memories yet.<br>Chat with any AI below, or import your history — Nexus distills each conversation into memories.'}</div>`;
  } else if (state.tab === 'notes') {
    items = (b.notes || []).filter((n) => !q || (n.title || '').toLowerCase().includes(q) || (n.body || '').toLowerCase().includes(q))
      .sort((x, y) => (y.pinned - x.pinned) || y.updatedAt - x.updatedAt);
    html = grouped(items.slice(0, state.listLimit), (n) => `
      <div class="item ${state.detail?.id === n.id ? 'active' : ''}" data-type="note" data-id="${n.id}">
        <div class="t"><b>${esc(n.title || 'Untitled')}</b></div>
        ${n.body ? `<div class="s">${esc(plainBody(n.body).replace(/\s+/g, ' ').slice(0, 220))}</div>` : ''}
        <div class="m">${n.pinned ? '<span class="tag gold">shared with every AI</span>' : ''}${n.remindAt ? `<span class="tag ${n.remindedAt ? '' : 'gold'}">${n.remindedAt ? 'reminded' : 'reminder'} · ${esc(whenText(n.remindAt))}</span>` : ''}<span>${rel(n.updatedAt)}</span>${n.source && n.source !== 'you' ? `<span>by ${esc(label(n.source))}</span>` : ''}</div>
      </div>`);
    if (!items.length) html = `<div class="empty">${q ? 'No notes match.' : 'No notes yet.<br>Write anything — every AI can read your notes.<br>You can also ask any AI in chat to “save a note” or “remind me”.'}</div>`;
  } else if (state.tab === 'chats') {
    items = b.chats.filter((c) => !q || c.title.toLowerCase().includes(q) || (c.summary || '').toLowerCase().includes(q))
      .sort((x, y) => y.updatedAt - x.updatedAt);
    html = grouped(items.slice(0, state.listLimit), (c) => {
      const p = c.provider || c.source;
      const st = { imported: '<span class="tag">not distilled</span>', queued: '<span class="tag gold">queued</span>', pending: '<span class="tag">distilling soon</span>', error: '<span class="tag" style="color:#ff9a9a">distill failed</span>' }[c.distill] || '';
      return `
      <div class="item ${state.chatId === c.id ? 'active' : ''}" data-type="chat" data-id="${c.id}">
        <div class="t"><b>${esc(c.title)}</b></div>
        ${c.summary ? `<div class="s">${esc(c.summary)}</div>` : ''}
        <div class="m"><span class="dot ${esc(p)}"></span><span>${esc(label(p))}</span><span>${c.messageCount} msgs</span><span>${rel(c.updatedAt)}</span>${st}</div>
      </div>`;
    });
    if (!items.length) html = `<div class="empty">${q ? 'No chats match.' : 'No conversations yet.'}</div>`;
  } else {
    const counts = new Map();
    for (const m of b.memories) counts.set(m.clusterId, (counts.get(m.clusterId) || 0) + 1);
    const ccounts = new Map();
    for (const c of b.chats) ccounts.set(c.clusterId, (ccounts.get(c.clusterId) || 0) + 1);
    items = b.clusters.filter((c) => !q || c.name.toLowerCase().includes(q))
      .sort((x, y) => ((counts.get(y.id) || 0) + (ccounts.get(y.id) || 0)) - ((counts.get(x.id) || 0) + (ccounts.get(x.id) || 0)));
    html = `<input class="field" id="new-topic" placeholder="+ New topic (Enter to add)" maxlength="40" style="width:calc(100% - 12px);margin:0 6px 6px">` + items.map((c) => `
      <div class="item" data-type="cluster" data-id="${c.id}">
        <div class="t"><i style="background:${topicHex(b.clusters.indexOf(c))}"></i><b>${esc(c.name)}</b></div>
        ${c.summary ? `<div class="s">${esc(c.summary)}</div>` : ''}
        <div class="m">${c.own ? '<span class="tag">yours</span>' : ''}<span>${counts.get(c.id) || 0} memories</span><span>${ccounts.get(c.id) || 0} chats</span></div>
      </div>`).join('');
  }
  if (items.length > state.listLimit) html += `<button class="pill more" id="more">Show more (${items.length - state.listLimit})</button>`;
  list.innerHTML = html;
  $('#more', list)?.addEventListener('click', () => { state.listLimit += 300; renderList(); });
  $('#new-topic', list)?.addEventListener('keydown', async (e) => {
    if (e.key !== 'Enter' || !e.target.value.trim()) return;
    const r = await api.createTopic(e.target.value);
    if (!r.ok) return toast(r.error, { kind: 'error' });
    clearTimeout(refreshBrain.t);
    await refreshBrain({ reason: 'edit' });
    showDetail('cluster', r.id);
  });
}

$('#list').addEventListener('click', (e) => {
  const it = e.target.closest('.item');
  if (!it) return;
  const { type, id } = it.dataset;
  if (type === 'chat') { openChat(id); galaxy.focusNode(id); showDetail('chat', id); }
  else if (type === 'memory') { galaxy.focusNode(id); showDetail('memory', id); }
  else if (type === 'note') { galaxy.focusNode(id); showDetail('note', id); }
  else { galaxy.focusCluster(id); showDetail('cluster', id); }
});

// ------------------------------------------------------------ what changed in a memory
// Word-level diff of the last two wordings: removed words struck through, new ones marked.
function wordDiff(a, b) {
  const A = String(a || '').split(/(\s+)/).filter(Boolean).slice(0, 400);
  const B = String(b || '').split(/(\s+)/).filter(Boolean).slice(0, 400);
  const n = A.length, m = B.length;
  const L = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) L[i][j] = A[i] === B[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
  let i = 0, j = 0, out = '';
  const del = [], ins = [];
  const flush = () => {
    if (del.length) out += `<del>${esc(del.join(''))}</del>`;
    if (ins.length) out += `<ins>${esc(ins.join(''))}</ins>`;
    del.length = 0; ins.length = 0;
  };
  while (i < n && j < m) {
    if (A[i] === B[j]) { flush(); out += esc(A[i]); i++; j++; }
    else if (L[i + 1][j] >= L[i][j + 1]) del.push(A[i++]);
    else ins.push(B[j++]);
  }
  while (i < n) del.push(A[i++]);
  while (j < m) ins.push(B[j++]);
  flush();
  return out;
}

// ------------------------------------------------------------ topic summaries
// The AI's reading of a topic, kept apart from your words; each line quotes what it rests on.
function originLabel(m) {
  const ch = (m.sources || []).map((s) => byId(s)).find(Boolean);
  if (ch) return `${label(ch.provider || ch.source)} chat`;
  return m.origin === 'manual' ? 'You' : label(m.origin);
}
function citeHTML(id) {
  const e = byId(id);
  if (!e) return '';
  const isChat = e.type === 'chat', isNote = e.type === 'note';
  const text = isChat ? e.title : isNote ? (e.title || plainBody(e.body)) : e.text;
  const who = isChat ? `${label(e.provider || e.source)} chat` : isNote ? 'Your note' : originLabel(e);
  const attr = isChat ? `data-open-chat="${e.id}"` : isNote ? `data-open-note="${e.id}"` : `data-open-mem="${e.id}"`;
  return `<button class="cite" ${attr}><span class="q">“${esc(trunc(text, 130))}”</span><span class="w">${esc(who)} · ${dateStr(e.createdAt || e.updatedAt)}</span></button>`;
}
function hubHTML(c) {
  const h = c.hub;
  const all = [...(h.what || []), ...(h.found || []), ...(h.todo || [])];
  const used = new Set(all.flatMap((s) => s.sources || [])).size;
  const sec = (title, list) => (list?.length
    ? `<div class="hub-sec"><h4>${title}</h4><ul>${list.map((s) => `<li data-src="${(s.sources || []).join(',')}" title="Light these entries"><p>${esc(s.text)}</p>${(s.sources || []).length ? `<div class="cites">${s.sources.slice(0, 3).map(citeHTML).join('')}${s.sources.length > 3 ? `<span class="more">+${s.sources.length - 3} more</span>` : ''}</div>` : ''}</li>`).join('')}</ul></div>`
    : '');
  return `<div class="hub">
    <div class="hub-note"><span class="dot" style="background:var(--gold)"></span>Topic summary · written by AI, kept separate from your own words</div>
    ${h.gist ? `<div class="hub-gist">${esc(h.gist)}</div>` : ''}
    ${sec('What it is', h.what)}${sec('What was found', h.found)}${sec('Still to do', h.todo)}
    <div class="hub-meta">Built ${rel(h.at)} · rests on ${used} ${used === 1 ? 'entry' : 'entries'} · choose a line to light what it came from</div>
  </div>`;
}

// ------------------------------------------------------------ detail card
const detailEl = $('#detail');
function closeDetail() {
  if (state.detail?.type === 'note') {
    const n = byId(state.detail.id);
    if (n && !n.title.trim() && !n.body.trim()) api.deleteNote(n.id); // drop untouched blank notes
  }
  detailEl.classList.remove('wide', 'xwide', 'tall');
  detailEl.classList.add('hidden');
  state.detail = null;
  noteEditor = null;
  galaxy.setFocus(null);
  galaxy.hold(null);
  updateInset();
  renderList();
  markRibbon();
}

function showDetail(type, id, { keepCamera = false } = {}) {
  const b = state.brain;
  if (state.detail?.type === 'note' && state.detail.id !== id) {
    const prev = byId(state.detail.id);
    if (prev && !prev.title.trim() && !prev.body.trim()) api.deleteNote(prev.id);
  }
  state.detail = { type, id };
  galaxy.hold(['memory', 'chat', 'note'].includes(type) ? id : null);
  noteEditor = null;
  setTimeout(markRibbon, 0);
  detailEl.classList.toggle('wide', type === 'note' || type === 'twin' || type === 'when');
  detailEl.classList.toggle('xwide', type === 'table');
  detailEl.classList.toggle('tall', type === 'when');
  if (type === 'brief') {
    galaxy.setFocus(null);
    detailEl.innerHTML = `<div class="panel-head"><b>Brief</b><button class="ghost" data-x aria-label="Close brief">${xIcon}</button></div><div class="d-body" id="brief-body"></div>`;
    detailEl.classList.remove('hidden');
    $('[data-x]', detailEl).onclick = closeDetail;
    workspace.renderBrief();
    updateInset(); renderList();
    return;
  }
  if (type === 'note') return showNoteEditor(id, { keepCamera });
  if (type === 'twin') return showTwin();
  if (type === 'when' || type === 'table' || type === 'part') {
    detailEl.classList.remove('hidden');
    if (type === 'when') views.renderWhen(detailEl); else if (type === 'part') views.renderPart(detailEl, id); else views.renderTable(detailEl, typeof id === 'object' ? id : null);
    updateInset();
    renderList();
    return;
  }
  let html = '';
  if (type === 'memory') {
    const m = b.memories.find((x) => x.id === id);
    if (!m) return closeDetail();
    if (!keepCamera) galaxy.setFocus(m.clusterId);
    const srcs = (m.sources || []).map((s) => b.chats.find((c) => c.id === s)).filter(Boolean);
    html = `
      <div class="panel-head"><div class="d-kicker"><span class="dot" style="background:${KINDS.find((k) => k.id === kindKey('memory', m))?.color || 'var(--gold)'}"></span>Memory · ${esc((m.kind || 'fact').replace('_', ' '))}</div><button class="ghost" data-x>${xIcon}</button></div>
      <div class="d-body">
        <div class="d-text" id="mem-text">${esc(m.text)}</div>
        ${m.revisions?.length ? `<div class="d-diff">${wordDiff(m.revisions[m.revisions.length - 1].text, m.text)}</div><div class="hint" style="margin-top:4px">Changed ${rel(m.updatedAt)}${m.lastBy && m.lastBy !== 'you' ? ` by ${esc(label(m.lastBy))}` : m.lastBy === 'you' ? ' by you' : ''}. The earlier wording stays in its history below.</div>` : ''}
        <dl class="d-grid">
          <dt>Topic</dt><dd><select class="field" id="mem-cluster" style="height:26px;width:100%">${b.clusters.map((c) => `<option ${c.id === m.clusterId ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select></dd>
          <dt>Importance</dt><dd><span class="imp" id="mem-imp">${[1, 2, 3, 4, 5].map((i) => `<button data-v="${i}" class="${i <= m.importance ? 'on' : ''}" title="${i}"></button>`).join('')}</span></dd>
          <dt>Learned via</dt><dd>${esc(label(srcs[0]?.provider || srcs[0]?.source || m.origin))}</dd>
          <dt>Added</dt><dd>${dateStr(m.createdAt)}${m.updatedAt - m.createdAt > 60000 ? ` · updated ${rel(m.updatedAt)}` : ''}</dd>
          <dt>Recalled</dt><dd>${m.recalls || 0} times${m.lastRecalledAt ? ` · last ${rel(m.lastRecalledAt)}` : ''}</dd>
        </dl>
        ${srcs.length ? `<div class="d-section">From conversations</div><div class="d-list">${srcs.map((c) => `<div class="item" data-open-chat="${c.id}"><div class="t">${esc(c.title)}</div><div class="m"><span class="dot ${esc(c.provider || c.source)}"></span>${esc(label(c.provider || c.source))} · ${rel(c.updatedAt)}</div></div>`).join('')}</div>` : ''}
        ${m.revisions?.length ? `<div class="d-section">Revisions · kept, dated (${m.revisions.length})</div><div class="d-list">${m.revisions.slice().reverse().map((r) => `<div class="rev"><span class="when">${dateStr(r.at)}</span><span class="was">${esc(r.text)}</span></div>`).join('')}</div>` : ''}
        <div class="d-actions">
          <button class="pill ${m.pinned ? 'primary' : ''}" id="mem-pin">${m.pinned ? 'Pinned to profile' : 'Pin to profile'}</button>
          <button class="pill" id="mem-path">Find a path</button>
          <button class="pill" id="mem-edit">Edit</button>
          <button class="pill danger" id="mem-del">Delete</button>
        </div>
      </div>`;
    detailEl.innerHTML = html;
    const textEl = $('#mem-text', detailEl);
    $('#mem-path', detailEl).onclick = () => { closeDetail(); explore.pathFrom(m); };
    $('#mem-edit', detailEl).onclick = (e) => {
      if (textEl.contentEditable === 'true') {
        textEl.contentEditable = 'false';
        e.target.textContent = 'Edit';
        api.updateMemory({ id, patch: { text: textEl.textContent } });
      } else {
        textEl.contentEditable = 'true';
        textEl.focus();
        e.target.textContent = 'Save';
      }
    };
    $('#mem-pin', detailEl).onclick = () => api.updateMemory({ id, patch: { pinned: !m.pinned } });
    $('#mem-del', detailEl).onclick = async (e) => {
      if (e.target.dataset.confirm !== '1') { e.target.dataset.confirm = '1'; e.target.textContent = 'Click again to delete'; return; }
      await api.deleteMemory(id);
      closeDetail();
    };
    $('#mem-cluster', detailEl).onchange = (e) => api.updateMemory({ id, patch: { cluster: e.target.value } });
    $$('#mem-imp button', detailEl).forEach((bt) => { bt.onclick = () => api.updateMemory({ id, patch: { importance: +bt.dataset.v } }); });
  } else if (type === 'chat') {
    const c = b.chats.find((x) => x.id === id);
    if (!c) return closeDetail();
    if (!keepCamera) galaxy.setFocus(c.clusterId);
    const mems = b.memories.filter((m) => m.sources?.includes(id));
    const p = c.provider || c.source;
    html = `
      <div class="panel-head"><div class="d-kicker"><span class="dot ${esc(p)}"></span>${esc(label(p))} conversation</div><button class="ghost" data-x>${xIcon}</button></div>
      <div class="d-body">
        <div class="d-title">${esc(c.title)}</div>
        <div class="d-sub">${c.summary ? esc(c.summary) : '<i>No summary yet — it will be written when this chat is distilled.</i>'}</div>
        <dl class="d-grid">
          <dt>Topic</dt><dd><select class="field" id="chat-cluster" style="height:26px;width:100%">${b.clusters.map((x) => `<option ${x.id === c.clusterId ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select></dd>
          <dt>Messages</dt><dd>${c.messageCount}</dd>
          <dt>Started</dt><dd>${dateStr(c.createdAt)}</dd>
          ${c.model ? `<dt>Model</dt><dd>${esc(c.model)}</dd>` : ''}
          ${c.importedFrom ? `<dt>Imported</dt><dd>${esc(c.importedFrom)}</dd>` : ''}
          ${c.distillError && c.distill === 'error' ? `<dt>Distill</dt><dd style="color:#ff9a9a">${esc(c.distillError)}</dd>` : ''}
        </dl>
        ${mems.length ? `<div class="d-section">Memories from this chat (${mems.length})</div><div class="d-list">${mems.map((m) => `<div class="item" data-open-mem="${m.id}"><div class="t">${esc(m.text)}</div></div>`).join('')}</div>` : ''}
        <div class="d-actions">
          <button class="pill primary" id="chat-open">Open conversation</button>
          <button class="pill" id="chat-distill">${c.distill === 'done' ? 'Re-distill' : 'Distill now'}</button>
          <button class="pill danger" id="chat-del">Delete</button>
        </div>
      </div>`;
    detailEl.innerHTML = html;
    $('#chat-open', detailEl).onclick = () => openChat(id);
    $('#chat-cluster', detailEl).onchange = (e) => api.setChatTopic({ id, cluster: e.target.value });
    $('#chat-distill', detailEl).onclick = async (e) => {
      e.target.textContent = 'Distilling…';
      const r = await api.distillChat(id);
      if (!r.ok) toast(r.error, { kind: 'error' });
    };
    $('#chat-del', detailEl).onclick = async (e) => {
      if (e.target.dataset.confirm !== '1') { e.target.dataset.confirm = '1'; e.target.textContent = 'Click again to delete'; return; }
      if (state.chatId === id) { state.chatId = null; setChatting(false); }
      await api.deleteChat(id);
      closeDetail();
    };
  } else if (type === 'cluster') {
    const c = b.clusters.find((x) => x.id === id);
    if (!c) return closeDetail();
    const mems = b.memories.filter((m) => m.clusterId === id).sort((x, y) => y.importance - x.importance || y.updatedAt - x.updatedAt);
    const chats = b.chats.filter((x) => x.clusterId === id).sort((x, y) => y.updatedAt - x.updatedAt);
    const cnotes = (b.notes || []).filter((x) => x.clusterId === id).sort((x, y) => y.updatedAt - x.updatedAt);
    const folders = [...new Map(b.chats.map((x) => x.cwd).filter((f) => f && !/[\\/]AppData[\\/]/i.test(f)).map((f) => [f.toLowerCase(), f])).values()].sort((x, y) => x.localeCompare(y));
    html = `
      <div class="panel-head"><div class="d-kicker">Topic · ${mems.length + chats.length + cnotes.length} ${mems.length + chats.length + cnotes.length === 1 ? 'entry' : 'entries'}</div><button class="ghost" data-x>${xIcon}</button></div>
      <div class="d-body">
        <div class="d-title">${esc(c.name)}</div>
        ${c.hub ? hubHTML(c) : `<div class="d-sub md" id="cl-sum">${c.summary ? md(c.summary) : '<i>No summary yet. Let an AI read everything in this topic and write one: what it covers, what you found and what’s still open, with each point linked to the entries behind it.</i>'}</div>`}
        <div class="d-actions">${c.hub ? '<button class="pill primary" id="hub-show">Highlight sources</button>' : ''}<button class="pill ${c.hub ? '' : 'primary'}" id="cl-synth">${c.hub || c.summary ? 'Rewrite summary' : 'Write summary'}</button>
        <button class="pill" id="cl-ask">Ask about this</button></div>
        ${`<div class="d-section">Project folder</div><div class="d-actions"><select class="field" id="cl-folder" style="height:28px;flex:1" title="Sessions from this folder (Claude Code, Codex) are filed here, with their memories">${['', ...new Set([...(c.folder ? [c.folder] : []), ...folders])].map((f) => `<option value="${esc(f)}" ${f === (c.folder || '') ? 'selected' : ''}>${f ? `${esc(f.split(/[\\/]/).pop())} (${esc(f)})` : 'No folder linked'}</option>`).join('')}<option value="__browse">Browse for a folder…</option></select></div>`}
        ${c.name.toLowerCase() === 'about me' ? '' : `<div class="d-actions"><select class="field" id="cl-into" style="height:28px;flex:1" title="Where its entries go">${b.clusters.filter((x) => x.id !== id).map((x) => `<option value="${x.id}" ${x.name === (c.name === 'Reference notes' ? 'Projects' : 'Reference notes') ? 'selected' : ''}>Move entries to ${esc(x.name)}</option>`).join('')}</select><button class="pill danger" id="cl-del">Delete topic</button></div>`}
        ${cnotes.length ? `<div class="d-section">Notes (${cnotes.length})</div><div class="d-list">${cnotes.slice(0, 40).map((x) => `<div class="item" data-open-note="${x.id}"><div class="t"><b>${esc(x.title || 'Untitled')}</b></div>${x.body ? `<div class="s">${esc(plainBody(x.body).replace(/\s+/g, ' ').slice(0, 140))}</div>` : ''}</div>`).join('')}</div>` : ''}
        ${mems.length ? `<div class="d-section">Memories (${mems.length})</div><div class="d-list">${mems.slice(0, 60).map((m) => `<div class="item" data-open-mem="${m.id}"><div class="t">${esc(m.text)}</div></div>`).join('')}</div>` : ''}
        ${chats.length ? `<div class="d-section">Conversations (${chats.length})</div><div class="d-list">${chats.slice(0, 40).map((x) => `<div class="item" data-open-chat="${x.id}"><div class="t">${esc(x.title)}</div><div class="m"><span class="dot ${esc(x.provider || x.source)}"></span>${esc(label(x.provider || x.source))} · ${rel(x.updatedAt)}</div></div>`).join('')}</div>` : ''}
      </div>`;
    detailEl.innerHTML = html;
    $('#cl-synth', detailEl).onclick = async (e) => {
      e.target.textContent = 'Reading the topic…';
      e.target.disabled = true;
      const r = await api.synthesize(id);
      if (!r.ok) { toast(r.error, { kind: 'error' }); e.target.textContent = 'Write summary'; e.target.disabled = false; }
    };
    // a topic summary: highlight what it rests on and draw its links
    const hubIds = (list) => [...new Set(list.flatMap((s) => s.sources || []))];
    $('#hub-show', detailEl)?.addEventListener('click', () => {
      const ids = hubIds([...(c.hub.what || []), ...(c.hub.found || []), ...(c.hub.todo || [])]);
      if (lightEntries(ids, `${c.name} · what its summary rests on`, { source: 'hub' })) { galaxy.focusCluster(c.id); galaxy.showTracts(c.id, ids); }
    });
    $$('.hub li[data-src]', detailEl).forEach((li) => li.addEventListener('click', (ev) => {
      if (ev.target.closest('[data-open-mem],[data-open-chat],[data-open-note]')) return;
      const ids = li.dataset.src.split(',').filter(Boolean);
      if (lightEntries(ids, `${c.name} · “${trunc(li.querySelector('p').textContent, 48)}”`, { source: 'hub' })) { galaxy.focusCluster(c.id); galaxy.showTracts(c.id, ids); }
    }));
    $('#cl-folder', detailEl)?.addEventListener('change', async (e) => {
      const browse = e.target.value === '__browse';
      const r = await api.linkTopicFolder({ id, folder: browse ? null : e.target.value || null, browse });
      if (r.canceled) return showDetail('cluster', id);
      if (!r.ok) return toast(r.error, { kind: 'error' });
      if (e.target.value) toast(`Linked. ${r.chats} ${r.chats === 1 ? 'chat' : 'chats'} and ${r.memories} ${r.memories === 1 ? 'memory' : 'memories'} moved into "${c.name}". New sessions from that folder will land here too.`);
    });
    $('#cl-del', detailEl)?.addEventListener('click', async (e) => {
      if (e.target.dataset.confirm !== '1') { e.target.dataset.confirm = '1'; e.target.textContent = 'Click again to delete'; return; }
      const r = await api.deleteTopic({ id, into: $('#cl-into', detailEl).value });
      if (!r.ok) return toast(r.error, { kind: 'error' });
      closeDetail();
      toast(`Deleted "${c.name}". ${r.moved} ${r.moved === 1 ? 'entry' : 'entries'} moved to ${r.into}.`);
    });
    $('#cl-ask', detailEl).onclick = () => {
      newChat();
      $('#input').value = `What do you know about my ${c.name.toLowerCase()}? Give me a quick briefing and anything I should follow up on.`;
      autosize();
      $('#input').focus();
    };
  }
  if (type === 'memory' || type === 'chat') $('.d-body > .d-actions', detailEl)?.insertAdjacentHTML('beforebegin', relatedHTML(id));
  detailEl.classList.remove('hidden');
  updateInset();
  $('[data-x]', detailEl).onclick = closeDetail;
  $$('[data-open-chat]', detailEl).forEach((el) => { el.onclick = () => { openChat(el.dataset.openChat); showDetail('chat', el.dataset.openChat); galaxy.focusNode(el.dataset.openChat); }; });
  $$('[data-open-note]', detailEl).forEach((el) => { el.onclick = () => { galaxy.focusNode(el.dataset.openNote); showDetail('note', el.dataset.openNote); }; });
  $$('[data-open-mem]', detailEl).forEach((el) => { el.onclick = () => { galaxy.focusNode(el.dataset.openMem); showDetail('memory', el.dataset.openMem); }; });
  renderList();
}
/** The entries an entry is related to (the dotted links on the map), with the words they share. */
function relatedHTML(id) {
  const { related } = galaxy.connectionsOf(id);
  if (!related.length) return '';
  const row = ({ node, why }) => {
    const it = node.item;
    const title = node.kind === 'memory' ? it.text : it.title || 'Untitled';
    const attr = { memory: 'data-open-mem', chat: 'data-open-chat', note: 'data-open-note' }[node.kind];
    return `<div class="item" ${attr}="${esc(node.id)}"><div class="t">${esc(trunc(title, 130))}</div><div class="m"><span class="dot" style="background:${KINDS[node.kindIdx].color}"></span>${esc(clusterName(node.clusterId))}${why.length ? ` · both mention ${esc(why.join(', '))}` : ''}</div></div>`;
  };
  return `<div class="d-section">Related (${related.length})</div><div class="d-list">${related.map(row).join('')}</div>`;
}

// ------------------------------------------------------------ notes
function showNoteEditor(id, { keepCamera = false } = {}) {
  const b = state.brain;
  const n = (b.notes || []).find((x) => x.id === id);
  if (!n) return closeDetail();
  if (!keepCamera) galaxy.setFocus(n.clusterId);
  const by = n.source && n.source !== 'you' ? `Written by ${label(n.source)}${n.fromChat ? ' in a chat' : ''}. ` : '';
  detailEl.innerHTML = `
    <div class="panel-head"><div class="d-kicker"><span class="dot note"></span>Note · <span id="note-state">saved</span></div><button class="ghost" data-x>${xIcon}</button></div>
    <div class="d-body note-body">
      <input class="note-title" id="note-title" placeholder="Title" value="${esc(n.title)}" />
      <div class="note-tools">
        <div class="seg note-seg"><button data-view="write" class="on">Write</button><button data-view="preview">Preview</button></div>
        <button class="pill" id="note-img" title="Add images (you can also paste or drop them into the note)"><svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="3" y="4" width="18" height="16" rx="3"/><circle cx="9" cy="10" r="1.8"/><path d="M21 16l-5.5-5.5L6 20"/></svg>Add image</button>
      </div>
      <textarea class="note-text" id="note-text" placeholder="Write anything: ideas, lists, plans, things to remember. Paste or drop images in too. Every AI can read your notes.">${esc(n.body)}</textarea>
      <div class="md note-preview hidden" id="note-preview"></div>
      <div class="note-imgs hidden" id="note-imgs"></div>
      <dl class="d-grid">
        <dt>Topic</dt><dd><select class="field" id="note-cluster" style="height:26px;width:100%">${b.clusters.map((c) => `<option ${c.id === n.clusterId ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select></dd>
        <dt>Share</dt><dd><label class="toggle"><input type="checkbox" id="note-pin" ${n.pinned ? 'checked' : ''}/> Give to every AI in every chat</label></dd>
        <dt>Remind me</dt><dd class="remind-row"><input type="datetime-local" class="field" id="note-remind" value="${n.remindAt ? toLocalInput(n.remindAt) : ''}" />${n.remindAt ? '<button class="pill" id="note-remind-clear">Clear</button>' : ''}</dd>
      </dl>
      ${n.remindAt && n.remindedAt ? `<div class="hint" style="margin-top:-6px">Reminded you ${esc(whenText(n.remindedAt))}.</div>` : ''}
      <div class="d-actions"><button class="pill primary" id="note-ask">Ask AI about this note</button><button class="pill danger" id="note-del">Delete</button></div>
      <div class="hint">${by}Saved automatically. Unshared notes still reach the AIs whenever they're relevant to what you ask.</div>
      ${relatedHTML(id)}
    </div>`;
  $$('[data-open-chat]', detailEl).forEach((el) => { el.onclick = () => { openChat(el.dataset.openChat); showDetail('chat', el.dataset.openChat); galaxy.focusNode(el.dataset.openChat); }; });
  $$('[data-open-note]', detailEl).forEach((el) => { el.onclick = () => { galaxy.focusNode(el.dataset.openNote); showDetail('note', el.dataset.openNote); }; });
  $$('[data-open-mem]', detailEl).forEach((el) => { el.onclick = () => { galaxy.focusNode(el.dataset.openMem); showDetail('memory', el.dataset.openMem); }; });
  detailEl.classList.remove('hidden');
  updateInset();
  renderList();
  const title = $('#note-title', detailEl);
  const text = $('#note-text', detailEl);
  const stateEl = $('#note-state', detailEl);
  const grow = () => { text.style.height = 'auto'; text.style.height = `${Math.min(Math.max(text.scrollHeight, 180), window.innerHeight * 0.5)}px`; };
  grow();
  let t = null;
  const save = (patch) => api.updateNote({ id, patch }).then(() => { stateEl.textContent = 'saved'; });
  const queue = () => {
    stateEl.textContent = 'saving…';
    clearTimeout(t);
    t = setTimeout(() => {
      const local = byId(id);
      if (local) { local.title = title.value; local.body = text.value; }
      save({ title: title.value, body: text.value });
    }, 500);
  };
  const pv = $('#note-preview', detailEl);
  const imgsEl = $('#note-imgs', detailEl);
  const previewing = () => !pv.classList.contains('hidden');
  const refreshPreview = () => { if (previewing()) pv.innerHTML = text.value.trim() ? md(text.value) : '<i>Nothing written yet.</i>'; };
  // thumbnails of the note's images under the text (the preview shows them inline instead)
  const renderNoteImgs = () => {
    const list = [...text.value.matchAll(NOTE_IMG_RE)];
    imgsEl.innerHTML = list.map((m) => `<div class="att" title="${esc(m[1])}"><img src="${imgUrl(m[2])}" alt="${esc(m[1])}" draggable="false" /><button class="att-x" data-rm="${m[2]}" title="Remove from note">${smallX}</button></div>`).join('');
    imgsEl.classList.toggle('hidden', !list.length || previewing());
  };
  const changed = () => { grow(); renderNoteImgs(); refreshPreview(); queue(); };
  noteEditor = {
    async insertImages(files) {
      const parts = [];
      for (const f of [...files].filter(isImageFile)) {
        try {
          const p = await prepImage(f, f.name);
          URL.revokeObjectURL(p.url);
          const r = await api.saveImage({ name: p.name, data: p.data, w: p.w, h: p.h });
          if (r.ok) parts.push(`![${r.name}](${r.url})`); else toast(r.error, { kind: 'error' });
        } catch (err) { toast(err.message, { kind: 'error' }); }
      }
      if (!parts.length || !text.isConnected) return;
      const a = text.selectionStart ?? text.value.length;
      const b = text.selectionEnd ?? a;
      const before = text.value.slice(0, a);
      const after = text.value.slice(b);
      const ins = (before && !before.endsWith('\n') ? '\n' : '') + parts.join('\n') + (after.startsWith('\n') ? '' : '\n');
      text.value = before + ins + after;
      text.setSelectionRange((before + ins).length, (before + ins).length);
      changed();
    },
  };
  renderNoteImgs();
  title.addEventListener('input', queue);
  text.addEventListener('input', changed);
  for (const el of [title, text]) {
    el.addEventListener('paste', (e) => {
      const files = pastedImages(e);
      if (!files.length) return;
      if (!e.clipboardData.types.includes('text/plain')) e.preventDefault();
      noteEditor?.insertImages(files);
    });
  }
  $('#note-img', detailEl).onclick = () => pickImages('note');
  imgsEl.addEventListener('click', (e) => {
    const x = e.target.closest('[data-rm]');
    if (!x) return;
    e.stopPropagation();
    const file = x.dataset.rm;
    text.value = text.value.replace(NOTE_IMG_RE, (whole, _alt, f) => (f === file ? '' : whole)).replace(/\n{3,}/g, '\n\n');
    changed();
  });
  $$('.note-seg button', detailEl).forEach((bt) => bt.onclick = () => {
    const preview = bt.dataset.view === 'preview';
    $$('.note-seg button', detailEl).forEach((x) => x.classList.toggle('on', x === bt));
    text.classList.toggle('hidden', preview);
    pv.classList.toggle('hidden', !preview);
    refreshPreview();
    renderNoteImgs();
  });
  $('#note-cluster', detailEl).onchange = (e) => save({ cluster: e.target.value });
  $('#note-pin', detailEl).onchange = (e) => save({ pinned: e.target.checked });
  $('#note-remind', detailEl).onchange = (e) => {
    const ms = e.target.value ? new Date(e.target.value).getTime() : null;
    save({ remindAt: ms }).then(() => ms && toast(`I'll remind you ${whenText(ms)}`, { kind: 'gold' }));
  };
  $('#note-remind-clear', detailEl)?.addEventListener('click', () => save({ remindAt: null }).then(() => refreshBrain().then(() => showDetail('note', id))));
  $('#note-ask', detailEl).onclick = async () => {
    newChat();
    $('#input').value = `About my note "${title.value || 'Untitled'}": `;
    autosize();
    // bring the note's images along so the AI can see them
    const seen = new Set();
    for (const m of text.value.matchAll(NOTE_IMG_RE)) {
      if (seen.has(m[2]) || state.attach.length >= MAX_ATTACH) continue;
      seen.add(m[2]);
      const r = await api.readImage(m[2]);
      if (!r?.mime) continue;
      state.attach.push({ name: m[1] || 'image', mime: r.mime, data: r.data, url: URL.createObjectURL(new Blob([r.data], { type: r.mime })) });
    }
    renderAttach();
    $('#input').focus();
  };
  $('#note-del', detailEl).onclick = async (e) => {
    if (e.target.dataset.confirm !== '1') { e.target.dataset.confirm = '1'; e.target.textContent = 'Click again to delete'; return; }
    await api.deleteNote(id);
    state.detail = null;
    closeDetail();
  };
  $('[data-x]', detailEl).onclick = closeDetail;
  if (!n.title && !n.body) title.focus();
}

async function newNote(seed = {}) {
  const n = await api.addNote({ title: seed.title || '', body: seed.body || '', cluster: seed.cluster });
  state.brain = await api.getBrain();
  galaxy.setData(state.brain, { animate: true });
  if (!seed.quiet) showDetail('note', n.id);
  return n;
}
$('#note-btn').addEventListener('click', () => newNote());
$('#add-note').addEventListener('click', () => newNote());

// ------------------------------------------------------------ talk to it: what your AI did in Nexus
function openView(v) {
  if (v === 'when') showDetail('when', 'when');
  else if (v === 'table') showDetail('table', {});
  else if (MODES.some((m) => m.id === v)) setMode(v);
  else explore.open(v);
}
function runAction(a, { fresh = false, prevMode = state.mode } = {}) {
  if (!a.ok) return;
  if (a.do === 'show') lightEntries(a.ids || [], a.short || a.label, { source: 'ai', from: a.from, to: a.to, undo: fresh ? () => { if (state.mode !== prevMode) setMode(prevMode); } : null });
  else if (a.do === 'open') openView(a.view);
  else if (a.do === 'table') showDetail('table', { rows: a.rows, cols: a.cols, form: a.form });
}
function applyActions(list) {
  const prevMode = state.mode;
  for (const a of list) {
    if (!a.ok) { toast(`${a.label}: ${a.error}`, { kind: 'error' }); continue; }
    if (a.undoId) toast(a.label, { kind: 'gold', ms: 14000, action: { label: 'Undo', run: () => undoAction(a) } });
    else runAction(a, { fresh: true, prevMode });
  }
}
async function undoAction(a) {
  if (!a?.undoId || a.undone) return;
  const r = await api.undoAction(a.undoId);
  if (!r.ok) { toast(r.error, { kind: 'error' }); return; }
  a.undone = true;
  $$(`.act-chip em[data-undo]`).forEach((em) => { const b = em.closest('.act-chip'); const list = msgActions.get(b.dataset.actMsg); if (list?.[Number(b.dataset.actI)] === a) { em.remove(); b.classList.add('undone'); } });
  toast('Undone.');
}

messagesEl.addEventListener('click', async (e) => {
  const chip = e.target.closest('.act-chip');
  if (chip) {
    const a = msgActions.get(chip.dataset.actMsg)?.[Number(chip.dataset.actI)];
    if (!a) return;
    if (e.target.closest('[data-undo]')) { undoAction(a); return; }
    runAction(a);
    return;
  }
  const save = e.target.closest('[data-save-note]');
  const copy = e.target.closest('[data-copy]');
  const open = e.target.closest('[data-open-note]');
  if (open) { galaxy.focusNode(open.dataset.openNote); showDetail('note', open.dataset.openNote); return; }
  if (copy) { await api.copy(msgText.get(copy.dataset.copy) || ''); toast('Copied'); return; }
  if (save) {
    const chat = state.brain.chats.find((c) => c.id === state.chatId);
    const n = await newNote({ title: chat?.title || 'From a chat', body: msgText.get(save.dataset.saveNote) || '', quiet: true });
    toast('Saved to your notes', { kind: 'gold', action: { label: 'Open', run: () => showDetail('note', n.id) } });
  }
});

const xIcon = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.7"><path d="M6 6l12 12M18 6L6 18"/></svg>';

$('#add-memory').addEventListener('click', () => {
  openSettings('profile');
  setTimeout(() => $('#p-fact')?.focus(), 50);
});

// ------------------------------------------------------------ settings
function openSettings(sec = state.settingsSec) {
  state.settingsSec = sec;
  $('#settings').classList.remove('hidden');
  $$('#settings-nav button').forEach((b) => b.classList.toggle('on', b.dataset.sec === sec));
  renderSettings();
}
function closeSettings() { $('#settings').classList.add('hidden'); }
$('#settings-btn').addEventListener('click', () => openSettings());
$('#settings-close').addEventListener('click', closeSettings);
$('#settings').addEventListener('mousedown', (e) => { if (e.target.id === 'settings') closeSettings(); });
$$('#settings-nav button').forEach((b) => b.addEventListener('click', () => openSettings(b.dataset.sec)));

const KEY_URL = {
  claude: 'https://console.anthropic.com/settings/keys',
  openai: 'https://platform.openai.com/api-keys',
  gemini: 'https://aistudio.google.com/apikey',
};

async function loadModels(p) {
  if (!state.settings.providers[p].hasKey) return;
  const r = await api.listModels(p);
  if (r.ok) { state.models[p] = r.models; if (state.settingsSec === 'providers' || state.settingsSec === 'brain') renderSettings(); }
  else state.models[p] = { error: r.error };
}

function modelSelect(p, current, id) {
  const list = state.models[p];
  if (Array.isArray(list) && list.length) {
    const has = list.some((m) => m.id === current);
    return `<select class="field" id="${id}">${has ? '' : `<option value="${esc(current)}">${esc(current)}</option>`}${list.map((m) => `<option value="${esc(m.id)}" ${m.id === current ? 'selected' : ''}>${esc(m.name && m.name !== m.id ? `${m.name} (${m.id})` : m.id)}</option>`).join('')}</select>`;
  }
  return `<input class="field" id="${id}" value="${esc(current)}" placeholder="model id" />`;
}

function providerCard(p, P) {
  const sub = P.mode === 'subscription';
  const st = P.cli.status;
  const err = state.models[p]?.error;
  let right;
  if (sub) {
    right = !st ? '<span class="hint" style="margin:0">Checking…</span>'
      : !st.installed ? '<span class="warn">● not installed</span>'
        : st.signedIn ? `<span class="ok">● signed in · ${esc(st.plan || P.cli.tool)}</span>`
          : '<span class="warn">● not signed in</span>';
  } else {
    right = P.hasKey ? `<span class="ok">● connected · ${esc(P.keyHint)}</span>` : `<a class="link" data-url="${KEY_URL[p]}">Get a key ↗</a>`;
  }
  const seg = `<div class="seg"><button data-mode="${p}:subscription" class="${sub ? 'on' : ''}">Subscription</button><button data-mode="${p}:api" class="${sub ? '' : 'on'}">API key</button></div>`;
  let inner;
  if (sub) {
    let action = '';
    if (st && !st.installed) action = `<button class="pill primary" data-install="${p}">Install ${esc(P.cli.tool)}</button>`;
    else if (st && !st.signedIn) action = `<button class="pill primary" data-signin="${p}">Sign in</button>`;
    else if (st) action = `<button class="pill" data-signin="${p}">Switch account</button>`;
    inner = `
      <div class="hint" style="margin-top:10px">Uses ${esc(P.cli.plan)} through ${esc(P.cli.tool)}, running in the background with its tools turned off. Replies count toward your plan's usage limits and take a few seconds longer to start.${st?.detail ? `<br><span class="warn">${esc(st.detail)}</span>` : ''}</div>
      <div class="row">${action}<button class="pill" data-recheck="${p}">Check again</button></div>
      ${picker.settingsRows(p)}
      <div class="row">${P.hasKey
        ? `<span class="ok" style="flex:1">● Backup API key saved (${esc(P.keyHint)}). It answers whenever the subscription can't.</span><button class="pill danger" data-clearkey="${p}">Remove key</button>`
        : `<input class="field" type="password" id="key-${p}" placeholder="Optional backup API key, used if the subscription can't answer" /><button class="pill" data-savekey="${p}">Save key</button>`}</div>
      ${!P.hasKey && p === 'gemini' ? `<div class="hint">Gemini API keys are free from <a class="link" data-url="${KEY_URL.gemini}">Google AI Studio ↗</a> (with daily limits), no card needed.</div>` : ''}
      ${st && st.installed && !st.signedIn ? `<div class="hint">A terminal window opens. Follow the steps there${p === 'gemini' ? ' (choose “Sign in with Google”; once it says you’re signed in, type /quit)' : ''}, then click Check again.</div>` : ''}
      ${st && !st.installed ? `<div class="hint">Runs <code>${esc(P.cli.install)}</code> in a terminal window. When it finishes, sign in and click Check again.${p === 'gemini' ? ' Google now steers Gemini CLI users to <a class="link" data-url="https://antigravity.google/">Antigravity CLI ↗</a>, which Nexus uses automatically once it is installed.' : ''}</div>` : ''}`;
  } else {
    inner = `
      <div class="row"><input class="field" type="password" id="key-${p}" placeholder="${P.hasKey ? 'Replace key…' : `Paste your ${P.vendor} API key`}" />
        <button class="pill primary" data-savekey="${p}">Save key</button>${P.hasKey ? `<button class="pill danger" data-clearkey="${p}">Remove</button>` : ''}</div>
      ${picker.settingsRows(p)}
      ${p === 'gemini' && !P.hasKey ? '<div class="hint">Gemini API keys are free from Google AI Studio (with daily limits), no card needed.</div>' : ''}
      ${err ? `<div class="hint" style="color:#ff9a9a">${esc(err)}</div>` : ''}`;
  }
  return `<div class="card">
    <div class="card-h"><span class="dot ${p}"></span><b>${P.label}</b><small>${P.vendor}</small><div class="right">${right}</div></div>
    ${seg}${inner}
  </div>`;
}

function wireProviderCards(body) {
  const refresh = () => { renderModelChips(); renderSettings(); };
  $$('[data-mode]', body).forEach((b) => b.onclick = async () => {
    const [p, mode] = b.dataset.mode.split(':');
    if (state.settings.providers[p].mode === mode) return;
    state.settings = await api.setMode({ provider: p, mode });
    if (mode === 'api' && state.settings.providers[p].hasKey && !state.models[p]) loadModels(p);
    refresh();
  });
  $$('[data-signin]', body).forEach((b) => b.onclick = () => {
    const P = state.settings.providers[b.dataset.signin];
    api.cliSignIn(b.dataset.signin);
    toast(`Finish signing in to ${P.cli.tool} in the window that opened, then click Check again.`, { ms: 8000 });
  });
  $$('[data-install]', body).forEach((b) => b.onclick = () => {
    const P = state.settings.providers[b.dataset.install];
    api.cliInstall(b.dataset.install);
    toast(`Installing ${P.cli.tool} in a terminal window. Click Check again when it's done.`, { ms: 8000 });
  });
  $$('[data-recheck]', body).forEach((b) => b.onclick = async () => {
    b.textContent = 'Checking…';
    state.settings = await api.cliStatus(b.dataset.recheck);
    refresh();
  });
  $$('[data-savekey]', body).forEach((b) => b.onclick = async () => {
    const p = b.dataset.savekey;
    const key = $(`#key-${p}`, body).value.trim();
    if (!key) return;
    b.textContent = 'Saving…';
    state.settings = await api.setKey({ provider: p, key });
    const r = await api.listModels(p);
    if (r.ok) { state.models[p] = r.models; toast(`${state.settings.providers[p].label} connected — ${r.models.length} models available`, { kind: 'gold' }); }
    else { state.models[p] = { error: r.error }; toast(r.error, { kind: 'error' }); }
    if (!state.settings.providers[state.provider].ready) state.provider = p;
    refresh();
  });
  $$('[data-clearkey]', body).forEach((b) => b.onclick = async () => {
    state.settings = await api.setKey({ provider: b.dataset.clearkey, key: '' });
    delete state.models[b.dataset.clearkey];
    refresh();
  });
  for (const p of ['claude', 'openai', 'gemini']) {
    const P = state.settings.providers[p];
    if (P.mode !== 'subscription' && P.hasKey && !state.models[p]) loadModels(p);
  }
  picker.wireSettings(body);
}

// ---- Settings, Backup
async function renderBackup(body, { asking = null } = {}) {
  const b = await api.backup.status();
  if (state.settingsSec !== 'backup') return;
  const when = (t) => new Date(t).toLocaleString(undefined, { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' });
  const size = (n) => (n > 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1e3))} KB`);
  const row = (f, where) => `<div class="bk" data-name="${esc(f.name)}" data-where="${where}"><span>${when(f.at)}<small>${size(f.size)}${f.safety ? ' · saved just before a restore' : ''}</small></span><button class="pill" data-restore>Restore…</button></div>`;
  body.innerHTML = `
    <h2>Backup</h2>
    <p class="lede">Copies of your brain: its memories, chats, notes, topics and images. Your sign-in, API keys and settings are never in them.</p>
    ${asking ? `<div class="card" role="alertdialog" aria-label="Restore this backup"><div class="card-h"><b>Go back to ${when(asking.info.madeAt)}?</b></div>
      <div class="hint" style="margin-top:0">That backup holds ${asking.info.memories.toLocaleString()} memories, ${asking.info.chats.toLocaleString()} chats and ${asking.info.notes.toLocaleString()} notes, and it replaces what's in Nexus now. Nexus saves a copy of how things are first, so you can come back, and then restarts.</div>
      <div class="row"><button class="pill primary" id="bk-yes">Restore and restart</button><button class="pill" id="bk-no">Cancel</button></div></div>` : ''}
    <div class="card"><div class="card-h"><b>Back up every day</b><small>${b.at ? `last one ${rel(b.at)}` : 'none yet'}</small><div class="right"><button class="pill" id="bk-now">Back up now</button><label class="switch" title="Back up every day"><input type="checkbox" id="bk-auto" aria-label="Back up every day" ${b.auto ? 'checked' : ''}/><span></span></label></div></div>
      <div class="hint" style="margin-top:0">Kept on this PC when something has changed: the newest 10, and one a month for a year.</div></div>
    <div class="card"><div class="card-h"><b>Also copy to your drive</b><small>${b.drive && b.driveAt ? `last copied ${rel(b.driveAt)}` : ''}</small><div class="right">${b.folder ? '<button class="pill" id="bk-pick">Change folder</button>' : ''}<label class="switch" title="Copy backups to your drive"><input type="checkbox" id="bk-drive" aria-label="Copy backups to your drive" ${b.drive ? 'checked' : ''}/><span></span></label></div></div>
      <div class="hint" style="margin-top:0">${b.folder ? `Goes to <code>${esc(b.folder)}</code>, in a folder named Nexus backups.` : 'Pick a folder that Google Drive, OneDrive or Dropbox keeps in sync, or one on an external disk.'} These copies aren't encrypted, so anyone who can open that folder can read them.</div>
      ${b.drive && b.driveError ? `<p class="bk-err">The last copy didn't reach your drive: ${esc(b.driveError)}</p>` : ''}</div>
    <div class="card"><div class="card-h"><b>Your backups</b><div class="right"><button class="pill" id="bk-folder">Open folder</button><button class="pill" id="bk-file">Choose a file…</button></div></div>
      <div class="bk-list">${b.pc.map((f) => row(f, 'pc')).join('') || '<div class="hint" style="margin-top:0">No backups yet. The first one is made a minute or two after Nexus starts.</div>'}</div></div>
    ${b.onDrive.length ? `<div class="card"><div class="card-h"><b>On your drive</b></div><div class="bk-list">${b.onDrive.map((f) => row(f, 'drive')).join('')}</div></div>` : ''}`;
  const run = async (p) => { const r = await p; if (!r.ok && !r.canceled) toast(r.error, { kind: 'error' }); await renderBackup(body); return r; };
  $('#bk-auto', body).onchange = (e) => run(api.backup.set({ auto: e.target.checked }));
  $('#bk-drive', body).onchange = (e) => run(api.backup.set({ drive: e.target.checked }));
  $('#bk-pick', body)?.addEventListener('click', () => run(api.backup.set({ pick: true })));
  $('#bk-now', body).onclick = async (e) => { e.target.disabled = true; const r = await run(api.backup.now()); if (r.ok) toast(r.drive && r.driveError ? 'Backed up on this PC. The drive copy didn\'t work.' : 'Backed up.', { kind: 'gold' }); };
  $('#bk-folder', body).onclick = () => api.backup.openFolder('pc');
  const ask = (ref, info) => { renderBackup(body, { asking: { ...ref, info } }).then(() => { body.scrollTop = 0; $('#bk-yes', body)?.focus(); }); };
  $('#bk-file', body).onclick = async () => { const r = await api.backup.pick(); if (r.ok) ask({ name: r.name, where: r.where }, r.info); else if (!r.canceled) toast(r.error, { kind: 'error' }); };
  $$('[data-restore]', body).forEach((x) => x.addEventListener('click', async () => {
    const { name, where } = x.closest('.bk').dataset;
    const r = await api.backup.inspect({ name, where });
    if (r.ok) ask({ name, where }, r.info); else toast(r.error, { kind: 'error' });
  }));
  $('#bk-no', body)?.addEventListener('click', () => renderBackup(body));
  $('#bk-yes', body)?.addEventListener('click', async (e) => {
    e.target.disabled = true;
    const r = await api.backup.restore({ name: asking.name, where: asking.where });
    if (r.ok) toast('Restarting with your backup…', { kind: 'gold' }); else { toast(r.error, { kind: 'error' }); renderBackup(body); }
  });
}

function renderSettings() {
  const s = state.settings;
  const body = $('#settings-body');
  const sec = state.settingsSec;
  if (sec === 'providers') {
    body.innerHTML = `
      <h2>AI providers</h2>
      <p class="lede">Pick how Nexus reaches each AI. <b>Subscription</b> uses the plan you already pay for (or a free Google account) through each company's official app, so there's nothing extra to pay. <b>API key</b> is faster and works without those apps, but is billed per use. Every AI shares the same memory either way.</p>
      ${['claude', 'openai', 'gemini'].map((p) => providerCard(p, s.providers[p])).join('')}
      <div class="card"><div class="card-h"><b>Default AI</b><small>used for new chats</small></div>
        <div class="row"><select class="field" id="default-provider">${['claude', 'openai', 'gemini'].map((p) => `<option value="${p}" ${s.defaultProvider === p ? 'selected' : ''}>${s.providers[p].label}</option>`).join('')}</select></div></div>`;
    wireProviderCards(body);
    $('#default-provider', body).onchange = async (e) => { state.settings = await api.updateSettings({ defaultProvider: e.target.value }); };
  } else if (sec === 'brain') {
    const b = s.brain;
    const bp = b.provider === 'auto' ? null : b.provider;
    const bpSub = bp && s.providers[bp].mode === 'subscription';
    body.innerHTML = `
      <h2>Brain</h2>
      <p class="lede">After a chat goes quiet, Nexus has an AI read it and distill a title, a summary and long-term memories, filed into clusters. Those memories are then recalled for every AI you talk to.</p>
      <div class="card"><div class="card-h"><b>Distiller</b><small>which AI writes memories and summaries</small></div>
        <div class="row"><select class="field" id="brain-provider">
          <option value="auto" ${b.provider === 'auto' ? 'selected' : ''}>Automatic (your default AI)</option>
          ${['claude', 'openai', 'gemini'].map((p) => `<option value="${p}" ${b.provider === p ? 'selected' : ''} ${s.providers[p].ready ? '' : 'disabled'}>${s.providers[p].label} · ${s.providers[p].mode === 'subscription' ? 'subscription' : 'API key'}${s.providers[p].ready ? '' : ' (not set up)'}</option>`).join('')}
        </select></div>
        ${bp ? `<div class="row"><span class="mp-k">Model</span>${bpSub ? `<select class="field" id="brain-model">${picker.options(bp, b.model, 'Same as your chats')}</select>` : modelSelect(bp, b.model || s.providers[bp].model, 'brain-model')}</div>` : ''}
        <div class="hint">On a subscription, distilling counts toward your plan's usage limits; with an API key it uses credits. For big imports, a cheap API model (Haiku, a mini model, or a free Gemini key) saves your plan for chatting. Distilling never uses the effort you picked for chats${bp ? '' : ', but it does use the same model; choose an AI here to give it a smaller one'}.</div>
      </div>
      <div class="card"><div class="card-h"><b>Automatic distilling</b></div>
        <label class="toggle"><input type="checkbox" id="brain-auto" ${b.autoDistill ? 'checked' : ''}/> Distill chats into memories when they go quiet</label></div>
      <div class="card"><div class="card-h"><b>Recall</b><small>memories given to the AI with each message</small><div class="right"><b id="recall-v">${b.recall}</b></div></div>
        <input type="range" min="4" max="40" value="${b.recall}" id="brain-recall" style="width:100%;accent-color:#f3d3a0" /></div>`;
    $('#brain-provider', body).onchange = async (e) => {
      state.settings = await api.updateSettings({ brain: { provider: e.target.value, model: '' } });
      const v = e.target.value;
      if (v !== 'auto' && state.settings.providers[v].mode !== 'subscription') loadModels(v);
      renderSettings();
    };
    const bm = $('#brain-model', body);
    if (bm) { bm.onchange = async () => { state.settings = await api.updateSettings({ brain: { model: bm.value.trim() } }); }; if (!bpSub && !state.models[bp]) loadModels(bp); }
    $('#brain-auto', body).onchange = async (e) => { state.settings = await api.updateSettings({ brain: { autoDistill: e.target.checked } }); };
    const rr = $('#brain-recall', body);
    rr.oninput = () => { $('#recall-v', body).textContent = rr.value; };
    rr.onchange = async () => { state.settings = await api.updateSettings({ brain: { recall: +rr.value } }); };
  } else if (sec === 'connect') {
    const mcp = s.mcp;
    const cfg = JSON.stringify({ mcpServers: { nexus: mcp } }, null, 2);
    body.innerHTML = `
      <h2>Connect your other AI apps</h2>
      <p class="lede">Nexus runs a local MCP server so the apps you already use can search this brain and save to it. Connect from the installed Nexus app (not a dev copy) so the paths stay valid.</p>
      <div class="card"><div class="card-h"><span class="dot claude"></span><b>Claude Desktop</b><div class="right"><button class="pill primary" id="c-desktop">Connect</button></div></div>
        <div class="hint">Adds Nexus to Claude Desktop's MCP servers. Restart Claude Desktop afterwards; Claude can then search your memories, remember new things and save conversation summaries.</div></div>
      <div class="card"><div class="card-h"><span class="dot claude"></span><b>Claude Code</b><div class="right"><button class="pill primary" id="c-code">Connect</button></div></div>
        <div class="hint">Runs <code>claude mcp add nexus --scope user …</code> for you.</div></div>
      <div class="card"><div class="card-h"><span class="dot gemini"></span><b>Gemini CLI</b><div class="right"><button class="pill primary" id="c-gemini">Connect</button></div></div>
        <div class="hint">Adds Nexus to <code>~/.gemini/settings.json</code>.</div></div>
      <div class="card"><div class="card-h"><span class="dot openai"></span><b>ChatGPT &amp; Gemini on the web</b><div class="right"><button class="pill primary" id="c-brief">Copy memory brief</button></div></div>
        <div class="hint">The web apps can't reach a local server, so Nexus gives them a brief instead: paste it into ChatGPT → Settings → Personalization → Custom instructions, or Gemini → Saved info. To bring those chats back in, export them now and then and drop the file on Nexus.</div></div>
      <div class="card"><div class="card-h"><b>Any other MCP client</b><div class="right"><button class="pill" id="c-copycfg">Copy config</button></div></div>
        <pre class="snippet">${esc(cfg)}</pre></div>`;
    const report = (r, okMsg) => r.ok ? toast(okMsg, { kind: 'gold' }) : toast(r.error, { kind: 'error' });
    $('#c-desktop', body).onclick = async () => report(await api.connectClaudeDesktop(), 'Connected. Restart Claude Desktop to load Nexus.');
    $('#c-gemini', body).onclick = async () => report(await api.connectGeminiCli(), 'Added to Gemini CLI settings.');
    $('#c-code', body).onclick = async (e) => { e.target.textContent = 'Connecting…'; const r = await api.connectClaudeCode(); e.target.textContent = 'Connect'; report(r, 'Nexus added to Claude Code.'); };
    $('#c-brief', body).onclick = async () => { const r = await api.copyBrief(); toast(`Memory brief copied (${r.chars} characters)`, { kind: 'gold' }); };
    $('#c-copycfg', body).onclick = async () => { await api.copy(cfg); toast('Config copied'); };
  } else if (sec === 'data') {
    const waiting = state.brain.chats.filter((c) => c.distill === 'imported' || c.distill === 'error').length;
    const queued = state.brain.chats.filter((c) => c.distill === 'queued').length;
    body.innerHTML = `
      <h2>Import &amp; data</h2>
      <p class="lede">Bring in your existing history so the brain starts full. Drop an export anywhere on the window, or pick a file.</p>
      <div class="card"><div class="card-h"><b>Import chat history</b><div class="right"><button class="pill primary" id="d-import">Choose file…</button></div></div>
        <ol class="steps">
          <li><b>ChatGPT</b> — Settings → Data controls → Export data. Drop the zip from the email (or the conversations.json / chat.html inside it).</li>
          <li><b>Claude</b> — Settings → Privacy → Export data. Claude's email gives you a small <i>manifest</i> file listing several zips. Drop the manifest here: Nexus imports whichever zips are already in Downloads and gives you a button to download the rest. Dropping the zips directly works too.</li>
          <li><b>Gemini</b> — takeout.google.com → Deselect all → <i>My Activity</i> → All activity data included → only <i>Gemini Apps</i>. HTML (the default) or JSON both work; drop the zip or MyActivity file.</li>
        </ol>
        <div class="hint">Importing is free and instant: chats land on the map right away, filed by topic. Distilling them into memories is a separate step that uses your distiller AI (Settings → Brain), so it counts toward your plan's limits or API credits.</div></div>
      ${recordCardHTML(s)}
      <div class="card"><div class="card-h"><b>Paste saved memories</b><small>from an AI's own memory settings</small>
        <div class="right"><select class="field" id="pm-src" style="height:26px"><option value="claude">Claude</option><option value="openai">ChatGPT</option><option value="gemini">Gemini</option></select><button class="pill primary" id="pm-go">Add memories</button></div></div>
        <textarea class="field" id="pm-text" style="width:100%;height:92px;padding:8px 10px;resize:vertical;font:12px/1.5 var(--font)" placeholder="Paste here — one memory per line or paragraph."></textarea>
        <div class="hint">Where to copy them from: <b>ChatGPT</b> Settings → Personalization → Manage memories · <b>Claude</b> Settings → Capabilities → Memory · <b>Gemini</b> Settings → Saved info. Duplicates of memories Nexus already has are skipped.</div></div>
      <div class="card"><div class="card-h"><b>Distill imported chats</b><small>${waiting} waiting${queued ? ` · ${queued} in progress` : ''}</small>
        <div class="right">${queued ? '<button class="pill" id="d-pause">Pause</button>' : ''}<button class="pill primary" id="d-distill" ${waiting ? '' : 'disabled'}>Distill ${waiting || ''}</button></div></div>
        <div class="hint">Each chat is read once by your distiller AI (Settings → Brain) to pull out summaries and memories.</div></div>
      <div class="card"><div class="card-h"><b>Your data</b><div class="right"><button class="pill" id="d-folder">Open folder</button><button class="pill" id="d-export">Export…</button></div></div>
        <div class="hint">Everything lives on this computer in <code>${esc(s.dataDir)}</code>.</div></div>`;
    $('#d-import', body).onclick = () => doImport();
    wireRecordCard(body);
    $('#pm-go', body).onclick = async () => {
      const text = $('#pm-text', body).value;
      if (!text.trim()) return;
      const r = await api.pasteMemories({ text, source: $('#pm-src', body).value });
      toast(r.added ? `Added ${r.added} memories${r.dup ? ` · ${r.dup} were already known` : ''}.` : r.found ? 'All of those are already in your brain.' : 'No memories found in that text.', { kind: r.added ? 'gold' : 'info' });
      if (r.added) $('#pm-text', body).value = '';
    };
    $('#d-distill', body).onclick = () => distillImports();
    $('#d-pause', body)?.addEventListener('click', async () => { await api.pauseImports(); await refreshBrain(); renderSettings(); });
    $('#d-folder', body).onclick = () => api.openDataFolder();
    $('#d-export', body).onclick = async () => { const r = await api.exportBrain(); if (r.ok) toast('Brain exported'); };
  } else if (sec === 'backup') {
    renderBackup(body);
    return;
  } else if (sec === 'devices') {
    renderDevices(body);
    return;
  } else if (sec === 'appearance') {
    const look = galaxy.look;
    body.innerHTML = `
      <h2>Appearance</h2>
      <p class="lede">How the map is drawn. Both looks show the same entries and work in every view.</p>
      <div class="card"><div class="card-h"><b>Map look</b><div class="right"><div class="seg" id="ap-look"><button data-look="graph" class="${look === 'graph' ? 'on' : ''}">Graph</button><button data-look="space" class="${look === 'space' ? 'on' : ''}">Space</button></div></div></div>
        <div class="hint" style="margin-top:0"><b>Graph</b> draws fine points of light and thin lines. <b>Space</b> is the original glowing look.</div></div>
      <div class="card"><div class="card-h"><b>Black hole</b><div class="right"><label class="switch"><input type="checkbox" id="ap-hole" ${galaxy.holeOn ? 'checked' : ''}/><span></span></label></div></div>
        <div class="hint" style="margin-top:0">A black hole in the middle of the Galaxy view. The more entries you have, the bigger it is and the more it shows: a glowing disk, then arms, flares and jets. ${holeText()} <kbd>B</kbd> turns it on or off while you are in the Galaxy view.</div></div>
      <div class="card"><div class="card-h"><b>Web view</b><div class="right"><div class="seg" id="ap-dim"><button data-dim="2" class="${galaxy.web3d ? '' : 'on'}">2D</button><button data-dim="3" class="${galaxy.web3d ? 'on' : ''}">3D</button></div></div></div>
        <div class="hint" style="margin-top:0"><b>2D</b> lays the web out flat. <b>3D</b> wraps each topic into a ball of dots you can orbit around. <kbd>D</kbd> switches while you are in the Web view.</div></div>
      <div class="card"><div class="card-h"><b>Brain view</b><div class="right"><div class="seg wrap" id="ap-brain">${brainButtons()}</div></div></div>
        <div class="hint" style="margin-top:0"><b>${brainLook().name}.</b> ${esc(brainLook().text)} <kbd>B</kbd> steps through the looks while you are in the Brain view.</div></div>
      <div class="card"><div class="card-h"><b>Dot size</b><div class="right"><div class="seg" id="ap-dots">${DOT_SIZES.map(([id, name]) => `<button data-dots="${id}" class="${state.dotSize === id ? 'on' : ''}">${name}</button>`).join('')}</div></div></div>
        <div class="hint" style="margin-top:0">How big each entry is drawn on the map, in every view.</div></div>
      <div class="card"><div class="card-h"><b>Neural links</b><div class="right"><label class="switch"><input type="checkbox" id="ap-links" ${galaxy.linksOn ? 'checked' : ''}/><span></span></label></div></div>
        <div class="hint" style="margin-top:0">Lines between entries that belong together. <b>Solid</b> joins a memory to the chat it came from; <b>dotted</b> joins entries that share distinctive words or tags. Point at a dot to light up its own links. Worked out on this computer. <kbd>L</kbd> turns them on or off.</div></div>
      <div class="card"><div class="card-h"><b>Words on the map</b><div class="right"><label class="switch"><input type="checkbox" id="ap-words" ${galaxy.words.on ? 'checked' : ''}/><span></span></label></div></div>
        <div class="hint" style="margin-top:0">Now and then a line from one of your entries surfaces beside its dot. <kbd>W</kbd> turns it on or off.</div></div>
      <div class="card"><div class="card-h"><b>Panels</b></div>
        <div class="row" style="margin-top:0"><label class="toggle"><input type="checkbox" id="ap-side" ${$('#pages').classList.contains('hidden') ? '' : 'checked'}/> Sidebar <kbd>Ctrl+P</kbd></label></div>
        <div class="row"><label class="toggle"><input type="checkbox" id="ap-assist" ${document.body.classList.contains('assist-off') ? '' : 'checked'}/> Assistant <kbd>Ctrl+J</kbd></label></div></div>`;
    $$('#ap-look button', body).forEach((b) => { b.onclick = () => { setLook(b.dataset.look); renderSettings(); }; });
    $('#ap-hole', body).onchange = (e) => setHole(e.target.checked);
    $$('#ap-dim button', body).forEach((b) => { b.onclick = () => { setWeb3D(b.dataset.dim === '3'); renderSettings(); }; });
    $$('#ap-brain button', body).forEach((b) => { b.onclick = () => { setBrainLook(b.dataset.brain); renderSettings(); }; });
    $$('#ap-dots button', body).forEach((b) => { b.onclick = () => { setDotSize(b.dataset.dots); renderSettings(); }; });
    $('#ap-words', body).onchange = (e) => toggleWords(e.target.checked);
    $('#ap-links', body).onchange = (e) => toggleLinks(e.target.checked);
    $('#ap-side', body).onchange = (e) => togglePages(e.target.checked);
    $('#ap-assist', body).onchange = (e) => toggleAssist(e.target.checked);
  } else if (sec === 'updates') {
    const u = state.update || { state: 'idle' };
    if (!state.update) api.updateStatus().then((x) => { state.update = x; renderSettings(); });
    const line = {
      idle: 'Nexus checks for new versions by itself a little after it starts, and every few hours.',
      checking: 'Checking for a new version…',
      none: 'You have the latest version.',
      downloading: `Downloading Nexus ${esc(u.next || '')}… ${u.percent || 0}%`,
      ready: `Nexus ${esc(u.next || '')} is downloaded. Restart to finish updating; your brain and settings stay as they are.`,
      error: `Couldn't check for updates: ${esc(u.error || 'unknown error')}. Check your internet connection and try again.`,
      unsupported: "This copy of Nexus was run from source or built by hand, so it can't update itself. Install Nexus from the Setup file on the GitHub releases page to get automatic updates.",
    }[u.state] || '';
    body.innerHTML = `
      <h2>Updates</h2>
      <p class="lede">New versions of Nexus come from its GitHub releases page. Updating keeps everything in your brain.</p>
      <div class="card"><div class="card-h"><b>Nexus ${esc(u.version || '')}</b><div class="right">${u.state === 'ready'
        ? '<button class="pill primary" id="up-install">Restart and update</button>'
        : `<button class="pill primary" id="up-check" ${['checking', 'downloading'].includes(u.state) ? 'disabled' : ''}>Check for updates</button>`}</div></div>
        <div class="hint" style="margin-top:0">${line}</div></div>
      <div class="card"><div class="card-h"><b>Release notes</b><div class="right"><button class="pill" data-url="https://github.com/Glorp01/Nexus/releases">Open releases page</button></div></div>
        <div class="hint" style="margin-top:0">The Android app updates from this PC: once the desktop app is updated, your phone offers its new version under <i>Settings → Updates</i>.</div></div>`;
    $('#up-check', body)?.addEventListener('click', async () => { state.update = await api.checkForUpdates(); renderSettings(); });
    $('#up-install', body)?.addEventListener('click', () => api.installUpdate());
  } else if (sec === 'profile') {
    body.innerHTML = `
      <h2>Profile</h2>
      <p class="lede">How Nexus and your AIs address you.</p>
      <div class="card"><div class="card-h"><b>Your name</b></div><div class="row"><input class="field" id="p-name" value="${esc(s.name)}" /><button class="pill primary" id="p-save">Save</button></div></div>
      <div class="card"><div class="card-h"><b>Tell your brain about you</b></div>
        <div class="hint" style="margin-top:0">Pinned memories and the "About me" topic go to every AI in every chat. Add a few to start: what you do, what you're working on, how you like answers.</div>
        <div class="row"><input class="field" id="p-fact" placeholder="e.g. I'm a CS student who prefers short, direct answers" /><button class="pill" id="p-add">Remember</button></div></div>
      <div class="card"><div class="card-h"><b>Your account</b><div class="right"><button class="pill" id="p-signout">Sign out</button></div></div>
        <div class="hint" style="margin-top:0">Signing out returns Nexus to the sign-in page. Your brain stays on this PC.</div></div>
      <div class="card"><div class="card-h"><b>Lock with Windows Hello</b><div class="right"><label class="switch"><input type="checkbox" id="p-hello" ${state.auth?.hello ? 'checked' : ''}/><span></span></label></div></div>
        <div class="hint" style="margin-top:0">Ask for your Windows PIN, fingerprint or face every time Nexus opens, and again after you close it to the tray. Keeps your brain private when someone else uses this PC.</div></div>
      <div class="card"><div class="card-h"><b>Keep Nexus in the tray</b><div class="right"><label class="switch"><input type="checkbox" id="p-tray" ${s.keepInTray ? 'checked' : ''}/><span></span></label></div></div>
        <div class="hint" style="margin-top:0">Closing the window keeps Nexus running in the tray, so reminders and Live import keep going. Quit from the tray icon's menu.</div></div>`;
    $('#p-hello', body).onchange = async (e) => {
      e.target.disabled = true;
      const r = await api.auth.setHello(e.target.checked);
      e.target.disabled = false;
      if (!r.ok) { e.target.checked = !e.target.checked; return toast(r.error, { kind: 'info' }); }
      state.auth = r;
      toast(r.hello ? 'Nexus will ask for Windows Hello when it opens.' : 'Windows Hello lock is off.');
    };
    $('#p-signout', body).onclick = async () => { await api.auth.signout(); location.reload(); };
    $('#p-tray', body).onchange = async (e) => { state.settings = await api.updateSettings({ keepInTray: e.target.checked }); };
    $('#p-save', body).onclick = async () => { state.settings = await api.updateSettings({ name: $('#p-name', body).value }); renderGreeting(); toast('Saved'); };
    $('#p-add', body).onclick = async () => {
      const t = $('#p-fact', body).value.trim();
      if (!t) return;
      await api.addMemory({ text: t, cluster: 'About me', importance: 4 });
      $('#p-fact', body).value = '';
      toast('Remembered');
    };
  }
  $$('[data-url]', body).forEach((a) => { a.onclick = () => api.openExternal(a.dataset.url); });
}

// ------------------------------------------------------------ devices & sync
let syncSt = null;
const PHONE_SVG = '<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"><rect x="6.5" y="2.5" width="11" height="19" rx="2.6"/><path d="M10.6 18.6h2.8"/></svg>';
const X_SVG = '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.7"><path d="M6 6l12 12M18 6L6 18"/></svg>';
const seenText = (d) => (d.online ? 'online now' : d.lastSeenAt ? `last seen ${rel(d.lastSeenAt)}` : 'not seen yet');

function howItWorksCard() {
  return `<div class="card"><div class="card-h"><b>How it works</b></div>
    <ol class="steps">
      <li><b>Your PC is the hub.</b> Your account and your whole brain stay here. Nothing goes to a server, and the link to your phone is end-to-end encrypted.</li>
      <li><b>Link your phone once</b> by scanning a code (or with your email and password). It copies your brain and keeps it in step from then on: notes, memories, chats, topics, all of it, both ways.</li>
      <li><b>Chat on the phone</b> with Claude, ChatGPT and Gemini through this PC, on the plans it already uses. Replies stream to the phone as they're written.</li>
      <li><b>Offline is fine.</b> Your phone keeps everything; what you write while away syncs when it can reach the PC again.</li>
    </ol></div>`;
}

function awayCard(st) {
  const ts = st.tailscale;
  return `<div class="card"><div class="card-h"><b>Away from home</b>${ts ? `<small class="ok-text">Tailscale is on · ${esc(ts)}</small>` : ''}</div>
    <div class="hint" style="margin-top:0">${ts
      ? 'With Tailscale on your phone too (signed in to the same account), your phone syncs with this PC from anywhere: mobile data, work, travel. Nexus uses it by itself.'
      : 'Right now your phone syncs whenever it’s on the same Wi-Fi as this PC. To sync from anywhere (mobile data, other Wi-Fi), install <b>Tailscale</b> (free) on this PC and on your phone and sign in to both with the same account. Nexus finds it by itself, nothing to set up.'}</div>
    ${ts ? '' : '<div class="row"><button class="pill" data-url="https://tailscale.com/download">Get Tailscale</button></div>'}</div>`;
}

async function renderDevices(body) {
  syncSt = await api.syncStatus();
  if (state.settingsSec !== 'devices' || $('#settings').classList.contains('hidden')) return;
  const st = syncSt;
  if (!st.account) {
    body.innerHTML = `
      <h2>Devices &amp; sync</h2>
      <p class="lede">Use Nexus on your phone too. Make your Nexus account here, then link your phone: whatever you add or change on one shows up on the other a moment later.</p>
      <div class="card acct-new">
        <div class="card-h"><b>Create your Nexus account</b><small>kept on this PC, not on a server</small></div>
        <div class="form-grid">
          <label><span>Name</span><input class="field" id="a-name" value="${esc(state.settings.name)}" autocomplete="name" /></label>
          <label><span>Email</span><input class="field" id="a-email" type="email" placeholder="you@example.com" autocomplete="email" spellcheck="false" /></label>
          <label><span>Password</span><input class="field" id="a-pw" type="password" placeholder="At least 8 characters" autocomplete="new-password" /></label>
          <label><span>Confirm password</span><input class="field" id="a-pw2" type="password" autocomplete="new-password" /></label>
        </div>
        <div class="row"><button class="pill primary" id="a-create">Create account</button><span class="form-err" id="a-err"></span></div>
        <div class="hint">You'll use this email and password to sign in on your phone (or just scan a code). Your password itself is never stored: this PC keeps a key made from it, locked by Windows.</div>
      </div>
      ${howItWorksCard()}`;
    const err = (t) => { $('#a-err', body).textContent = t; };
    $('#a-create', body).onclick = async (e) => {
      const name = $('#a-name', body).value.trim();
      const email = $('#a-email', body).value.trim();
      const pw = $('#a-pw', body).value;
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return err('Enter a valid email address.');
      if (pw.length < 8) return err('Use at least 8 characters for your password.');
      if (pw !== $('#a-pw2', body).value) return err('The passwords don’t match.');
      e.target.disabled = true;
      e.target.textContent = 'Creating…';
      const r = await api.syncCreate({ name, email, password: pw });
      if (!r.ok) { e.target.disabled = false; e.target.textContent = 'Create account'; return err(r.error); }
      syncSt = r;
      renderSettings();
      toast('Your Nexus account is ready. Link your phone next.', { kind: 'gold' });
    };
    return;
  }

  const acc = st.account;
  const devs = st.devices || [];
  const app = st.app;
  const addrLine = st.running ? (st.addresses || []).filter((a) => a.kind !== 'virtual').map((a) => `${esc(a.ip)}${a.kind === 'tailscale' ? ' <small>Tailscale</small>' : ''}`).join(' · ') : '';
  const status = st.running ? `Sync on${addrLine ? '' : ' · no network'}` : st.on ? 'Sync couldn’t start' : 'Sync is off';
  body.innerHTML = `
    <h2>Devices &amp; sync</h2>
    <p class="lede">Your account and your brain live on this PC. Linked devices stay in step with it live, both ways, over your Wi-Fi (or from anywhere with Tailscale).</p>
    <div class="card acct">
      <div class="acct-row">
        <div class="avatar">${esc((acc.name || '?').trim().charAt(0).toUpperCase())}</div>
        <div class="who"><b>${esc(acc.name)}</b><span>${esc(acc.email)}</span></div>
        <div class="right"><span class="sync-pill ${st.running ? 'on' : 'off'}"><i></i>${status}</span><label class="switch" title="Sync"><input type="checkbox" id="s-on" ${st.on ? 'checked' : ''}/><span></span></label></div>
      </div>
      ${st.error && st.on ? `<div class="hint err-text">${esc(st.error)}</div>` : ''}
      <div class="row link-row"><button class="pill primary big" id="s-link" ${st.running ? '' : 'disabled'}>${PHONE_SVG}<span>Link a phone</span></button>
        ${addrLine ? `<span class="addr">${addrLine}${st.fingerprint ? ` · code <b>${esc(st.fingerprint)}</b>` : ''}</span>` : ''}</div>
      ${!devs.length && st.running ? '<div class="hint">The first time a phone connects, Windows may ask whether Nexus can use your network. Choose <b>Allow</b>. If your Wi-Fi is set as a public network, tick that box too.</div>' : ''}
    </div>
    <div class="card"><div class="card-h"><b>Linked devices</b><small>${devs.length ? `${devs.length} ${devs.length === 1 ? 'device' : 'devices'}` : 'none yet'}</small>${devs.length > 1 ? '<div class="right"><button class="pill danger" id="s-outall">Sign out all</button></div>' : ''}</div>
      ${devs.length ? `<div class="devs">${devs.map((d) => {
        const old = app && d.appBuild && d.appBuild < app.versionCode;
        return `<div class="dev ${d.online ? 'online' : ''}" data-dev="${esc(d.id)}">
          <div class="dev-ic">${PHONE_SVG}<i></i></div>
          <div class="dev-main"><b class="dev-name" title="Double-click to rename">${esc(d.name)}</b>
            <span>${d.model && d.model !== d.name ? `${esc(d.model)} · ` : ''}${seenText(d)}${d.appVersion ? ` · app ${esc(d.appVersion)}` : ''}${old ? ' · <em>update ready</em>' : ''}</span></div>
          <button class="pill danger" data-signout="${esc(d.id)}">Sign out</button></div>`;
      }).join('')}</div>` : '<div class="hint" style="margin-top:0">Nothing linked yet. Press <b>Link a phone</b> and scan the code with Nexus on your phone.</div>'}
    </div>
    <div class="card"><div class="card-h"><b>Nexus for Android</b>${app ? `<small>version ${esc(app.versionName)} · build ${esc(app.versionCode)}</small>` : ''}<div class="right">${app ? '<button class="pill" id="s-apk">Show APK</button>' : ''}</div></div>
      <div class="hint" style="margin-top:0">${app
        ? 'Install it once from <code>Nexus.apk</code>. From then on, when this PC has a newer version your phone offers it in <b>Settings → Updates</b> and installs it straight from here, no reinstalling.'
        : 'The phone app hasn’t been built on this PC yet.'}</div></div>
    ${awayCard(st)}
    <div class="card"><div class="card-h"><b>Account</b></div>
      <div class="row"><span class="lbl">This PC's name</span><input class="field" id="s-pcname" value="${esc(acc.pcName)}" /><button class="pill" id="s-pcname-save">Save</button></div>
      <div class="row"><span class="lbl">New password</span><input class="field" id="s-pw" type="password" placeholder="At least 8 characters" autocomplete="new-password" /><button class="pill" id="s-pw-save">Change</button></div>
      <div class="row"><span class="lbl">Delete account</span><span class="hint" style="margin:0;flex:1">Signs out every device and turns sync off. Your brain stays on this PC.</span><button class="pill danger" id="s-del">Delete…</button></div>
    </div>`;

  $('#s-link', body).onclick = openPair;
  $('#s-on', body).onchange = async (e) => { syncSt = await api.syncToggle(e.target.checked); renderSettings(); };
  $('#s-apk', body)?.addEventListener('click', () => api.showApk());
  $('#s-outall', body)?.addEventListener('click', async (e) => {
    if (e.target.dataset.sure !== '1') { e.target.dataset.sure = '1'; e.target.textContent = 'Sure? Sign out all'; return; }
    syncSt = await api.syncSignOutAll();
    renderSettings();
    toast('All devices are signed out.');
  });
  $$('[data-signout]', body).forEach((b) => b.addEventListener('click', async () => {
    if (b.dataset.sure !== '1') { b.dataset.sure = '1'; b.textContent = 'Sign out?'; setTimeout(() => { if (b.isConnected) { b.dataset.sure = ''; b.textContent = 'Sign out'; } }, 4000); return; }
    syncSt = await api.syncRevoke(b.dataset.signout);
    renderSettings();
    toast('Signed out. That device can link again with a new code.');
  }));
  $$('.dev-name', body).forEach((el) => el.addEventListener('dblclick', () => {
    const id = el.closest('.dev').dataset.dev;
    el.contentEditable = 'true';
    el.focus();
    document.getSelection().selectAllChildren(el);
    const done = async () => {
      el.contentEditable = 'false';
      el.removeEventListener('blur', done);
      const n = el.textContent.trim();
      if (n) syncSt = await api.syncRenameDevice({ id, name: n });
      renderSettings();
    };
    el.addEventListener('blur', done);
    el.addEventListener('keydown', (k) => { if (k.key === 'Enter') { k.preventDefault(); el.blur(); } });
  }));
  $('#s-pcname-save', body).onclick = async () => { syncSt = await api.syncAccount({ pcName: $('#s-pcname', body).value }); toast('Saved'); renderSettings(); };
  $('#s-pw-save', body).onclick = async () => {
    const pw = $('#s-pw', body).value;
    const r = await api.syncPassword({ password: pw });
    if (!r.ok) return toast(r.error, { kind: 'error' });
    $('#s-pw', body).value = '';
    toast('Password changed. Devices already linked stay signed in.', { kind: 'gold' });
  };
  $('#s-del', body).onclick = async (e) => {
    if (e.target.dataset.sure !== '1') { e.target.dataset.sure = '1'; e.target.textContent = 'Delete account'; return; }
    syncSt = await api.syncRemove();
    renderSettings();
    toast('Account deleted. Sync is off.');
  };
  $$('[data-url]', body).forEach((a) => { a.onclick = () => api.openExternal(a.dataset.url); });
}

// ---- the QR code to link a phone
let pairTimer = null;
function closePair() { clearInterval(pairTimer); $('#pair').classList.add('hidden'); }
async function openPair() {
  const modal = $('#pair');
  const card = $('#pair-card');
  modal.classList.remove('hidden');
  card.classList.remove('done');
  card.innerHTML = '<div class="pair-load"><span class="thinking"><i></i><i></i><i></i></span></div>';
  const r = await api.syncPair();
  if (modal.classList.contains('hidden')) return;
  if (!r.ok) { card.innerHTML = `<button class="ghost modal-x" id="pair-x">${X_SVG}</button><h3>Can't link right now</h3><p class="pair-sub">${esc(r.error)}</p>`; $('#pair-x').onclick = closePair; return; }
  card.innerHTML = `
    <button class="ghost modal-x" id="pair-x">${X_SVG}</button>
    <h3>Link your phone</h3>
    <p class="pair-sub">Scan this with Nexus on your phone.</p>
    <div class="qr">${r.svg}</div>
    <div class="pair-steps">
      <div><b>1</b><span>Open <b>Nexus</b> on your phone</span></div>
      <div><b>2</b><span>Tap <b>Scan the code on your PC</b>, or point your camera at it</span></div>
    </div>
    <div class="pair-foot"><span id="pair-timer"></span><span>·</span><span>works once</span></div>
    <details class="pair-alt"><summary>No camera?</summary><p>On your phone choose <b>Sign in with email</b>. If it asks for your PC, type <code>${esc(r.addrs[0] || '')}</code>${r.port !== 47821 ? ` (port <code>${r.port}</code>)` : ''} and check it shows <b>${esc(r.fingerprint)}</b>.</p></details>`;
  $('#pair-x').onclick = closePair;
  clearInterval(pairTimer);
  const tick = () => {
    const left = r.expiresAt - Date.now();
    const el = $('#pair-timer');
    if (!el) return clearInterval(pairTimer);
    if (left <= 0) { clearInterval(pairTimer); openPair(); return; }
    el.textContent = `new code in ${Math.floor(left / 60000)}:${String(Math.floor((left % 60000) / 1000)).padStart(2, '0')}`;
  };
  tick();
  pairTimer = setInterval(tick, 1000);
}
$('#pair').addEventListener('mousedown', (e) => { if (e.target.id === 'pair') closePair(); });
window.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('#pair').classList.contains('hidden')) { e.stopImmediatePropagation(); closePair(); } }, true);

api.on('sync:paired', ({ name }) => {
  const modal = $('#pair');
  if (modal.classList.contains('hidden')) return;
  clearInterval(pairTimer);
  const card = $('#pair-card');
  card.classList.add('done');
  card.innerHTML = `<div class="pair-ok"><div class="tick"><svg viewBox="0 0 24 24" width="30" height="30" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg></div><h3>${esc(name)} is linked</h3><p class="pair-sub">It's copying your brain now. From here on, changes on either one show up on the other.</p></div>`;
  setTimeout(closePair, 3200);
});
function renderSyncStatus(st) {
  const el = $('#sb-sync');
  const online = (st?.devices || []).filter((d) => d.online).length;
  el.classList.toggle('on', !!st?.running);
  $('span', el).textContent = !st?.account ? 'This computer only' : st.running ? (online ? `Synced · ${online} ${online === 1 ? 'device' : 'devices'} online` : 'Sync on') : st.on ? 'Sync couldn’t start' : 'Sync off';
}
$('#sb-sync').addEventListener('click', () => openSettings('devices'));
api.on('sync:status', (st) => {
  syncSt = st;
  renderSyncStatus(st);
  if (!$('#settings').classList.contains('hidden') && state.settingsSec === 'devices' && !document.activeElement?.closest?.('#settings-body input, .dev-name[contenteditable="true"]')) renderSettings();
});

// ---- a turn started on another device (your phone) in the chat that's open here: show it live
let remoteTurn = null; // { chatId, el, text }
function startRemoteTurn({ chatId, userMessage, provider, resumed }) {
  if (state.streaming || state.chatId !== chatId || !userMessage) return;
  const tmp = document.createElement('div');
  if (!resumed) { // a question that waited for this PC is in the chat already
    tmp.innerHTML = msgHTML(userMessage);
    const u = tmp.firstElementChild;
    if (userMessage.from) u.insertAdjacentHTML('beforeend', `<div class="from-dev">${PHONE_SVG}<span>from ${esc(userMessage.from)}</span></div>`);
    messagesEl.appendChild(u);
  }
  const p = provider === 'all' ? 'all' : provider;
  tmp.innerHTML = `<div class="msg ai"><div class="who"><span class="dot ${esc(p)}"></span><b>${p === 'all' ? 'All AIs' : esc(label(p))}</b></div><div class="md"><span class="thinking"><i></i><i></i><i></i></span></div></div>`;
  remoteTurn = { chatId, el: tmp.firstElementChild, text: '' };
  messagesEl.appendChild(remoteTurn.el);
  messagesEl.scrollTop = messagesEl.scrollHeight;
}
api.on('chat:start', (e) => { if (!state.streaming) startRemoteTurn(e); });
api.on('chat:delta', ({ chatId, text }) => {
  if (!remoteTurn || remoteTurn.chatId !== chatId) return;
  remoteTurn.text += text;
  const nearBottom = messagesEl.scrollHeight - messagesEl.scrollTop - messagesEl.clientHeight < 80;
  $('.md', remoteTurn.el).innerHTML = md(hideBlocks(remoteTurn.text));
  if (nearBottom) messagesEl.scrollTop = messagesEl.scrollHeight;
});

// ------------------------------------------------------------ Live import
function recordCardHTML(s) {
  const R = s.recordLive;
  if (!R) return '';
  const src = (R.sources || []).map((x) => `<label class="rl-src"><input type="checkbox" data-rl-src="${x.id}" ${R.chosen?.[x.id] ? 'checked' : ''}/><span><b>${esc(x.label)}</b><small>${x.found ? `${x.found} ${x.found === 1 ? 'session' : 'sessions'} on this computer` : 'none found yet'}</small></span></label>`).join('');
  return `<div class="card rl ${R.on ? 'on' : ''}"><div class="card-h"><b>Live import</b><small class="rl-line">${R.on ? '<span class="pulse"></span>' : ''}${esc(R.line)}</small>
      <div class="right">${R.on ? '<button class="pill" id="rl-now">Check now</button>' : ''}<label class="switch" title="Live import"><input type="checkbox" id="rl-on" ${R.on ? 'checked' : ''}/><span></span></label></div></div>
    <div class="hint" style="margin-top:0">Brings in the sessions your AI coding tools already keep on this computer, and every new one as you work. Your words and the AI's replies come in; tool calls and file contents stay out. Importing uses no AI.</div>
    <div class="rl-srcs">${src}</div>
    <label class="rl-auto"><input type="checkbox" id="rl-auto" ${R.autoDistill ? 'checked' : ''}/> Distill imported sessions into memories automatically <small>(uses your distiller AI)</small></label>
  </div>`;
}
function wireRecordCard(body) {
  $('#rl-on', body)?.addEventListener('change', async (e) => {
    state.settings = await api.updateSettings({ recordLive: { on: e.target.checked } });
    toast(e.target.checked ? 'Live import is on. Catching up on your sessions…' : 'Live import is off.', { kind: e.target.checked ? 'gold' : 'info' });
    renderSettings();
  });
  $('#rl-now', body)?.addEventListener('click', async (e) => { e.target.textContent = 'Checking…'; await api.recordScan(); });
  $('#rl-auto', body)?.addEventListener('change', async (e) => { state.settings = await api.updateSettings({ recordLive: { autoDistill: e.target.checked } }); });
  $$('[data-rl-src]', body).forEach((c) => c.addEventListener('change', async () => {
    state.settings = await api.updateSettings({ recordLive: { sources: { [c.dataset.rlSrc]: c.checked } } });
  }));
}
let lastRecordToast = 0;
function renderLiveStatus(st) {
  const el = $('#sb-live');
  el.classList.toggle('hidden', !st?.on);
  el.classList.toggle('on', !!st?.on);
  el.title = st?.line || 'Live import';
}
$('#sb-live').addEventListener('click', () => openSettings('data'));
api.on('record:status', (st) => {
  if (state.settings) state.settings.recordLive = st;
  renderLiveStatus(st);
  if (!$('#settings').classList.contains('hidden') && state.settingsSec === 'data') {
    const line = $('.rl-line');
    if (line) line.innerHTML = `${st.on ? '<span class="pulse"></span>' : ''}${esc(st.line)}`;
    const now = $('#rl-now');
    if (now && now.textContent === 'Checking…') now.textContent = 'Check now';
  }
  if (st.last?.at && st.last.at > lastRecordToast && (st.last.added || st.last.updated) && Date.now() - st.last.at < 8000) {
    lastRecordToast = st.last.at;
    toast(st.line, { kind: 'gold', action: { label: 'Activity', run: () => showDetail('when', 'when') } });
  }
});
// a connected agent (Claude Code, Claude Desktop…) used show_in_nexus
api.on('app:actions', ({ results, by }) => {
  for (const r of results || []) {
    if (!r.ok) { toast(`${by || 'An agent'}: ${r.error}`, { kind: 'error' }); continue; }
    runAction(r, { fresh: true });
  }
  const shown = (results || []).find((r) => r.ok && r.do === 'show');
  if (shown) toast(`${by || 'An agent'} highlighted ${shown.count} ${shown.count === 1 ? 'entry' : 'entries'} · ${shown.short}`, { kind: 'gold' });
});
api.on('app:command', (name) => {
  if (name === 'note') newNote();
  else if (name === 'palette') openPalette();
  else if (name === 'when') showDetail('when', 'when');
  else if (name === 'import') doImport();
  else if (name === 'settings') openSettings();
});

// ------------------------------------------------------------ import
async function distillImports() {
  const r = await api.distillImports();
  if (!r.llm) { toast('Set up an AI first (subscription or API key) so Nexus can distill.', { kind: 'error', action: { label: 'Settings', run: () => openSettings('providers') } }); return; }
  toast(`Distilling ${r.queued} chats with ${r.llm}…${r.viaSubscription && r.queued > 25 ? ' This counts toward your plan’s usage limits, so it may pause if you hit them.' : ''}`, { kind: 'gold', ms: 7000 });
  await refreshBrain();
  if (!$('#settings').classList.contains('hidden')) renderSettings();
}

function reportImport(r) {
  if (!r?.ok) { if (!r?.canceled) toast(r?.error || 'Import failed', { kind: 'error', ms: 12000 }); return; }
  for (const x of r.results) {
    if (!x.ok) { toast(`${x.file}: ${x.error}`, { kind: 'error', ms: 14000 }); continue; }
    const src = Object.entries(x.bySource || {}).map(([k, v]) => `${v} ${label(k)}`).join(', ');
    const parts = [];
    if (x.added || x.updated || x.total) parts.push(`${x.added} new chats${x.updated ? `, ${x.updated} updated` : ''}${src ? ` (${src})` : ''}`);
    if (x.memoriesAdded || x.memoriesDup) parts.push(`${x.memoriesAdded} memories${x.memoriesDup ? ` (${x.memoriesDup} already known)` : ''}`);
    if (x.notesAdded) parts.push(`${x.notesAdded} project notes`);
    if (parts.length) {
      toast(`Imported ${parts.join(' · ')}.`, {
        kind: 'gold', ms: 9000,
        action: x.pending ? { label: `Distill ${x.pending}`, run: distillImports } : null,
      });
    }
    const missing = x.manifest?.missing || [];
    if (missing.length) {
      const names = missing.map((m) => m.category || m.filename).join(', ');
      toast(`Claude's export comes as separate downloads. Still needed: ${names}. Download them (they open in your browser), then import again.`, {
        kind: 'gold', sticky: true,
        actions: [
          { label: 'Download from Claude', keep: true, run: () => missing.forEach((m, i) => m.url && setTimeout(() => api.openExternal(m.url), i * 700)) },
          { label: 'Import downloaded files', run: async () => reportImport(await api.importFile(x.manifest.path)) },
        ],
      });
    }
  }
  if (!$('#settings').classList.contains('hidden')) renderSettings();
}

async function doImport() { reportImport(await api.importPick()); }
$('#empty-import').addEventListener('click', doImport);
$('#pages-import').addEventListener('click', doImport);
$('#empty-keys').addEventListener('click', () => openSettings('providers'));

// Dropped files: images go to the open note (when dropped on it) or the chat box; anything
// else is treated as a chat export to import.
let dragDepth = 0;
let dragImages = false;
let dropOnNote = null;
const overNote = (e) => {
  if (!noteEditor || detailEl.classList.contains('hidden')) return false;
  const r = detailEl.getBoundingClientRect();
  return e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom;
};
function setDropTarget(onNote) {
  if (dropOnNote === onNote) return;
  dropOnNote = onNote;
  const [big, small] = !dragImages
    ? ['Drop your ChatGPT, Claude or Gemini export', '.zip, conversations.json, chat.html, Takeout MyActivity, or Claude’s manifest file']
    : ['Drop to attach to your message', noteEditor ? 'Or drop them on the open note to add them there' : 'PNG, JPG, GIF or WebP · up to 10 at a time'];
  $('#drop-big').textContent = big;
  $('#drop-small').textContent = small;
  $('#drop').classList.toggle('to-note', onNote);
  detailEl.classList.toggle('drop-on', onNote);
}
function endDrag() {
  dragDepth = 0;
  $('#drop').classList.add('hidden');
  detailEl.classList.remove('drop-on');
  dropOnNote = null;
}
window.addEventListener('dragenter', (e) => {
  if (!e.dataTransfer?.types?.includes('Files')) return;
  if (!dragDepth) {
    const items = [...(e.dataTransfer.items || [])].filter((i) => i.kind === 'file');
    dragImages = items.length > 0 && items.every((i) => /^image\//.test(i.type));
    dropOnNote = null;
    setDropTarget(dragImages && overNote(e));
  }
  dragDepth++;
  $('#drop').classList.remove('hidden');
});
window.addEventListener('dragleave', () => { dragDepth = Math.max(0, dragDepth - 1); if (!dragDepth) endDrag(); });
window.addEventListener('dragover', (e) => { e.preventDefault(); if (dragDepth && dragImages) setDropTarget(overNote(e)); });
window.addEventListener('drop', async (e) => {
  e.preventDefault();
  const toNote = overNote(e) && noteEditor;
  endDrag();
  const files = [...(e.dataTransfer?.files || [])];
  const pics = files.filter(isImageFile);
  if (pics.length) {
    if (toNote) await noteEditor.insertImages(pics);
    else await addAttachments(pics);
  }
  for (const f of files.filter((x) => !isImageFile(x))) {
    const p = api.pathForFile(f);
    if (!p) continue;
    toast(`Importing ${f.name}…`);
    reportImport(await api.importFile(p));
  }
});

// ------------------------------------------------------------ controls & keys
$('#controls').addEventListener('click', async (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  const act = b.dataset.act;
  if (act === 'in') galaxy.zoomBy(0.78);
  if (act === 'out') galaxy.zoomBy(1.28);
  if (act === 'reset') { galaxy.home(); closeDetail(); }
  if (act === 'pause') {
    const paused = galaxy.togglePause();
    b.classList.toggle('on', paused);
    $('#pause-ico').innerHTML = paused ? '<path d="M7 5l12 7-12 7z"/>' : '<path d="M9 5v14M15 5v14"/>';
  }
  if (act === 'tune') tuner.toggle();
  if (act === 'full') api.toggleFullscreen();
  if (act === 'words') toggleWords();
  if (act === 'links') toggleLinks();
  if (act === 'hole') setHole(!galaxy.holeOn);
  if (act === 'replay') toggleReplay();
});

window.addEventListener('keydown', (e) => {
  if (paletteOpen()) return;
  const covered = agents.isOpen();
  const inSettings = !$('#settings').classList.contains('hidden');
  if (!inSettings) {
    if (covered && e.key === 'Escape') { if (isTyping()) document.activeElement.blur(); else agents.close(); return; }
    if (/^a$/i.test(e.key) && !isTyping() && !e.ctrlKey && !e.altKey && !e.metaKey) { e.preventDefault(); agents.toggle(); return; }
    if (covered && e.ctrlKey && /^[npj]$/i.test(e.key)) agents.close();
    else if (covered && !e.ctrlKey && (isTyping() || !/^\d$/.test(e.key))) return; // the map's own keys rest while it's covered
  }
  if (!isTyping() && !e.ctrlKey && !e.altKey && !e.metaKey) {
    if (/^e$/i.test(e.key) && !inSettings) { e.preventDefault(); explore.toggle(); return; }
    if (explore.isOpen() && /^[rwldbv]$/i.test(e.key)) return; // these change the map, which is covered
    const mi = Number(e.key);
    if (mi >= 1 && mi <= MODES.length) { e.preventDefault(); agents.close(); setMode(MODES[mi - 1].id); return; }
    if (e.key === 'r' || e.key === 'R') { e.preventDefault(); toggleReplay(); return; }
    if (e.key === '/') { e.preventDefault(); toggleAssist(true); $('#input').focus(); return; }
    if (e.key === 't' || e.key === 'T') { e.preventDefault(); if (state.detail?.type === 'when') closeDetail(); else showDetail('when', 'when'); return; }
    if (e.key === 'w' || e.key === 'W') { e.preventDefault(); toggleWords(); return; }
    if (e.key === 'l' || e.key === 'L') { e.preventDefault(); toggleLinks(); return; }
    if (e.key === 'v' || e.key === 'V') { e.preventDefault(); tuner.toggle(); return; }
    const form = FORM_MODES.find((f) => f.id === state.mode);
    if ((e.key === 'b' || e.key === 'B') && form) { e.preventDefault(); setFormLook(form.menu[(form.menu.indexOf(activeItem(form, galaxy.looks[form.id])) + (e.shiftKey ? form.menu.length - 1 : 1)) % form.menu.length].id); return; }
    if ((e.key === 'b' || e.key === 'B') && state.mode === 'galaxy') { e.preventDefault(); setHole(!galaxy.holeOn); return; }
    if ((e.key === 'd' || e.key === 'D') && state.mode === 'web') { e.preventDefault(); setWeb3D(!galaxy.web3d); return; }
  }
  if (e.key === 'Escape') {
    if (state.lit && paletteOpen() === false && !isTyping()) { clearLight(); return; }
    if (galaxy.replayingNow) return galaxy.stopReplay();
    if (!$('#settings').classList.contains('hidden')) return closeSettings();
    if (!detailEl.classList.contains('hidden')) return closeDetail();
    if (tuner.isOpen() && !explore.isOpen()) { if (isTyping()) document.activeElement.blur(); return tuner.close(); }
    if (explore.isOpen()) { if (isTyping()) document.activeElement.blur(); else explore.close(); return; }
    if (state.chatId && document.activeElement !== $('#input')) return closeChat();
  }
  if (e.ctrlKey && e.key.toLowerCase() === 'k') { e.preventDefault(); openPalette(); }
  if (e.ctrlKey && e.shiftKey && e.key.toLowerCase() === 'n') { e.preventDefault(); newNote(); return; }
  if (e.ctrlKey && e.key.toLowerCase() === 'n') { e.preventDefault(); newChat(); }
  if (e.ctrlKey && e.key.toLowerCase() === 'p') { e.preventDefault(); togglePages(); }
  if (e.ctrlKey && e.key.toLowerCase() === 'j') { e.preventDefault(); toggleAssist(); }
  if (e.ctrlKey && e.key === ',') { e.preventDefault(); openSettings(); }
});

// ------------------------------------------------------------ modes
const MODE_TEXT = {
  web: 'Each topic is a hub. Its chats hang off it, and every memory hangs off the chat it came from.',
  galaxy: 'Every memory, chat and note as a point in space, grouped by topic around one centre.',
  brain: 'Everything you know as one living shape, with each topic in its own region.',
  strata: 'Your brain in layers by date, with the AIs that contributed sitting above them.',
  loop: 'Ideas worth testing, suggested from your own notes and chats. Try one and save what happened.',
  rings: 'A year wheel: oldest in the middle, newest at the edge, one slice per topic.',
};
const remember = (k, v) => { try { localStorage.setItem(k, v); } catch {} };
const recallPref = (k) => { try { return localStorage.getItem(k); } catch { return null; } };
const isTyping = () => {
  const a = document.activeElement;
  return !!a && (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA' || a.tagName === 'SELECT' || a.isContentEditable);
};
const allEntries = () => [...(state.brain?.memories || []), ...(state.brain?.chats || []), ...(state.brain?.notes || [])];
const kindOfEntry = (e) => (e.type === 'chat' ? kindKey('chat', e) : e.type === 'note' ? 'note' : kindKey('memory', e));

function buildModeChrome() {
  $('#modes').innerHTML = MODES.map((m) => `<button data-mode="${m.id}" title="${m.label}: ${m.kicker.toLowerCase()} (${Number(m.n)})">${m.label}</button>`).join('');
  $$('#modes button').forEach((b) => b.addEventListener('click', () => setMode(b.dataset.mode)));
  $('#legend').innerHTML = KINDS.map((k, i) => `<button data-k="${i}" title="Click to show or hide · double-click to show only this"><i style="background:${k.color};color:${k.color}"></i>${k.label}<span class="n"></span></button>`).join('')
    + '<span class="time" title="Colour shows when each entry was saved"><span class="a"></span><i></i><span class="b"></span><span class="lbl"></span></span><span class="ink-key"></span>'
    + '<span class="links" title="Neural links (L)"><span><i class="ln"></i>linked</span><span><i class="ln dots"></i>related</span></span>';
  $$('#legend button').forEach((b) => {
    const bit = 1 << Number(b.dataset.k);
    b.addEventListener('click', () => {
      state.kindMask ^= bit;
      if (!state.kindMask) state.kindMask = 255;
      applyKindMask();
    });
    b.addEventListener('dblclick', () => { state.kindMask = state.kindMask === bit ? 255 : bit; applyKindMask(); });
  });
}

function applyKindMask() {
  galaxy.setKindMask(state.kindMask);
  renderCaption();
  $$('#legend button').forEach((b) => b.classList.toggle('off', !((state.kindMask >> Number(b.dataset.k)) & 1)));
}

function renderLegendCounts() {
  const counts = new Array(KINDS.length).fill(0);
  for (const n of galaxy.nodes) if (!n.off) counts[n.kindIdx]++;
  $$('#legend button').forEach((b) => { b.querySelector('.n').textContent = counts[Number(b.dataset.k)] || ''; });
  const { t0, t1 } = galaxy.domain;
  const fmt = (t) => new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
  const byMonth = state.mode === 'rings' && galaxy.ringsByMonth;
  $('#legend .time .a').textContent = byMonth ? 'Jan' : fmt(t0);
  $('#legend .time .b').textContent = byMonth ? 'Dec' : fmt(t1);
}

function setMode(mode, { save = true, initial = false } = {}) {
  if (!MODES.some((m) => m.id === mode)) mode = 'web';
  explore.close();
  const changed = state.mode !== mode;
  state.mode = mode;
  document.body.dataset.mode = mode;
  document.body.classList.toggle('planned', FORM_MODES.some((f) => f.id === mode));
  galaxy.setMode(mode, initial);
  syncMapStyle();
  if (save) remember('nexus.mode', mode);
  $$('#modes button').forEach((b) => b.classList.toggle('on', b.dataset.mode === mode));
  $('#sb-mode').textContent = MODES.find((m) => m.id === mode)?.label || '';
  if (mode === 'loop') toggleAssist(true, { save: false }); // the ideas list lives in the assistant column
  markRibbon();
  tooltip.classList.add('hidden');
  renderCaption(changed);
  renderSeedsPanel();
  renderLegendCounts();
  tuner.render();
  updateInset();
}

function stat(n, label) { return `<span><b>${n.toLocaleString()}</b>${label}</span>`; }

function renderCaption(animate = false) {
  const el = $('#mode-caption');
  const b = state.brain;
  if (!b) return;
  const m = MODES.find((x) => x.id === state.mode) || MODES[0];
  const entries = allEntries();
  const first = entries.reduce((t, e) => Math.min(t, e.createdAt || t), Date.now());
  const since = new Date(first).toLocaleDateString(undefined, { month: 'short', year: 'numeric' });
  const topics = new Set(entries.map((e) => e.clusterId).filter(Boolean)).size;
  const kinds = (k) => entries.filter((e) => kindOfEntry(e) === k).length;
  const seeds = b.seeds || [];
  let stats = '';
  let acts = '';
  if (state.mode === 'web') {
    const links = galaxy.linkCount || b.memories.reduce((s, m) => s + (m.sources || []).length, 0);
    stats = stat(entries.length, 'entries') + stat(topics, topics === 1 ? 'topic' : 'topics') + stat(links, 'links');
    acts = `<div class="seg" id="cap-dim" title="Show the web flat or in 3D (D)"><button data-dim="2" class="${galaxy.web3d ? '' : 'on'}">2D</button><button data-dim="3" class="${galaxy.web3d ? 'on' : ''}">3D</button></div>`;
  }
  if (state.mode === 'galaxy') {
    stats = stat(entries.length, 'entries') + stat(topics, topics === 1 ? 'topic' : 'topics') + stat(since, 'since');
    acts = `<div class="seg" id="cap-hole" title="The black hole in the middle (B)"><button data-hole="0" class="${galaxy.holeOn ? '' : 'on'}">Plain</button><button data-hole="1" class="${galaxy.holeOn ? 'on' : ''}">Black hole</button></div>`;
  }
  if (state.mode === 'strata') {
    const ais = new Set(b.chats.map((c) => c.provider || c.source).filter((p) => ['claude', 'openai', 'gemini'].includes(p))).size;
    stats = stat(entries.length, 'entries') + stat(ais, ais === 1 ? 'AI' : 'AIs') + stat(since, 'since');
    acts = `<button class="pill" data-cap="twin">${b.twin ? 'Your twin' : 'Build your twin'}</button><button class="pill" data-cap="replay">Replay</button>`;
  }
  if (state.mode === 'rings') {
    const months = new Set(entries.map((e) => { const d = new Date(e.createdAt || Date.now()); return d.getFullYear() * 12 + d.getMonth(); })).size;
    stats = stat(entries.length, 'entries') + stat(topics, topics === 1 ? 'topic' : 'topics') + stat(months, months === 1 ? 'month' : 'months');
    acts = '<button class="pill" data-cap="when">Activity</button><button class="pill" data-cap="table">Table</button>';
  }
  if (state.mode === 'loop') {
    const c = (s) => seeds.filter((x) => x.status === s).length;
    stats = stat(c('untested') + c('testing'), 'to try') + stat(c('held'), 'kept') + stat(c('dead_end'), c('dead_end') === 1 ? 'dead end' : 'dead ends');
  }
  const form = FORM_MODES.find((f) => f.id === state.mode), look = form && formLook(form);
  if (form) {
    const seen = new Set(galaxy.nodes.filter((n) => !n.off && ((state.kindMask >> n.kindIdx) & 1)).map((n) => n.group)).size;
    stats = stat(galaxy.shownCount, galaxy.shownCount === 1 ? 'entry' : 'entries') + stat(seen, seen === 1 ? 'topic' : 'topics');
    const item = activeItem(form, look.id);
    acts = `<div class="seg wrap" id="cap-look" title="Step through these (B)">${form.menu.map((l) => `<button data-form="${l === item ? look.id : l.id}" class="${l === item ? 'on' : ''}">${l.name}</button>`).join('')}</div>`;
  }
  if (tuner.filtered()) acts += `<button class="pill" data-cap="all" title="Stop filtering">Showing ${galaxy.shownCount.toLocaleString()} of ${entries.length.toLocaleString()} ×</button>`;
  workspace.render(look?.name || m.label);
  const html = `<div class="cap-head"><h2>${m.label}</h2><span class="kk">${m.kicker}</span><button data-collapse aria-label="Collapse view controls" title="Collapse (V)">${xIcon}</button><button class="cap-guide" id="guide-btn" title="How to read this view">?</button></div><p>${m.id === 'web' && galaxy.web3d ? 'Each topic is a ball of its chats and memories. Drag to look around, scroll to move in, click a name to open it.' : form ? look.text : MODE_TEXT[m.id]}${m.id === 'galaxy' && galaxy.holeOn ? ` ${holeText()}` : ''}</p><div class="stats">${stats}</div>${acts ? `<div class="acts">${acts}</div>` : ''}${guideHTML()}`;
  const wire = () => {
    $$('#cap-dim button', el).forEach((b) => b.addEventListener('click', () => setWeb3D(b.dataset.dim === '3')));
    $$('#cap-hole button', el).forEach((b) => b.addEventListener('click', () => setHole(b.dataset.hole === '1')));
    $$('#cap-look button', el).forEach((b) => b.addEventListener('click', () => setFormLook(b.dataset.form)));
    $('[data-cap="twin"]', el)?.addEventListener('click', () => showDetail('twin', 'twin'));
    $('[data-cap="replay"]', el)?.addEventListener('click', toggleReplay);
    $('[data-cap="all"]', el)?.addEventListener('click', () => tuner.clear());
    $('[data-cap="when"]', el)?.addEventListener('click', () => showDetail('when', 'when'));
    $('[data-cap="table"]', el)?.addEventListener('click', () => showDetail('table', { rows: 'topic', cols: 'month' }));
    $('#guide-btn', el)?.addEventListener('click', () => { remember('nexus.guide', guideOn() ? '0' : '1'); renderGuide(); });
    $('#guide-hide', el)?.addEventListener('click', () => { remember('nexus.guide', '0'); renderGuide(); });
    $('#guide-btn', el)?.classList.toggle('on', guideOn());
  };
  if (animate && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
    el.classList.add('swap');
    clearTimeout(renderCaption.t);
    renderCaption.t = setTimeout(() => { el.innerHTML = html; wire(); el.classList.remove('swap'); }, 110);
  } else { clearTimeout(renderCaption.t); el.classList.remove('swap'); el.innerHTML = html; wire(); } // a caption still on its way would be out of date
}

// ------------------------------------------------------------ replay
function toggleReplay() {
  explore.close();
  if (galaxy.replayingNow) { galaxy.stopReplay(); return; }
  if (!galaxy.replay(state.mode === 'galaxy' ? 12 : 10)) { toast('Nothing to replay yet.'); return; }
  $('#replay').classList.remove('hidden');
  $('#replay-btn')?.classList.add('on');
}
function onReplayUI(p, t) {
  if (p == null) {
    $('#replay').classList.add('hidden');
    $('#replay-btn')?.classList.remove('on');
    return;
  }
  $('#replay-date').textContent = new Date(t).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
  $('#replay-bar').style.width = `${(p * 100).toFixed(1)}%`;
}
$('#replay-stop').addEventListener('click', () => galaxy.stopReplay());

// ------------------------------------------------------------ the loop: ideas to test (seeds)
const SEED_META = {
  untested: ['To try', '#9887ef'], testing: ['Trying', '#d28e05'], held: ['Worked', '#0aac23'], dead_end: ['Dead end', '#8a8a92'],
};
const SEED_ORDER = { testing: 0, untested: 1, held: 2, dead_end: 3 };

function renderSeedsPanel() {
  const panel = $('#seeds');
  const show = state.mode === 'loop' && !document.body.classList.contains('chatting');
  panel.classList.toggle('hidden', !show);
  if (!show || !state.brain) return;
  const seeds = (state.brain.seeds || []).slice().sort((a, b) => (SEED_ORDER[a.status] - SEED_ORDER[b.status]) || b.createdAt - a.createdAt);
  const held = seeds.filter((s) => s.status === 'held').length;
  const dead = seeds.filter((s) => s.status === 'dead_end').length;
  $('#seeds-meta').textContent = seeds.length ? `${seeds.length} ${seeds.length === 1 ? 'idea' : 'ideas'} · ${held} worked · ${dead} ${dead === 1 ? 'dead end' : 'dead ends'}` : '';
  const list = $('#seed-list');
  if (!seeds.length) {
    list.innerHTML = '<div class="seed-empty">No ideas yet. Nexus reads your open questions, dead ends and ideas and suggests directions you haven’t tried. The more your brain holds, the better they get.</div>';
    return;
  }
  list.innerHTML = seeds.map((s) => {
    const [lab, color] = SEED_META[s.status] || SEED_META.untested;
    const sel = s.id === state.selectedSeed;
    const open = s.status === 'untested' || s.status === 'testing';
    let acts = '';
    if (sel && open) acts = `<div class="acts"><button class="pill primary" data-act="test">${s.status === 'testing' && s.chatId ? 'Open the chat' : 'Try with AI'}</button><button class="pill" data-act="wb">Save result</button><button class="pill danger" data-act="del">Discard</button></div>`;
    if (sel && !open) acts = `<div class="acts">${s.resultId ? '<button class="pill" data-act="result">Open the result</button>' : ''}${s.chatId ? '<button class="pill" data-act="chat">Open the chat</button>' : ''}<button class="pill danger" data-act="del">Delete</button></div>`;
    const wb = sel && state.writingBack === s.id
      ? `<div class="wb"><textarea placeholder="What happened when you tried it?">${esc(state.wbDraft || '')}</textarea><div class="acts" style="margin-top:0"><button class="pill primary" data-act="held">It worked</button><button class="pill" data-act="dead">Dead end</button><button class="pill" data-act="cancel">Cancel</button></div></div>`
      : '';
    return `<div class="seed ${sel ? 'sel' : ''}" data-id="${s.id}" style="--sc:${color}">
      <div class="top"><span class="st">${lab}</span><span class="age">${rel(s.outcomeAt || s.createdAt)}</span></div>
      <div class="t">${esc(s.text)}</div>
      ${s.why ? `<div class="w">${esc(s.why)}</div>` : ''}
      ${s.firstStep && open ? `<div class="f"><b>First step</b>${esc(s.firstStep)}</div>` : ''}
      ${s.outcome ? `<div class="o">→ ${esc(s.outcome)}</div>` : ''}
      ${wb || acts}
    </div>`;
  }).join('');
  $('.seed.sel textarea', list)?.focus();
}

function selectSeed(id, { scroll = false } = {}) {
  state.selectedSeed = state.selectedSeed === id && !scroll ? null : id;
  if (state.writingBack && state.writingBack !== state.selectedSeed) state.writingBack = null;
  galaxy.selectSeed(state.selectedSeed);
  renderSeedsPanel();
  if (scroll && state.selectedSeed) $(`.seed[data-id="${state.selectedSeed}"]`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
}

$('#seed-list').addEventListener('click', async (e) => {
  const card = e.target.closest('.seed');
  if (!card) return;
  const s = (state.brain.seeds || []).find((x) => x.id === card.dataset.id);
  if (!s) return;
  const act = e.target.closest('[data-act]')?.dataset.act;
  if (!act) { if (!e.target.closest('textarea')) selectSeed(s.id); return; }
  if (act === 'test') {
    if (s.status === 'testing' && s.chatId && state.brain.chats.some((c) => c.id === s.chatId)) { openChat(s.chatId); return; }
    await api.updateSeed({ id: s.id, patch: { status: 'testing' } });
    newChat();
    state.testingSeed = s.id;
    $('#input').value = `I want to test an idea from my own notes: "${s.text}".${s.why ? `\nWhy it came up: ${s.why}` : ''}${s.firstStep ? `\nSuggested first test: ${s.firstStep}` : ''}\n\nHelp me run this test properly: exactly what to do, what result would show it holds, and what would show it's a dead end.`;
    autosize();
    $('#input').focus();
  }
  if (act === 'wb') { state.writingBack = s.id; state.wbDraft = ''; renderSeedsPanel(); }
  if (act === 'cancel') { state.writingBack = null; renderSeedsPanel(); }
  if (act === 'held' || act === 'dead') {
    const text = $('textarea', card)?.value || '';
    const r = await api.writeBackSeed({ id: s.id, outcome: text, held: act === 'held' });
    if (!r.ok) { toast(r.error, { kind: 'error' }); return; }
    state.writingBack = null;
    toast(act === 'held' ? 'Saved to your brain: it worked.' : 'Saved to your brain as a dead end.', { kind: 'gold' });
  }
  if (act === 'del') {
    if (e.target.dataset.confirm !== '1') { e.target.dataset.confirm = '1'; e.target.textContent = 'Click again'; return; }
    await api.deleteSeed(s.id);
    if (state.selectedSeed === s.id) selectSeed(null);
  }
  if (act === 'result' && s.resultId) showDetail('memory', s.resultId);
  if (act === 'chat' && s.chatId) openChat(s.chatId);
});
$('#seed-list').addEventListener('input', (e) => { if (e.target.tagName === 'TEXTAREA') state.wbDraft = e.target.value; });

$('#seeds-gen').addEventListener('click', async (e) => {
  const b = e.currentTarget;
  b.disabled = true;
  b.textContent = 'Reading your brain…';
  const r = await api.generateSeeds();
  b.disabled = false;
  b.textContent = 'Suggest more';
  if (!r.ok) { toast(r.error, { kind: 'error' }); return; }
  toast(`${r.seeds.length} new ${r.seeds.length === 1 ? 'idea' : 'ideas'} to try · ${r.by}`, { kind: 'gold' });
  if (r.seeds[0]) setTimeout(() => selectSeed(r.seeds[0].id, { scroll: true }), 300);
});

// ------------------------------------------------------------ the twin
function showTwin() {
  const t = state.brain.twin;
  detailEl.classList.add('wide');
  detailEl.innerHTML = `
    <div class="panel-head"><div class="d-kicker"><span class="dot" style="background:var(--gold)"></span>Your twin · written from your brain</div><button class="ghost" data-x>${xIcon}</button></div>
    <div class="d-body">
      <div class="d-title">${t ? `${esc(state.settings.name)}, according to your brain` : 'No twin yet'}</div>
      <div class="twin-strata"></div>
      ${t
        ? `<div class="twin-meta">Rebuilt ${rel(t.at)} from ${t.entries} entries${t.by ? ` · ${esc(t.by)}` : ''}. You can rebuild it any time.</div><div class="md twin-body">${md(t.text)}</div>`
        : '<div class="d-sub">A twin is a short portrait of you that any AI can read, written from your brain. Rebuild it whenever you like.</div>'}
      <div class="d-actions"><button class="pill primary" id="twin-build">${t ? 'Rebuild twin' : 'Build my twin'}</button>${t ? '<button class="pill" id="twin-copy">Copy</button>' : ''}</div>
    </div>`;
  detailEl.classList.remove('hidden');
  updateInset();
  $('[data-x]', detailEl).onclick = closeDetail;
  $('#twin-copy', detailEl)?.addEventListener('click', async () => { await api.copy(t.text); toast('Twin copied — paste it into any AI'); });
  $('#twin-build', detailEl).onclick = async (e) => {
    e.target.disabled = true;
    e.target.textContent = 'Reading your brain…';
    const r = await api.rebuildTwin();
    if (!r.ok) { toast(r.error, { kind: 'error' }); e.target.disabled = false; e.target.textContent = t ? 'Rebuild twin' : 'Build my twin'; }
  };
}

// ------------------------------------------------------------ command palette
const pal = { rows: [], sel: 0 };
const palInput = $('#palette-input');
const ICON = {
  mode: '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.7"><circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="2"/></svg>',
  act: '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.7"><path d="M5 12h14M13 6l6 6-6 6"/></svg>',
};
function openPalette() {
  $('#palette').classList.remove('hidden');
  palInput.value = '';
  pal.sel = 0;
  renderPalette();
  palInput.focus();
}
function closePalette() { $('#palette').classList.add('hidden'); }
const paletteOpen = () => !$('#palette').classList.contains('hidden');

function paletteCommands() {
  const graph = galaxy.look === 'graph';
  return [
    ...MODES.map((m) => ({ group: 'Views', title: `${m.label}`, sub: `${m.kicker} · ${Number(m.n) % 10}`, icon: ICON.mode, keys: String(Number(m.n) % 10), run: () => setMode(m.id) })),
    { group: 'Views', title: 'Agents', sub: 'A', stay: true, icon: ICON.mode, run: () => agents.open() },
    ...explore.TABS.map(([id, name]) => ({ group: 'Views', title: `Explore: ${name}`, sub: id === 'overview' ? 'E' : '', icon: ICON.mode, run: () => explore.open(id) })),
    { group: 'Actions', title: 'Give an agent a task', sub: 'Agents', stay: true, icon: ICON.act, run: () => agents.open('new') },
    { group: 'Actions', title: 'New chat', sub: 'Ctrl+N', icon: ICON.act, run: () => { toggleAssist(true); newChat(); } },
    { group: 'Actions', title: 'New note', sub: 'Ctrl+Shift+N', icon: ICON.act, run: () => newNote() },
    { group: 'Actions', title: 'Replay your brain over time', sub: 'R', icon: ICON.act, run: () => toggleReplay() },
    { group: 'Actions', title: 'Suggest ideas to test', sub: 'Loop', icon: ICON.act, run: () => { setMode('loop'); setTimeout(() => $('#seeds-gen').click(), 400); } },
    { group: 'Actions', title: state.brain?.twin ? 'Open my twin' : 'Build my twin', sub: '', icon: ICON.act, run: () => showDetail('twin', 'twin') },
    { group: 'Actions', title: 'Activity', sub: 'T', icon: ICON.act, run: () => showDetail('when', 'when') },
    { group: 'Actions', title: 'Build a table', sub: 'topics by month', icon: ICON.act, run: () => showDetail('table', { rows: 'topic', cols: 'month' }) },
    { group: 'Actions', title: 'Topics as waves', sub: 'table', icon: ICON.act, run: () => showDetail('table', { rows: 'topic', cols: 'week', form: 'waves' }) },
    { group: 'Actions', title: galaxy.linksOn ? 'Hide neural links' : 'Show neural links', sub: 'L', icon: ICON.act, run: () => toggleLinks() },
    { group: 'Actions', title: galaxy.words.on ? 'Hide words on the map' : 'Show words on the map', sub: 'W', icon: ICON.act, run: () => toggleWords() },
    ...(state.lit ? [{ group: 'Actions', title: 'Clear highlighted entries', sub: 'Esc', icon: ICON.act, run: () => clearLight() }] : []),
    { group: 'Actions', title: 'Toggle sidebar', sub: 'Ctrl+P', icon: ICON.act, run: () => togglePages() },
    { group: 'Actions', title: 'Toggle assistant', sub: 'Ctrl+J', icon: ICON.act, run: () => toggleAssist() },
    { group: 'Actions', title: graph ? 'Use the space look' : 'Use the graph look', sub: 'Appearance', icon: ICON.act, run: () => setLook(graph ? 'space' : 'graph') },
    { group: 'Actions', title: galaxy.holeOn ? 'Hide the black hole in Galaxy' : 'Show the black hole in Galaxy', sub: 'B', icon: ICON.act, run: () => { setMode('galaxy'); setHole(!galaxy.holeOn); } },
    { group: 'Actions', title: galaxy.web3d ? 'Show the Web view flat' : 'Show the Web view in 3D', sub: 'D', icon: ICON.act, run: () => { setMode('web'); setWeb3D(!galaxy.web3d); } },
    ...FORM_MODES.flatMap((f) => f.menu.map((l) => ({ group: 'Views', title: `${f.label}: ${l.name}`, sub: state.mode === f.id && activeItem(f, galaxy.looks[f.id]) === l ? 'in use' : '', icon: ICON.mode, run: () => setFormLook(l.id, f.id) }))),
    ...tuner.setups().map((s) => ({ group: 'Views', title: `Setup: ${s.name}`, sub: 'saved', icon: ICON.mode, run: () => tuner.use(s) })),
    { group: 'Actions', title: 'Adjust this view', sub: 'V', icon: ICON.act, run: () => tuner.open() },
    { group: 'Actions', title: 'Import chat history', sub: '', icon: ICON.act, run: () => doImport() },
    { group: 'Actions', title: 'Back up and restore', sub: 'Settings', icon: ICON.act, run: () => openSettings('backup') },
    { group: 'Actions', title: 'Take the tour', sub: '', icon: ICON.act, run: () => tour() },
    { group: 'Actions', title: 'Settings', sub: 'Ctrl+,', icon: ICON.act, run: () => openSettings() },
  ];
}

function renderPalette() {
  const q = palInput.value.trim().toLowerCase();
  const hit = (s) => String(s || '').toLowerCase().indexOf(q);
  const mark = (s) => {
    const str = String(s || '');
    const i = q ? str.toLowerCase().indexOf(q) : -1;
    return i < 0 ? esc(str) : `${esc(str.slice(0, i))}<mark>${esc(str.slice(i, i + q.length))}</mark>${esc(str.slice(i + q.length))}`;
  };
  const rows = paletteCommands().filter((c) => !q || hit(c.title) >= 0 || hit(c.sub) >= 0);
  if (q.length >= 2 && state.brain) {
    const found = [];
    const add = (type, id, title, body, sub, color) => {
      const ti = hit(title), bi = hit(body);
      if (ti < 0 && bi < 0) return;
      found.push({ score: (ti >= 0 ? 0 : 100) + Math.max(ti, 0) / 10 + (ti < 0 ? bi / 1000 : 0), type, id, title, sub, color });
    };
    const kc = (k) => KINDS.find((x) => x.id === k)?.color || '#aaa';
    for (const n of state.brain.notes || []) add('note', n.id, n.title || 'Untitled', plainBody(n.body),`note · ${rel(n.updatedAt)}`, kc('note'));
    for (const m of state.brain.memories) add('memory', m.id, m.text, '', `${(m.kind || 'fact').replace('_', ' ')} · ${clusterName(m.clusterId)}`, kc(kindKey('memory', m)));
    for (const c of state.brain.chats) add('chat', c.id, c.title, c.summary, `${label(c.provider || c.source)} chat · ${rel(c.updatedAt)}`, kc('conversation'));
    for (const s of state.brain.seeds || []) add('seed', s.id, s.text, s.why, `idea · ${(SEED_META[s.status] || SEED_META.untested)[0].toLowerCase()}`, (SEED_META[s.status] || SEED_META.untested)[1]);
    found.sort((a, b) => a.score - b.score);
    for (const f of found.slice(0, 14)) {
      rows.push({
        group: 'In your brain', title: f.title, sub: f.sub, color: f.color,
        run: () => {
          if (f.type === 'chat') { openChat(f.id); galaxy.focusNode(f.id); showDetail('chat', f.id); }
          else if (f.type === 'seed') { setMode('loop'); setTimeout(() => selectSeed(f.id, { scroll: true }), 300); }
          else { galaxy.focusNode(f.id); showDetail(f.type, f.id); }
        },
      });
    }
  }
  if (q.length >= 2) {
    const words = palInput.value.trim();
    rows.push({ group: 'Ask', title: `Light up everything about “${words}” on the map`, sub: '', icon: ICON.act, run: async () => { const r = await api.resolveShow({ query: words }); if (r.ok) lightEntries(r.ids, r.label); else toast(r.error, { kind: 'error' }); } });
  }
  if (q && !rows.length) rows.push({ group: 'Ask', title: `Ask your brain: “${palInput.value.trim()}”`, sub: 'Enter', icon: ICON.act, run: () => { $('#input').value = palInput.value.trim(); autosize(); send(); } });
  else if (q) rows.push({ group: 'Ask', title: `Ask your brain: “${palInput.value.trim()}”`, sub: '', icon: ICON.act, run: () => { $('#input').value = palInput.value.trim(); autosize(); send(); } });
  pal.rows = rows;
  pal.sel = Math.min(pal.sel, Math.max(rows.length - 1, 0));
  let last = '';
  $('#palette-res').innerHTML = rows.map((r, i) => {
    const head = r.group !== last ? `<div class="grp">${esc(r.group)}</div>` : '';
    last = r.group;
    const ic = r.color ? `<i style="background:${r.color}"></i>` : r.icon || '';
    return `${head}<div class="row ${i === pal.sel ? 'on' : ''}" data-i="${i}"><span class="ic">${ic}</span><span class="tt">${mark(r.title)}</span><span class="sub">${esc(r.sub || '')}</span></div>`;
  }).join('');
  $('#palette-res .row.on')?.scrollIntoView({ block: 'nearest' });
}

function runPalette(i) {
  const r = pal.rows[i];
  if (!r) return;
  closePalette();
  if (!r.stay && !/^(Settings|Import chat history)$/.test(r.title)) agents.close(); // it opens on the map
  r.run();
}
palInput.addEventListener('input', () => { pal.sel = 0; renderPalette(); });
palInput.addEventListener('keydown', (e) => {
  if (e.key === 'ArrowDown') { e.preventDefault(); pal.sel = Math.min(pal.sel + 1, pal.rows.length - 1); renderPalette(); }
  if (e.key === 'ArrowUp') { e.preventDefault(); pal.sel = Math.max(pal.sel - 1, 0); renderPalette(); }
  if (e.key === 'Enter') { e.preventDefault(); runPalette(pal.sel); }
  if (e.key === 'Escape') { e.preventDefault(); closePalette(); }
});
$('#palette-res').addEventListener('mousemove', (e) => {
  const row = e.target.closest('.row');
  if (row && Number(row.dataset.i) !== pal.sel) { pal.sel = Number(row.dataset.i); $$('#palette-res .row').forEach((x) => x.classList.toggle('on', Number(x.dataset.i) === pal.sel)); }
});
$('#palette-res').addEventListener('click', (e) => { const row = e.target.closest('.row'); if (row) runPalette(Number(row.dataset.i)); });
$('#palette').addEventListener('mousedown', (e) => { if (e.target.id === 'palette') closePalette(); });


// ------------------------------------------------------------ highlighting entries on the map
// Charts, tables, topic summaries and your AI can highlight entries: those dots stand out, the rest step back.
function lightEntries(ids, label, { source = 'search', from = null, to = null, undo = null, stay = false } = {}) {
  if (!stay) explore.close();
  const count = galaxy.light(ids, { around: true });
  state.lit = count ? { label, count, near: galaxy.litNear, source, from, to, ids: [...ids], undo } : null;
  renderLitBar();
  if (state.detail?.type === 'when') views.renderWhen(detailEl);
  if (!count) toast('Nothing matched on the map.');
  return count;
}
function clearLight() {
  galaxy.unlight();
  state.lit = null;
  renderLitBar();
  if (state.detail?.type === 'when') views.renderWhen(detailEl);
}
function renderLitBar() {
  const bar = $('#litbar');
  const L = state.lit;
  if (!L) { bar.classList.add('hidden'); return; }
  bar.innerHTML = `<span class="pulse"></span><span class="t">${esc(L.label)}</span><span class="n" title="Bright: a direct match. Dimmer: not a match itself, but linked to one."><b>${L.count}</b> found${L.near ? ` · <b class="near">${L.near}</b> linked to them` : ''}</span>${L.undo ? '<button class="pill" data-undo>Undo</button>' : ''}<button class="ghost" data-clear title="Clear (Esc)">${xIcon}</button>`;
  bar.classList.remove('hidden');
  $('[data-clear]', bar).onclick = clearLight;
  $('[data-undo]', bar)?.addEventListener('click', () => { const u = L.undo; clearLight(); u?.(); });
}

const tuner = createTuner({
  $, $$, esc, galaxy, state, toast, remember, recallPref, xIcon, setMode, setFormLook, toggleLinks, toggleWords,
  form: () => { const f = FORM_MODES.find((x) => x.id === state.mode); return f && { id: f.id, look: formLook(f), item: activeItem(f, galaxy.looks[f.id]) }; },
  onChange: (kinds) => {
    if (kinds != null && kinds !== state.kindMask) { state.kindMask = kinds; galaxy.setKindMask(kinds); $$('#legend button').forEach((b) => b.classList.toggle('off', !((kinds >> Number(b.dataset.k)) & 1))); }
    document.body.dataset.ink = galaxy.inkMode;
    $('#legend .ink-key').innerHTML = tuner.key();
    renderLegendCounts();
    renderCaption(false);
  },
  onToggle: (on) => {
    if (on && $('#stage').clientWidth <= 1030 && state.detail) closeDetail();
    $('#tune-btn').classList.toggle('on', on);
    remember('nexus.studio', on ? '1' : '0');
    updateInset();
  },
});
/** A named part of a planned view was pressed. */
function openPart(t) {
  if ('open' in t) { tuner.setOpts({ open: t.open }); return; }
  if (t.topic) { galaxy.setFocus(t.topic); showDetail('cluster', t.topic); return; }
  if (!t.ids.length) return;
  lightEntries(t.ids, t.text);
  showDetail('part', { name: t.text, ids: t.ids });
}

const views = createViews({
  $, $$, esc, galaxy, state, toast, xIcon,
  light: (ids, label, opts) => lightEntries(ids, label, opts),
  clearLight: () => clearLight(),
  showDetail: (...a) => showDetail(...a),
  closeDetail: () => closeDetail(),
  only: (ids, name) => { closeDetail(); clearLight(); tuner.only(ids, name); },
  open: (n) => { galaxy.focusNode(n.id); if (n.kind === 'chat') openChat(n.id); showDetail(n.kind, n.id); },
});

const agents = createAgents({
  modelText: (p) => (state.settings.providers[p].mode === 'subscription' ? picker.text(p) : 'Default model'), // agents always run on the subscription tools
  api, $, $$, esc, md, rel, toast, label, clusterName,
  entry: (id) => byId(id),
  notes: () => state.brain?.notes || [],
  defaultProvider: () => state.settings?.defaultProvider,
  light: (ids, text) => { closeDetail(); lightEntries(ids, text); },
  onToggle: () => onCover(),
});
/** Agents and Explore cover the map: nothing is drawn under them, and no view is marked as showing. */
function onCover() {
  const over = document.body.classList.contains('agents-open') ? 'Agents' : explore.isOpen() ? 'Explore' : '';
  galaxy.suspend(!!over);
  tooltip.classList.add('hidden');
  $('#sb-mode').textContent = over || MODES.find((m) => m.id === state.mode)?.label || '';
  $$('#modes button').forEach((b) => b.classList.toggle('on', !over && b.dataset.mode === state.mode));
  markRibbon();
}
const explore = createExplore({
  api, $, $$, esc, state, rel, label, clusterName, toast, trunc, plainBody, xIcon, remember, recall: recallPref,
  showDetail: (type, id) => { if (type === 'chat') openChat(id); showDetail(type, id); },
  light: (ids, text) => { closeDetail(); lightEntries(ids, text); },
  onToggle: () => onCover(),
  refreshed: (t) => { state.tidy = t; renderHome(); },
  ask: (text) => { toggleAssist(true); const i = $('#input'); i.value = text; i.dispatchEvent(new Event('input', { bubbles: true })); i.focus(); },
});
function tour(after) {
  closeSettings(); closeDetail(); agents.close(); explore.close();
  startTour({ prepare: (what) => (what === 'pages' ? togglePages(true, { save: false }) : toggleAssist(true, { save: false })), done: after });
}
// what these open sits under the Agents screen, so it steps aside first
$('#titlebar').addEventListener('click', (e) => { if (e.target.closest('#pages-btn, #modes button, #note-btn, #chat-btn, #assist-btn')) agents.close(); }, true);

const holeText = () => {
  const { name, next } = galaxy.holeSize;
  return `Your black hole is at the ${name} stage${next ? `. At ${next[0].toLocaleString()} entries it reaches ${next[1]}` : ', the last one'}.`;
};
const syncHole = () => $('[data-act="hole"]').classList.toggle('on', galaxy.holeOn);
function setHole(on) {
  galaxy.setHole(on);
  remember('nexus.hole', on ? '1' : '0');
  syncHole();
  renderCaption(false);
  toast(on ? holeText() : 'The black hole is off');
}

function setWeb3D(on) {
  galaxy.setWeb3D(on);
  remember('nexus.web3d', on ? '1' : '0');
  renderCaption(false);
}

const brainLook = () => BRAIN_LOOKS.find((l) => l.id === galaxy.brainLook) || BRAIN_LOOKS[0];
const brainButtons = () => BRAIN_LOOKS.map((l) => `<button data-brain="${l.id}" class="${l.id === galaxy.brainLook ? 'on' : ''}">${l.name}</button>`).join('');
function setBrainLook(id) {
  galaxy.setBrainLook(id);
  syncMapStyle();
  remember('nexus.brain', galaxy.brainLook);
  remember('nexus.looks', JSON.stringify(galaxy.looks));
  document.body.dataset.brain = galaxy.brainLook;
  renderCaption(false);
  tuner.render();
}

const formLook = (form) => form.looks.find((l) => l.id === galaxy.looks[form.id]) || form.looks[0];
function setFormLook(id, mode = state.mode) {
  galaxy.setLookOf(mode, id);
  if (mode !== state.mode) setMode(mode);
  else syncMapStyle();
  if (mode === 'brain') {
    document.body.dataset.brain = galaxy.brainLook;
    remember('nexus.brain', galaxy.brainLook);
  }
  remember('nexus.looks', JSON.stringify(galaxy.looks));
  if (galaxy.opts.open != null) tuner.setOpts({ open: null });
  renderCaption(false);
  tuner.render();
}

function setLook(look) {
  galaxy.setLook(look);
  remember('nexus.look', look);
  document.body.dataset.look = look;
  syncHole();
  renderCaption(false);
}

function renderCounts() {
  const b = state.brain;
  if (!b) return;
  const n = b.memories.length + b.chats.length + (b.notes || []).length;
  $('#sb-count').textContent = `${n.toLocaleString()} ${n === 1 ? 'entry' : 'entries'}`;
}

const DOT_SIZES = [['s', 'Small', 0.34], ['m', 'Medium', 0.55], ['l', 'Large', 0.9]];
function setDotSize(id, { save = true } = {}) {
  const d = DOT_SIZES.find((x) => x[0] === id) || DOT_SIZES[0];
  galaxy.setDots(d[2]);
  state.dotSize = d[0];
  if (save) remember('nexus.dots', d[0]);
}

function toggleLinks(force) {
  const on = typeof force === 'boolean' ? force : !galaxy.linksOn;
  galaxy.setLinks(on);
  remember('nexus.links', on ? '1' : '0');
  $('[data-act="links"]')?.classList.toggle('on', on);
  document.body.classList.toggle('links-off', !on);
  tuner.render();
  if (typeof force !== 'boolean') toast(!on ? 'Neural links are hidden' : ['strata', 'loop'].includes(galaxy.mode) ? 'Neural links are on. In this view they show when you point at a dot.' : 'Neural links are showing');
}

// Keep words independent of labels and of the other views' preferences.
function syncMapStyle() {
  const words = galaxy.spinal ? recallPref('nexus.spinalWords') : null;
  const on = (words ?? recallPref('nexus.words')) !== '0';
  galaxy.setWords(on);
  $('[data-act="words"]')?.classList.toggle('on', on);
  document.body.dataset.ink = galaxy.inkMode;
  $('#legend .ink-key').innerHTML = tuner.key();
}
function toggleWords(force) {
  const on = typeof force === 'boolean' ? force : !galaxy.words.on;
  galaxy.setWords(on);
  remember(galaxy.spinal ? 'nexus.spinalWords' : 'nexus.words', on ? '1' : '0');
  $('[data-act="words"]')?.classList.toggle('on', on);
  tuner.render();
  if (typeof force !== 'boolean') toast(on ? 'Words will surface on the map now and then' : 'Words on the map are off');
}

// ------------------------------------------------------------ reading this view
const LINK_ROW = ['Links', 'Solid: a memory and its chat. Dotted: entries that share distinctive words. Point at a dot to light up its own.'];
const MODE_GUIDE = {
  web: [['Dots', 'White dots are topics. Coloured dots are entries, coloured by kind as the key shows.'], ['Lines', 'Grey joins an entry to its topic.'], LINK_ROW, ['Size', 'Bigger topics hold more; bigger entries matter more.']],
  galaxy: [['Place', 'Grouped by topic around one centre.'], ['Black hole', 'Press B to turn it on or off. It grows with the number of entries, and grains of every topic’s light fall into it.'], ['Colour', 'What kind of entry it is, as the key shows.'], ['Size', 'Longer chats and more important memories are bigger.'], LINK_ROW],
  strata: [['Place', 'Time runs bottom to top, one layer per period. The AIs sit above.'], ['Colour', 'When it was saved, oldest to newest.'], ['Size', 'A bigger point holds more.'], ['Lines', 'Which AI each entry came from.']],
  loop: [['Place', 'Ideas to try in the grid; ones that worked in the circle.'], ['Colour', 'An idea’s status; your brain below by time.'], ['Size', 'The idea you picked is larger.'], ['Lines', 'From an idea back to the entries it came from.']],
  brain: [['Place', 'Neural puts recent entries inside the brain and older ones along the cord and paired branches. Click a topic label to explore it.'], ['Colour', 'Choose topic, kind, AI or age.'], ['Particles', 'Each bright point opens an entry. Its surrounding particles move with it when you change layouts.'], LINK_ROW],
  shapes: [['Place', 'Grouped by what you choose with V: topic, kind, AI, tag, date and more.'], ['Particles', 'Every entry gets the same amount, so fuller means more.'], ['Names', 'Click one to see what is in it.'], LINK_ROW],
  data: [['Place', 'Read from the axes and names. V changes what they measure.'], ['Particles', 'Every entry gets the same amount, so fuller means more.'], ['Names', 'Click one to see what is in it.'], ['Points', 'Each bright point is one entry. Click it to open it.']],
  rings: [['Place', 'Oldest in the middle, newest at the edge, one slice per topic.'], ['Colour', 'When it was saved, as the key shows.'], ['Size', 'A bigger point holds more.'], ['Lines', 'Each topic growing outward over time.']],
};
const guideOn = () => recallPref('nexus.guide') === '1';
function guideHTML() {
  const rows = MODE_GUIDE[state.mode];
  if (!rows || !guideOn()) return '';
  return `<div class="guide-card glass"><div class="gh"><span>How to read this view</span><button class="ghost" id="guide-hide" title="Hide">${xIcon}</button></div>
    <dl>${rows.map(([k, v]) => `<dt>${k}</dt><dd>${esc(v)}</dd>`).join('')}</dl>
    <div class="gf">Drag to turn · right-drag to pan · scroll to zoom · <kbd>T</kbd> activity</div></div>`;
}
function renderGuide() { renderCaption(false); }

// ------------------------------------------------------------ sign up / sign in
// Each install starts with its own account (kept on this PC); the app opens once you're signed in.
function showGate(auth) {
  return new Promise((done) => {
    const gate = $('#gate'), body = $('#gate-body');
    gate.classList.remove('hidden');
    const okEmail = (e) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e);
    const stay = (on = true) => `<label class="check"><input type="checkbox" id="g-stay" ${on ? 'checked' : ''}/> Keep me signed in on this PC</label>`;
    const form = (view) => {
      if (view === 'signup') body.innerHTML = `
        <h1>Create your Nexus account</h1>
        <p class="sub">One brain for Claude, ChatGPT and Gemini. Next you'll connect your own AI subscriptions or API keys.</p>
        <label>Name<input class="field" id="g-name" autocomplete="name" /></label>
        <label>Email<input class="field" id="g-email" type="email" autocomplete="email" spellcheck="false" placeholder="you@example.com" /></label>
        <label>Password<input class="field" id="g-pw" type="password" autocomplete="new-password" placeholder="At least 8 characters" /></label>
        <label>Confirm password<input class="field" id="g-pw2" type="password" autocomplete="new-password" /></label>
        ${stay()}<label class="check hidden" id="g-hello-row" style="margin-top:-12px"><input type="checkbox" id="g-hello" checked/> Also lock Nexus with Windows Hello (PIN, fingerprint or face)</label><button class="pill primary go" id="g-go">Create account</button><div class="err" id="g-err"></div>`;
      else if (view === 'signin') body.innerHTML = `
        <h1>Welcome back${auth.name ? `, ${esc(auth.name.split(' ')[0])}` : ''}</h1>
        <p class="sub">Sign in to open your brain.</p>
        <label>Email<input class="field" id="g-email" type="email" autocomplete="email" spellcheck="false" value="${esc(auth.email)}" /></label>
        <label>Password<input class="field" id="g-pw" type="password" autocomplete="current-password" /></label>
        ${stay(auth.stayIn)}<button class="pill primary go" id="g-go">Sign in</button><div class="err" id="g-err"></div>
        <div class="alt"><a id="g-forgot">Forgot your password?</a></div>`;
      else if (view === 'hello') body.innerHTML = `
        <h1>Nexus is locked</h1>
        <p class="sub">Confirm it's you with Windows Hello: your PIN, fingerprint or face.</p>
        <button class="pill primary go" id="g-go">Unlock with Windows Hello</button><div class="err" id="g-err"></div>
        <div class="alt"><a id="g-back">Use my Nexus password instead</a></div>`;
      else body.innerHTML = `
        <h1>Set a new password</h1>
        <p class="sub">Your account lives only on this PC, so there's no reset email: anyone signed in to this Windows account can set a new password here. Linked phones sign in with the new one.</p>
        <label>New password<input class="field" id="g-pw" type="password" autocomplete="new-password" placeholder="At least 8 characters" /></label>
        <label>Confirm password<input class="field" id="g-pw2" type="password" autocomplete="new-password" /></label>
        <button class="pill primary go" id="g-go">Save and sign in</button><div class="err" id="g-err"></div>
        <div class="alt"><a id="g-back">Back to sign in</a></div>`;
      const v = (id) => $(`#${id}`, body)?.value ?? '';
      const err = (t) => { $('#g-err', body).textContent = t; };
      $('#g-forgot', body)?.addEventListener('click', () => form('reset'));
      $('#g-back', body)?.addEventListener('click', () => form('signin'));
      const go = $('#g-go', body);
      const submit = async () => {
        if (view === 'hello') {
          go.disabled = true;
          const r = await api.auth.hello();
          go.disabled = false;
          if (!r.ok) return err(r.error);
          gate.classList.add('hidden');
          return done(view);
        }
        const pw = v('g-pw');
        if (view !== 'reset' && !okEmail(v('g-email').trim())) return err('Enter a valid email address.');
        if (view === 'signup' && !v('g-name').trim()) return err('Enter your name.');
        if (view !== 'signin' && pw.length < 8) return err('Use at least 8 characters for your password.');
        if (view !== 'signin' && pw !== v('g-pw2')) return err('The passwords don’t match.');
        go.disabled = true;
        const stayIn = $('#g-stay', body)?.checked ?? auth.stayIn;
        const r = view === 'signup' ? await api.auth.signup({ name: v('g-name').trim(), email: v('g-email').trim(), password: pw, stayIn })
          : view === 'signin' ? await api.auth.signin({ email: v('g-email').trim(), password: pw, stayIn })
          : await api.auth.reset({ password: pw });
        go.disabled = false;
        if (!r.ok) return err(r.error);
        if (view === 'signup' && $('#g-hello', body)?.checked && !$('#g-hello-row', body).classList.contains('hidden')) {
          const h = await api.auth.setHello(true);
          if (!h.ok) toast(`Windows Hello lock is off: ${h.error} You can turn it on in Settings → Profile.`, { kind: 'info' });
        }
        gate.classList.add('hidden');
        done(view);
      };
      go.onclick = submit;
      $$('input', body).forEach((i) => i.addEventListener('keydown', (e) => { if (e.key === 'Enter') submit(); }));
      (view === 'signin' && auth.email ? $('#g-pw', body) : $('input', body))?.focus();
      if (view === 'signup') api.auth.helloAvailable().then((ok) => { if (ok) $('#g-hello-row', body)?.classList.remove('hidden'); });
      // ask straight away, but only once the window is in front (it may be reloading in the tray)
      if (view === 'hello') { if (document.hasFocus()) submit(); else window.addEventListener('focus', () => submit(), { once: true }); }
    };
    form(!auth.account ? 'signup' : auth.hello ? 'hello' : 'signin');
  });
}

const workspace = createWorkspace({ $, $$, esc, galaxy, state, tuner, openPart, explore, agents, showDetail, applyKindMask, toggleLinks, toggleWords, doImport });

// ------------------------------------------------------------ boot
async function boot() {
  const auth = await api.auth.state();
  state.auth = auth;
  const how = auth.signedIn ? null : await showGate(auth);
  if (how) state.auth = await api.auth.state();
  state.settings = await api.getSettings();
  state.brain = await api.getBrain();
  const def = state.settings.defaultProvider;
  state.provider = state.settings.providers[def]?.ready ? def : (['claude', 'openai', 'gemini'].find((p) => state.settings.providers[p].ready) || def);
  galaxy.setData(state.brain, { animate: false });
  buildModeChrome();
  renderGreeting();
  renderModelChips();
  updateSendBtn();
  renderLegendCounts();
  toggleLinks(recallPref('nexus.links') !== '0');
  setDotSize(recallPref('nexus.dots') || 's', { save: false });
  syncHole();
  // topic names on the map keep clear of the view's title and switches
  new ResizeObserver(([e]) => {
    const t = e.target, c = galaxy.canvas;
    const r = t.getBoundingClientRect(), k = c.getBoundingClientRect();
    galaxy.keepOut = r.width ? { right: r.right - k.left, bottom: r.bottom - k.top } : null;
  }).observe($('#mode-caption'));
  document.body.dataset.look = galaxy.look;
  document.body.dataset.brain = galaxy.brainLook;
  // in a small window the panels would sit on top of the map, so they start closed there
  const narrowAssist = () => window.innerWidth <= 1240;
  const narrowPages = () => window.innerWidth <= 1000;
  togglePages(recallPref('nexus.side') === '1' && !narrowPages(), { save: false });
  toggleAssist(recallPref('nexus.assist') === '1' && !narrowAssist(), { save: false });
  let wasNarrow = [narrowPages(), narrowAssist()];
  window.addEventListener('resize', () => {
    const now = [narrowPages(), narrowAssist()];
    if (now[0] && !wasNarrow[0]) togglePages(false, { save: false });
    if (now[1] && !wasNarrow[1]) toggleAssist(false, { save: false });
    wasNarrow = now;
    requestAnimationFrame(updateInset);
  });
  if (galaxy.blind) {
    document.body.classList.add('blind');
    $('#stage').insertAdjacentHTML('beforeend', '<p class="no-3d">The map needs 3D graphics, which this PC isn’t offering right now. Updating the graphics driver usually brings it back. Your notes, chats and Explore still work.</p>');
  }
  // Introduce the new map once. Later launches restore the last view.
  const fresh = recallPref('nexus.layout') !== '3';
  if (fresh) {
    remember('nexus.layout', '3');
    toggleAssist(false, { save: false }); togglePages(false, { save: false });
    galaxy.setLookOf('brain', 'neural');
  }
  remember('nexus.brain', galaxy.brainLook);
  remember('nexus.looks', JSON.stringify(galaxy.looks));
  document.body.dataset.brain = galaxy.brainLook;
  const saved = fresh ? null : preferences.mode;
  if (recallPref('nexus.studio') !== '0' && !galaxy.blind) tuner.open();
  setMode(saved && MODES.some((m) => m.id === saved) ? saved : 'brain', { initial: true });
  if (galaxy.blind) { togglePages(true, { save: false }); toggleAssist(true, { save: false }); }
  renderCounts();
  api.syncStatus().then(renderSyncStatus).catch(() => renderSyncStatus(null));
  renderLiveStatus(state.settings.recordLive);
  if (how === 'signup') tour(() => { openSettings('providers'); toast('Next, connect at least one AI: your own subscription or API key.', { kind: 'gold' }); });
  api.startNotice().then((n) => { if (n) toast(n.text, { kind: n.kind, sticky: true, action: { label: 'Backups', run: () => openSettings('backup') } }); });
  setTimeout(() => explore.scan(), 4000); // for "Worth a look"; it takes a moment on a big brain
  window.__nexus = { state, galaxy, openSettings, togglePages, toggleAssist, setLook, setWeb3D, setBrainLook, setFormLook, tuner, openPart, toggleLinks, setDotSize, showDetail, openChat, setMode, toggleReplay, openPalette, selectSeed, reportImport, lightEntries, clearLight, views, agents, explore, tour };
}
boot();
