// Agents on the phone: the tasks your AIs are doing on your PC. Watch each step and its map, say
// yes or no when one asks, tell it something, stop it, or give it a new task. The work itself
// always runs on the PC (src/agents there); this only shows it and passes on what you tap.
import { createTaskMap } from '../../renderer/agentmap.js';
import { KINDS, kindKey } from '../../renderer/galaxy.js';
import {
  AI, TONE, ACCESS, NEXUS_DOES, OUTSIDE, accessName, base, lastTwo, clock, plural, spent, busy, entryText,
  nowLine, askLine, alsoLine, endedLine, readable, grouped, mapData,
} from '../../renderer/agentwords.js';
import { replica, OLD_PC } from './replica.js';
import { app } from './ctx.js';
import { $, $$, esc, el, md, rel, trunc, label, ICON, toast, pushPage, openSheet, choose, confirmSheet, collapseOnScroll } from './ui.js';
import { haptic, prefs, setPref, hideKeyboard, notifyNow, onNotificationTap } from './native.js';
import { modelText, openModels } from './models.js';

const S = { runs: [], outside: [], folders: [], got: false, error: '', asked: new Set(), poll: null };
let page = null; // the task that's open: { id, run, tab, draw, load, … }
const draft = { task: '', provider: null, where: null, folder: '', access: 'commands', notes: [] };

const pcName = () => replica.kv.pc?.name || replica.kv.hub?.name || 'your PC';
const entry = (id) => { const v = replica.view; const e = v.memories.get(id) || v.notes.get(id) || v.chats.get(id); return e ? { ...e, type: v.notes.has(id) ? 'note' : v.chats.has(id) ? 'chat' : 'memory' } : null; };
const entryColor = (e) => KINDS.find((k) => k.id === (e.type === 'note' ? 'note' : kindKey(e.type, e)))?.color || TONE.memory;
const openEntry = (id) => { const e = entry(id); if (e) app.openEntry(e.type, id); };
const dot = (c, live) => `<i class="ag-dot${live ? ' live' : ''}" style="color:${c}"></i>`;

/** Ask the PC something about agents; a problem is shown, and null comes back. */
async function call(method, args, opts) {
  try {
    const r = await replica.rpc(`agents:${method}`, args, opts);
    if (r?.ok === false) { toast(r.error || 'That did not work.', { kind: 'error' }); return null; }
    return r;
  } catch (err) {
    toast(trouble(err), { kind: 'error' });
    return null;
  }
}
const trouble = (err) => (OLD_PC.test(err.message) ? 'Restart Nexus on your PC to update it. Then agents work from here.' : err.message === 'offline' ? `${pcName()} isn’t reachable right now.` : err.message);

// ---------------------------------------------------------------- the list
export function initAgents() {
  $('#tab-agents').innerHTML = `
    <div class="scroller" id="agents-scroll">
      <header class="hdr"><h1>Agents</h1><div class="hdr-acts"><button class="icon-btn" id="ag-new" aria-label="New task">${ICON.plus}</button></div></header>
      <div id="ag-list"></div>
    </div>`;
  collapseOnScroll($('#agents-scroll'), $('#tab-agents .hdr'));
  $('#ag-new').onclick = () => { haptic.tap(); newTask(); };
  $('#ag-list').addEventListener('click', (e) => {
    const b = e.target.closest('[data-run], [data-new]');
    if (!b) return;
    haptic.tap();
    if (b.dataset.run) openRun(b.dataset.run); else newTask();
  });
  const prev = app.emitTab;
  app.emitTab = (name) => { prev?.(name); watch(); };
  replica.on('state', () => { if (replica.online) refresh(); else draw(); page?.draw(); });
  replica.on('ev', ({ ch, d }) => { if (ch === 'agents:changed' && d) moved(d); });
  onNotificationTap((extra) => { if (extra?.runId) { app.switchTab('agents'); openRun(extra.runId); } });
  // the clocks on the cards
  setInterval(() => {
    if (document.hidden) return;
    page?.tick();
    if (document.body.dataset.tab !== 'agents') return;
    for (const r of S.runs) if (busy(r)) { const t = $(`[data-clock="${r.id}"]`); if (t) t.textContent = clock(spent(r)); }
  }, 1000);
  app.openRun = openRun;
  draw();
  if (replica.online) refresh();
}

/** Tasks started outside Nexus don't announce themselves, so the list is asked for while you look. */
function watch() {
  const look = document.body.dataset.tab === 'agents';
  if (look && replica.online) refresh();
  clearInterval(S.poll);
  S.poll = look ? setInterval(() => { if (!document.hidden && replica.online) refresh(); }, 5000) : null;
}

async function refresh() {
  if (refresh.busy) return;
  refresh.busy = true;
  try {
    const r = await replica.rpc('agents:list');
    if (r?.ok) { S.runs = r.runs; S.outside = r.outside; S.folders = r.folders; S.got = true; S.error = ''; noticeAsks(); } else S.error = r?.error || 'Your PC couldn’t list the agents.';
  } catch (err) { if (replica.online) S.error = trouble(err); }
  refresh.busy = false;
  draw();
}

function moved({ runs = [], order = [] }) {
  const by = new Map(S.runs.map((r) => [r.id, r]));
  for (const r of runs) by.set(r.id, r);
  S.runs = order.map((id) => by.get(id)).filter(Boolean);
  noticeAsks();
  draw();
  if (page && runs.some((r) => r.id === page.id)) page.load();
  else if (page && !OUTSIDE.test(page.id) && order.length && !order.includes(page.id)) page.close();
}

/** An agent that needs an answer says so once, wherever you are. */
function noticeAsks() {
  for (const r of S.runs) {
    for (const q of r.asks || []) {
      if (S.asked.has(q.id)) continue;
      S.asked.add(q.id);
      if (page?.id === r.id && !document.hidden) { haptic.warn(); continue; }
      const text = `${label(r.provider)} ${askLine(q)}`;
      if (document.hidden) notifyNow({ id: q.id, title: r.title, body: text, extra: { runId: r.id } });
      else { haptic.warn(); toast(text, { ms: 7000, action: { label: 'See', run: () => openRun(r.id) } }); }
    }
  }
}

function draw() {
  const asking = S.runs.filter((r) => r.status === 'asking');
  const badge = $('#ag-badge');
  if (badge) { badge.hidden = !asking.length; badge.textContent = asking.length || ''; badge.classList.toggle('n', !!asking.length); }
  const box = $('#ag-list');
  if (!box) return;
  const on = replica.online;
  const note = !on ? `<div class="ag-note">${ICON.offline}<span>Agents work on your PC. ${esc(pcName())} isn’t reachable right now, so this is how things stood when it last was.</span></div>` : S.error ? `<div class="ag-note">${ICON.info}<span>${esc(S.error)}</span></div>` : '';
  const working = S.runs.filter((r) => r.status === 'working');
  const rest = S.runs.filter((r) => !busy(r));
  const card = (r, st, words, time, cls = '') => `<button class="ag-card ${cls}" data-run="${esc(r.id)}"><span class="ag-k">${dot(AI[r.provider], st === 'working')}<span>${esc(label(r.provider))} in ${esc(r.nexusOnly ? 'your notes' : base(r.folder) || 'a folder')}</span><time data-clock="${esc(r.id)}">${time}</time></span><span class="ag-t">${esc(r.title)}</span><span class="ag-n">${esc(words)}</span></button>`;
  const part = (name, list) => (list.length ? `<h3 class="sec">${name}</h3>${list.join('')}` : '');
  const html = note
    + part('Needs you', asking.map((r) => card(r, 'asking', `${label(r.provider)} ${askLine(r.asks[0])}`, clock(spent(r)), 'ask')))
    + part('Working', working.map((r) => card(r, 'working', nowLine(r.now), clock(spent(r)))))
    + part('Started outside Nexus', S.outside.length ? [`<div class="det ag-out">${S.outside.map((o) => `<button data-run="${esc(o.id)}">${dot(o.working || o.waiting ? AI[o.provider] : TONE.quiet, o.working)}<span>${esc(o.title)}<small>${esc(o.tool)} in ${esc(base(o.folder) || 'a folder')}</small></span><em>${o.waiting ? 'Waiting for you' : o.working ? 'Working' : 'Idle'}</em></button>`).join('')}</div>`] : [])
    + part('Finished', rest.map((r) => card(r, '', endedLine(r), rel(r.endedAt || r.createdAt), 'done')));
  const none = `<div class="empty-hint">${ICON.agents}<p>${on && !S.got && !S.error ? 'Looking at what’s running on your PC…' : 'Give an AI a task and it works on your PC while you follow along here.'}</p>${on && (S.got || S.error) ? '<button class="btn primary" data-new>New task</button>' : ''}</div>`;
  const full = S.runs.length || S.outside.length ? html : (on && !S.error ? '' : note) + none;
  if (box._html !== full) { box._html = full; box.innerHTML = full; }
}

// ---------------------------------------------------------------- one task
function openRun(id) {
  if (page?.id === id) return;
  page?.close();
  const root = el(`<div class="chat-page run-page">
      <header class="page-hdr"><button class="icon-btn" data-back aria-label="Back">${ICON.back}</button>
        <div class="ph-title"><b></b><small></small></div><button class="icon-btn" data-more aria-label="More">${ICON.more}</button></header>
      <div class="run-bar"><span class="ag-st"></span><div class="seg mini"><button data-tab="steps">Steps</button><button data-tab="map">Map</button><button data-tab="files">Details</button></div></div>
      <div class="scroller run-scroll" data-pane="steps"><div class="steps"></div></div>
      <div class="run-map" data-pane="map" hidden><canvas></canvas><div class="run-tip"></div></div>
      <div class="scroller run-scroll" data-pane="files" hidden></div>
      <div class="run-asks"></div>
      <footer class="run-say"><div class="comp"><textarea rows="1" enterkeyhint="send"></textarea><button class="send" aria-label="Send">${ICON.send}</button></div></footer>
      <p class="run-watch" hidden></p>
    </div>`);
  const me = { id, run: null, tab: 'steps', steps: new Map(), draw: drawRun, load, tick, close: null, openOut: new Set() };
  page = me;
  const scroll = $('[data-pane="steps"]', root);
  const tip = $('.run-tip', root);
  const ta = $('textarea', root);
  const map = createTaskMap($('canvas', root), el('<i></i>'), {
    tall: true,
    onPick(n) {
      haptic.tap();
      tip.textContent = n ? n.file || n.label : '';
      if (n?.entry) openEntry(n.entry);
    },
  });
  let timer = null;
  let again = false;
  let loading = false;
  let outsidePoll = null;
  me.close = pushPage(root, {
    onClose() {
      clearTimeout(timer);
      clearInterval(outsidePoll);
      map.stop();
      if (page === me) page = null;
    },
  });

  const known = () => S.runs.find((r) => r.id === id) || S.outside.find((o) => o.id === id);
  /** Only what changed since last time comes over; `order` puts the steps in place. */
  async function load() {
    if (loading) { again = true; return; }
    if (!replica.online) return;
    loading = true;
    try {
      const have = Object.fromEntries([...me.steps].map(([k, s]) => [k, s.h]));
      const r = await replica.rpc('agents:get', { id, have });
      if (page !== me) return;
      if (r?.ok === false) throw new Error(r.error || 'That task isn’t there any more.');
      const src = r.run || r;
      for (const s of src.steps) me.steps.set(s.key, s);
      const steps = src.order.map((k) => me.steps.get(k)).filter(Boolean);
      me.steps = new Map(steps.map((s) => [s.key, s]));
      const o = known() || me.run || {};
      me.run = r.run ? { ...r.run, steps } : { used: [], saved: [], asks: [], spent: 0, ...o, outside: true, status: 'outside', steps, files: r.files, createdAt: o.since || 0, earlier: r.earlier };
      me.error = '';
    } catch (err) { if (page === me) me.error = trouble(err); }
    loading = false;
    if (page !== me) return;
    drawRun();
    if (again) { again = false; clearTimeout(timer); timer = setTimeout(load, 500); }
  }

  function drawRun() {
    const run = me.run;
    const shown = run || known();
    $('.ph-title b', root).textContent = shown?.title || 'Task';
    $('.ph-title small', root).textContent = shown ? `${shown.tool || label(shown.provider)} in ${shown.nexusOnly ? 'your notes and memories' : lastTwo(shown.folder)}` : '';
    for (const b of $$('[data-tab]', root)) b.classList.toggle('on', b.dataset.tab === me.tab);
    for (const p of $$('[data-pane]', root)) p.hidden = p.dataset.pane !== me.tab;
    tick();
    if (!run) {
      $('.steps', root).innerHTML = `<div class="empty-hint"><p>${esc(me.error || (replica.online ? 'Opening the task…' : `${pcName()} isn’t reachable right now.`))}</p></div>`;
      return;
    }
    const on = busy(run);
    if (me.tab === 'steps') {
      const end = scroll.scrollHeight - scroll.scrollTop - scroll.clientHeight < 90;
      const html = stepsHTML(run);
      const box = $('.steps', root);
      if (box._html !== html) { box._html = html; box.innerHTML = html; if (end || !me.seen) scroll.scrollTop = scroll.scrollHeight; me.seen = true; }
      map.stop();
    } else if (me.tab === 'map') map.show(mapData(run, { entry: (x) => entry(x), entryColor, label }), replica.online && (on || !!run.working));
    else { map.stop(); $('[data-pane="files"]', root).innerHTML = detailsHTML(run); }
    const asks = run.asks.map((q) => askHTML(q, run)).join('');
    const ab = $('.run-asks', root);
    if (ab._html !== asks) { ab._html = asks; ab.innerHTML = asks; }
    $('.run-say', root).hidden = !!run.outside || !replica.online;
    const w = $('.run-watch', root);
    w.hidden = !run.outside && replica.online;
    w.textContent = !replica.online ? `${pcName()} isn’t reachable right now. You can answer and steer this task when it is.` : `Started in ${run.tool} on your PC, so you can watch it here but not steer it.`;
    ta.placeholder = on ? `Tell ${label(run.provider)} something…` : `Ask ${label(run.provider)} to carry on…`;
  }

  function tick() {
    const run = me.run || known();
    if (!run) return;
    const st = $('.run-bar .ag-st', root);
    const on = busy(run);
    const words = me.run?.outside || run.tool ? (run.waiting ? 'Waiting for you there' : run.working ? 'Working' : 'Idle')
      : run.status === 'asking' ? `Needs you, ${clock(spent(run))}` : on ? `Working ${clock(spent(run))}` : `${{ done: 'Finished', failed: 'Did not finish', stopped: 'Stopped' }[run.status]}, took ${clock(run.spent)}`;
    st.className = `ag-st ${run.tool ? (run.working ? 'working' : '') : run.status}`;
    if (st.textContent !== words) st.textContent = words;
  }

  $('[data-back]', root).onclick = () => { hideKeyboard(); me.close(); };
  $('[data-more]', root).onclick = menu;
  $$('[data-tab]', root).forEach((b) => b.addEventListener('click', () => { haptic.select(); hideKeyboard(); me.tab = b.dataset.tab; tip.textContent = ''; drawRun(); }));
  root.addEventListener('click', (e) => {
    const b = e.target.closest('[data-ask], [data-entry], [data-out], [data-brain]');
    if (!b) return;
    haptic.tap();
    if (b.dataset.entry) openEntry(b.dataset.entry);
    else if (b.dataset.out) { const k = b.dataset.out; if (me.openOut.has(k)) me.openOut.delete(k); else me.openOut.add(k); drawRun(); } else if ('brain' in b.dataset) { me.close(); app.showOnMap(me.run.used.filter((x) => entry(x)), 'this task'); } else answer(b);
  });
  async function answer(b) {
    const card = b.closest('.ask-card');
    $$('button', card).forEach((x) => { x.disabled = true; });
    const r = await call('answer', { id, ask: b.dataset.ask, answer: b.dataset.a });
    if (r) { haptic.success(); load(); } else $$('button', card).forEach((x) => { x.disabled = false; });
  }
  const grow = () => { ta.style.height = 'auto'; ta.style.height = `${Math.min(ta.scrollHeight, 140)}px`; };
  ta.addEventListener('input', grow);
  async function say() {
    const text = ta.value.trim();
    if (!text) return;
    haptic.press();
    ta.value = '';
    grow();
    hideKeyboard();
    me.tab = 'steps';
    if (await call('say', { id, text })) { me.seen = false; load(); } else if (!ta.value) { ta.value = text; grow(); }
  }
  $('.send', root).onclick = say;
  ta.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && matchMedia('(pointer: fine)').matches) { e.preventDefault(); say(); } });

  async function menu() {
    const run = me.run;
    if (!run) return;
    haptic.tap();
    const pick = await choose(null, [
      { label: 'See what you asked for', value: 'task', icon: ICON.info },
      ...(run.outside ? [] : busy(run) ? [{ label: 'Stop this task', value: 'stop', icon: ICON.stop, danger: true }]
        : [{ label: 'Do it again', hint: 'Starts a new task with the same words', value: 'again', icon: ICON.sync }, { label: 'Remove from the list', value: 'remove', icon: ICON.trash, danger: true }]),
    ]);
    if (pick === 'task') openSheet(`<div class="sheet-head"><b>${esc(run.title)}</b><span>${esc([run.outside ? run.tool : label(run.provider), run.modelName || run.model, !run.outside && accessName(run), run.effort && `${run.effort} effort`].filter(Boolean).join(' · '))}</span></div><div class="run-task">${esc(run.task || run.title)}</div>`);
    if (pick === 'stop' && await call('stop', { id })) { haptic.success(); load(); }
    if (pick === 'again') { Object.assign(draft, { task: run.task, provider: run.provider, where: run.nexusOnly ? 'nexus' : 'folder', folder: run.folder, access: run.access }); me.close(); newTask(); }
    if (pick === 'remove' && await confirmSheet('Remove this task?', 'Its steps are cleared from the list here and on your PC. Files it changed and notes it saved stay.', { ok: 'Remove', danger: true }) && await call('remove', { id })) { me.close(); refresh(); }
  }

  if (OUTSIDE.test(id)) outsidePoll = setInterval(() => { if (!document.hidden) load(); }, 4000);
  drawRun();
  load();
}

// ---------------------------------------------------------------- words for the steps
const diffBox = (c) => (c?.lines?.length
  ? `<div class="step-out">${c.lines.map((l) => `<div class="${l.s === '+' ? 'add' : l.s === '-' ? 'del' : ''}">${esc(l.s)} ${esc(l.t) || '&nbsp;'}</div>`).join('')}${c.more ? `<div>and ${plural(c.more, 'more line')}</div>` : ''}</div>` : '');
const entryRows = (ids, max = 3) => {
  const list = (ids || []).map(entry).filter(Boolean);
  return `${list.slice(0, max).map((e) => `<button class="step-mem" data-entry="${esc(e.id)}">${dot(entryColor(e))}<span>${esc(entryText(e))}</span></button>`).join('')}${list.length > max ? `<div class="step-x">and ${list.length - max} more</div>` : ''}`;
};

function stepsHTML(run) {
  const waiting = new Set(run.asks.map((q) => q.step)); // their cards show those
  const list = grouped(run.steps.filter((s) => s.status !== 'running' || !waiting.has(s.id)));
  const result = run.status === 'done' ? [...list].reverse().find((s) => s.kind === 'said') : null;
  const on = busy(run);
  const note = (c, live, head, body = '') => `<div class="step"><i class="step-d ${live ? 'live' : ''}" style="--tone:${c}"></i><div class="step-b"><div class="step-h wrap"><b>${esc(head)}</b></div>${body ? `<div class="step-x">${esc(body)}</div>` : ''}</div></div>`;
  let html = run.earlier ? `<p class="run-given">${plural(run.earlier, 'earlier step')} on your PC</p>` : '';
  html += list.map((s) => stepHTML(s, run, s === result)).join('');
  if (run.error && !on) html += note(TONE.bad, false, run.status === 'stopped' ? 'Stopped' : 'Could not finish', run.error);
  else if (run.status === 'stopped') html += note(TONE.quiet, false, 'You stopped this task');
  else if (run.status === 'working' && !run.steps.some((s) => s.status === 'running' && s.kind !== 'plan')) html += note(AI[run.provider], replica.online, 'Thinking');
  if (run.outside && !list.length) html += note(TONE.quiet, false, 'Nothing to show yet');
  return html;
}

function stepHTML(s, run, isResult) {
  const on = run.outside ? run.working : busy(run);
  const live = on && (s.status === 'running' || s.group?.some((g) => g.status === 'running'));
  const t = !s.at ? '' : !run.outside && s.at - run.createdAt < 3600e3 ? clock(s.at - run.createdAt) : new Date(s.at).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  const wrap = (c, head, extra = '', body = '', cls = '') => `<div class="step ${cls}"><i class="step-d ${live ? 'live' : ''}" style="--tone:${c}"></i><div class="step-b"><div class="step-h"><b>${head}</b><span>${extra}</span><small>${t}</small></div>${body}</div></div>`;
  const x = (html) => `<div class="step-x">${html}</div>`;
  const code = (v, n = 90) => `<code>${esc(trunc(String(v), n))}</code>`;
  if (s.refused) return wrap(TONE.bad, s.refused === 'you' ? 'You said no' : 'Not allowed in this task', '', x(code(s.command || (s.paths || []).join(', ') || NEXUS_DOES[s.tool]?.[1] || s.tool || '', 300)));
  switch (s.kind) {
    case 'given': return wrap(TONE.memory, 'Remembered', `${plural(s.ids.length, 'thing')} that fit this task`, entryRows(s.ids));
    case 'you': return wrap('#ffffff', 'You', '', x(esc(trunc(s.text, 1200))), 'you');
    case 'said': return wrap(AI[run.provider], isResult ? 'Result' : esc(label(run.provider)), '', `<div class="md">${md(s.text)}</div>`, isResult ? 'result' : '');
    case 'plan': {
      const now = on ? s.items.findIndex((i) => !i.done) : -1;
      return wrap(TONE.command, 'Plan', `${s.items.filter((i) => i.done).length} of ${s.items.length} done`, `<ul class="plan">${s.items.map((i, n) => `<li class="${i.done ? 'done' : n === now ? 'now' : ''}"><span>${esc(i.text)}</span></li>`).join('')}</ul>`);
    }
    case 'reads': {
      const files = [...new Set(s.group.flatMap((g) => g.reads || g.paths || []).filter((p) => p && p !== '.').map(base))];
      const asked = [...new Set(s.group.map((g) => g.query).filter(Boolean))];
      const names = (list, n) => list.slice(0, n).map((f) => code(f, 48)).join(', ') + (list.length > n ? ` and ${list.length - n} more` : '');
      const body = [files.length && names(files, 4), asked.length && `Looked for ${names(asked, 3)}`].filter(Boolean).join('<br>');
      return wrap(TONE.read, live ? 'Reading' : 'Read', files.length ? plural(files.length, 'file') : 'through the project', body && x(body));
    }
    case 'edit': {
      if (!s.changes?.length) return wrap(TONE.edit, live ? 'Editing' : s.status === 'failed' ? 'Could not change' : 'Changed', (s.paths || []).slice(0, 2).map((p) => code(base(p), 40)).join(', ') || 'a file');
      return s.changes.map((c, i) => {
        const k = `${s.key}-${i}`;
        const open = run.steps.length < 4 || me().openOut.has(k);
        return wrap(c.how === 'deleted' ? TONE.bad : TONE.edit, { new: 'Created', edited: 'Edited', deleted: 'Deleted' }[c.how],
          `${code(base(c.path), 40)} ${c.add ? `<b class="add">+${c.add}</b>` : ''} ${c.del ? `<b class="del">−${c.del}</b>` : ''}`,
          c.how === 'deleted' || !c.lines?.length ? '' : `${open ? diffBox(c) : ''}<button class="step-more" data-out="${esc(k)}">${open ? 'Hide changes' : 'Show changes'}</button>`);
      }).join('');
    }
    case 'command': {
      const out = String(s.output || '').trim();
      const open = me().openOut.has(s.key);
      return wrap(s.status === 'failed' ? TONE.bad : TONE.command, live ? 'Running' : s.status === 'failed' ? 'Failed' : 'Ran', '', x(code(s.command || s.tool || '', 240))
        + (out ? `${open ? `<div class="step-out">${esc(out)}</div>` : ''}<button class="step-more" data-out="${esc(s.key)}">${open ? 'Hide output' : 'Show output'}</button>` : ''));
    }
    case 'nexus': {
      const w = NEXUS_DOES[s.tool] || [`Used ${s.tool || 'Nexus'}`, `Using ${s.tool || 'Nexus'}`];
      const search = /^search/.test(s.tool || '');
      return wrap(TONE.memory, esc(s.status === 'failed' ? `${w[1]} did not work` : live ? w[1] : w[0]), '', s.query ? x((search ? 'For ' : '') + (search ? code(s.query, 90) : esc(trunc(s.query, 240)))) + (search ? entryRows(s.ids) : '') : entryRows(s.ids));
    }
    case 'search-web': case 'fetch-web': return wrap(TONE.web, live ? 'Looking on the web' : 'Looked on the web', '', s.query ? x(code(s.query, 160)) : '');
    default: return wrap(TONE.quiet, `${live ? 'Using' : 'Used'} ${esc(String(s.tool || 'a tool').replace(/_/g, ' '))}`);
  }
}
const me = () => page || { openOut: new Set() };

function askHTML(q, run) {
  const what = q.kind === 'command' ? q.command : q.kind === 'edit' || q.kind === 'read' ? q.paths.join('\n') : readable(q.input);
  return `<div class="ask-card"><h4>${esc(label(run.provider))} ${esc(askLine(q))}</h4>${q.reason ? `<p>${esc(q.reason)}</p>` : ''}${what ? `<div class="step-out">${esc(what)}</div>` : ''}${q.kind === 'edit' ? diffBox(q.preview) : ''}
    <div class="ask-acts"><button class="btn primary" data-ask="${esc(q.id)}" data-a="once">Allow once</button><button class="btn glass" data-ask="${esc(q.id)}" data-a="task">${esc(alsoLine(q))}</button><button class="btn glass" data-ask="${esc(q.id)}" data-a="no">Don’t allow</button></div></div>`;
}

function detailsHTML(run) {
  const files = Object.entries(run.files || {}).sort((a, b) => (a[1].how === 'read') - (b[1].how === 'read') || b[1].at - a[1].at);
  const tag = (f) => (f.how === 'read' ? '<em>read</em>' : f.how === 'deleted' ? '<em class="del">deleted</em>' : `${f.how === 'new' ? '<em class="add">new</em>' : ''}${f.add ? `<em class="add">+${f.add}</em>` : ''}${f.del ? `<em class="del">−${f.del}</em>` : ''}`);
  const mem = (id, sub) => { const e = entry(id); return e ? `<button data-entry="${esc(id)}">${dot(entryColor(e))}<span>${esc(entryText(e))}</span>${sub ? `<em>${esc(sub)}</em>` : ''}</button>` : ''; };
  const block = (name, rows, none) => `<h3 class="det-h">${name}</h3>${rows.length ? `<div class="det">${rows.join('')}</div>` : `<p class="det-none">${none}</p>`}`;
  let html = block('Files', files.slice(0, 60).map(([p, f]) => `<div>${dot(f.how === 'read' ? TONE.read : f.how === 'deleted' ? TONE.bad : TONE.edit)}<span>${esc(run.outside ? base(p) : p)}</span>${tag(f)}</div>`), run.nexusOnly ? 'This task has no files.' : 'None yet.');
  if (run.outside) return html;
  const used = run.used.filter((id) => entry(id));
  html += block('Saved to your brain', run.saved.map((s) => mem(s.id, rel(s.at)) || `<div>${dot(TONE.quiet)}<span>${esc(s.text)}</span></div>`), 'Nothing yet.');
  html += block('Memories used', used.slice(0, 30).map((id) => mem(id)), 'None yet.');
  return html + (used.length ? `<button class="btn glass" style="width:100%;margin-top:10px" data-brain>${ICON.web}<span>Show on the map</span></button>` : '');
}

// ---------------------------------------------------------------- giving a task
function newTask() {
  if (!replica.online) { toast(`Agents work on your PC, and ${pcName()} isn’t reachable right now.`); return; }
  let tools = null;
  const root = el(`<div class="chat-page task-page">
      <header class="page-hdr"><button class="icon-btn" data-back aria-label="Back">${ICON.back}</button><div class="ph-title"><b>New task</b><small>Runs on ${esc(pcName())}</small></div></header>
      <div class="scroller run-scroll"><textarea class="task-box" placeholder="Describe the task and what done looks like…"></textarea><div class="task-notes"></div><div class="task-opts"></div></div>
      <div class="task-go"><button class="btn primary" data-go>Start</button></div>
    </div>`);
  const close = pushPage(root, { onClose: () => { off(); draft.task = ta.value; } });
  const ta = $('.task-box', root);
  const go = $('[data-go]', root);
  ta.value = draft.task;
  const grow = () => { ta.style.height = 'auto'; ta.style.height = `${Math.min(ta.scrollHeight + 2, 300)}px`; };
  const ready = () => !!(ta.value.trim() && draft.provider && tools?.[draft.provider]?.ok && (draft.where === 'nexus' || draft.folder));
  const check = () => { go.disabled = !ready(); };
  const off = replica.on('change', () => drawOpts());
  ta.addEventListener('input', () => { draft.task = ta.value; grow(); check(); });
  $('[data-back]', root).onclick = () => { hideKeyboard(); close(); };

  function drawOpts() {
    if (tools && !tools[draft.provider]?.ok) { const want = prefs.agentAI || replica.view.meta.ai?.defaultProvider; draft.provider = tools[want]?.ok ? want : Object.keys(tools).find((k) => tools[k].ok) || null; }
    if (!draft.where || (draft.where === 'folder' && !S.folders.includes(draft.folder))) { draft.where = S.folders.length ? 'folder' : 'nexus'; draft.folder = S.folders[0] || ''; }
    const opt = (set, val, on, h, s, lead = '', dis = false) => `<button class="opt ${on ? 'on' : ''}" data-set="${set}" data-val="${esc(val)}" ${dis ? 'disabled' : ''}>${lead}<span><b>${esc(h)}</b><small>${esc(s)}</small></span>${ICON.check}</button>`;
    const who = ['claude', 'openai', 'gemini'].map((p) => opt('provider', p, draft.provider === p, label(p), !tools ? 'Checking…' : tools[p].ok ? modelText(p) || tools[p].plan || '' : tools[p].why, `<i class="dot ${p}"></i>`, !!tools && !tools[p].ok)).join('');
    const where = S.folders.slice(0, 6).map((f) => opt('folder', f, draft.where === 'folder' && draft.folder === f, base(f), lastTwo(f.replace(/[\\/][^\\/]+$/, '')) || f)).join('') + opt('where', 'nexus', draft.where === 'nexus', 'Nexus only', 'Your notes and memories, no files');
    $('.task-opts', root).innerHTML = `<h3 class="det-h">Who does it</h3><div class="opts">${who}</div>${tools?.[draft.provider]?.ok ? `<button class="step-more" data-model>Change ${esc(label(draft.provider))}’s model or effort</button>` : ''}
      <h3 class="det-h">Where it works</h3><div class="opts">${where}</div><p class="det-none" style="margin-top:8px">To use another folder, start a task in it once on your PC.</p>
      <h3 class="det-h">What it can do by itself</h3><div class="opts">${ACCESS[draft.where === 'nexus' ? 'nexus' : 'folder'].map(([v, h, s]) => opt('access', v, draft.access === v, h, s)).join('')}</div>`;
    $('.task-notes', root).innerHTML = `${draft.notes.map((id) => `<button data-drop="${esc(id)}">${ICON.note}<span>${esc(replica.view.notes.get(id)?.title || 'Untitled note')}</span>${ICON.close}</button>`).join('')}<button data-add>${ICON.plus}<span>Add a note</span></button>`;
    check();
  }
  root.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-set], [data-model], [data-add], [data-drop]');
    if (!b) return;
    haptic.select();
    const { set, val } = b.dataset;
    if (set === 'provider') { draft.provider = val; setPref('agentAI', val); }
    if (set === 'folder') { draft.where = 'folder'; draft.folder = val; }
    if (set === 'where') draft.where = 'nexus';
    if (set === 'access') draft.access = val;
    if ('model' in b.dataset) { hideKeyboard(); openModels(draft.provider, drawOpts); }
    if (b.dataset.drop) draft.notes = draft.notes.filter((x) => x !== b.dataset.drop);
    if ('add' in b.dataset) {
      hideKeyboard();
      const notes = [...replica.view.notes.values()].filter((n) => !draft.notes.includes(n.id)).sort((x, y) => y.updatedAt - x.updatedAt).slice(0, 30);
      if (!notes.length) { toast('You have no notes to add yet.'); return; }
      const id = await choose('Add a note', notes.map((n) => ({ label: n.title || 'Untitled note', hint: rel(n.updatedAt), value: n.id, icon: ICON.note })), { subtitle: 'The agent reads it before it starts' });
      if (id) draft.notes.push(id);
    }
    drawOpts();
  });
  go.onclick = async () => {
    if (!ready() || go.dataset.busy) return;
    haptic.press();
    hideKeyboard();
    go.dataset.busy = '1';
    go.textContent = 'Starting…';
    const clash = draft.where === 'folder' && S.runs.find((r) => busy(r) && r.folder?.toLowerCase() === draft.folder.toLowerCase());
    const r = await call('start', { task: ta.value.trim(), provider: draft.provider, folder: draft.where === 'folder' ? draft.folder : '', nexusOnly: draft.where === 'nexus', access: draft.access, notes: draft.notes });
    delete go.dataset.busy;
    go.textContent = 'Start';
    if (!r) return;
    haptic.success();
    ta.value = '';
    Object.assign(draft, { task: '', notes: [] });
    if (clash) toast(`“${trunc(clash.title, 40)}” works in the same folder, so they may change the same files.`, { ms: 6000 });
    await refresh();
    close();
    openRun(r.id);
  };
  drawOpts();
  requestAnimationFrame(grow);
  call('tools').then((r) => { tools = r?.tools || {}; if (root.isConnected) drawOpts(); });
}
