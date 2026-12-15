// The Agents screen: the tasks you've given your AIs, what each one is doing, and the map of
// everything it touches. The work itself happens in src/agents; this only shows it and answers.
import { createTaskMap } from './agentmap.js';
import { KINDS, kindKey } from './galaxy.js';
import { AI, TONE, ACCESS, NEXUS_DOES, OUTSIDE, accessName, base, lastTwo, clock, plural, spent, busy, entryText, nowLine, askLine, alsoLine, endedLine, readable, grouped, mapData } from './agentwords.js';

const UP = '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 19V5M5 12l7-7 7 7"/></svg>';

export function createAgents(ctx) {
  const { api, $, $$, esc, md, rel, toast, label, entry, clusterName, light, onToggle } = ctx;
  const root = $('#agents');
  const S = { open: false, view: 'new', tab: 'steps', runs: [], outside: [], folders: [], tools: null, run: null, poll: null, tick: null, openOut: new Set() };
  const draft = { task: '', provider: null, where: null, folder: '', access: 'commands', files: [], notes: [] };

  root.innerHTML = `
    <aside class="ag-list"><div class="ag-hd"><span>Agents</span><button class="pill" data-new>New task</button></div><div class="ag-runs"></div></aside>
    <section class="ag-new"></section>
    <section class="ag-mid">
      <header class="ag-top"><div class="ag-name"><h2></h2><div class="ag-sub"></div></div>
        <div class="seg ag-seg"><button data-tab="steps">Steps</button><button data-tab="map">Map</button></div><div class="ag-acts"></div></header>
      <div class="ag-flow" tabindex="-1"><div class="ag-steps"></div><div class="ag-asks"></div></div>
      <div class="ag-map hidden"><canvas></canvas><div class="ag-tip hidden"></div></div>
      <div class="ag-mapask"></div>
      <form class="ag-say"><textarea rows="1" spellcheck="true"></textarea><div class="ag-row"><span class="ag-chip"></span><button class="send" title="Send (Enter)">${UP}</button></div></form>
    </section>
    <aside class="ag-side"></aside>`;
  const el = {
    runs: $('.ag-runs', root), fresh: $('.ag-new', root), mid: $('.ag-mid', root), side: $('.ag-side', root), flow: $('.ag-flow', root),
    steps: $('.ag-steps', root), asks: $('.ag-asks', root), mapAsk: $('.ag-mapask', root), map: $('.ag-map', root), say: $('.ag-say', root),
  };
  const sayBox = $('textarea', el.say);
  const taskMap = createTaskMap($('canvas', el.map), $('.ag-tip', el.map), {
    onPick(n) {
      if (n.entry) showOnBrain([n.entry], n.label);
      else if (n.file && !S.run.outside) api.agents.reveal({ id: S.run.id, file: n.file });
    },
  });

  const dot = (c, live) => `<i class="ag-dot${live ? ' live' : ''}" style="color:${c}"></i>`;
  const ok = (r) => { if (!r?.ok) toast(r?.error || 'That did not work.', { kind: 'error' }); return r?.ok ? r : null; };
  const entryColor = (e) => KINDS.find((k) => k.id === (e.type === 'note' ? 'note' : kindKey(e.type === 'chat' ? 'chat' : 'memory', e)))?.color || TONE.memory;

  // ---------------------------------------------------------------- the steps
  const diffBox = (c) => (c?.lines?.length
    ? `<div class="ag-box">${c.lines.map((l) => `<div class="${l.s === '+' ? 'ad' : l.s === '-' ? 'rm' : ''}">${esc(l.s)} ${esc(l.t) || '&nbsp;'}</div>`).join('')}${c.more ? `<div class="mo">and ${plural(c.more, 'more line')}</div>` : ''}</div>` : '');
  const entryList = (ids, max) => {
    const list = (ids || []).map(entry).filter(Boolean);
    if (!list.length) return '';
    return `<div class="ag-x">${list.slice(0, max).map((e) => `<button class="ag-mem" data-entry="${esc(e.id)}">${dot(entryColor(e))}<span>${esc(entryText(e))}</span></button>`).join('')}${list.length > max ? `<div class="mo">and ${list.length - max} more</div>` : ''}</div>`;
  };

  function stepHTML(s, run, isResult) {
    const on = run.outside ? run.working : busy(run);
    const live = on && (s.status === 'running' || s.group?.some((g) => g.status === 'running'));
    const t = !s.at ? '' : !run.outside && s.at - run.createdAt < 3600e3 ? clock(s.at - run.createdAt) : new Date(s.at).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
    const wrap = (c, head, body = '', cls = '') => `<div class="ag-st ${cls}">${dot(c, live)}<div class="ag-h"><span>${head}</span><em>${t}</em></div>${body}</div>`;
    if (s.refused) return wrap(TONE.bad, s.refused === 'you' ? 'You said no' : 'Not allowed in this task', `<div class="ag-x"><code>${esc(s.command || (s.paths || []).join(', ') || NEXUS_DOES[s.tool]?.[1] || s.tool || '')}</code></div>`);
    switch (s.kind) {
      case 'given': return wrap(TONE.memory, `Remembered ${plural(s.ids.length, 'thing')} that fit this task`, entryList(s.ids, 3));
      case 'you': return wrap('#ffffff', 'You', `<div class="ag-you">${esc(s.text)}</div>`);
      case 'said': return wrap(AI[run.provider], isResult ? 'Result' : esc(label(run.provider)), `<div class="ag-said">${md(s.text)}</div>`, isResult ? 'result' : '');
      case 'plan': return wrap(TONE.command, 'Plan', `<div class="ag-plan">${s.items.map((i) => `<div class="${i.done ? 'ok' : ''}"><i></i><span>${esc(i.text)}</span></div>`).join('')}</div>`);
      case 'reads': {
        const files = [...new Set(s.group.flatMap((g) => g.reads || g.paths || []).filter((p) => p && p !== '.').map(base))];
        const asked = [...new Set(s.group.map((g) => g.query).filter(Boolean))];
        const names = (list, n) => list.slice(0, n).map((f) => `<code>${esc(String(f).slice(0, 60))}</code>`).join(', ') + (list.length > n ? ` and ${list.length - n} more` : '');
        const body = [files.length && `Read ${names(files, 5)}`, asked.length && `Looked for ${names(asked, 3)}`].filter(Boolean).join('<br>');
        return wrap(TONE.read, live ? 'Looking through files' : 'Looked through files', body && `<div class="ag-x">${body}</div>`);
      }
      case 'edit': {
        if (!s.changes?.length) return wrap(TONE.edit, `${live ? 'Editing' : s.status === 'failed' ? 'Could not change' : 'Changed'} ${(s.paths || []).slice(0, 3).map((p) => `<code>${esc(base(p))}</code>`).join(', ') || 'a file'}`);
        return s.changes.map((c) => wrap(c.how === 'deleted' ? TONE.bad : TONE.edit,
          `${{ new: 'Created', edited: 'Edited', deleted: 'Deleted' }[c.how]} <code>${esc(c.path)}</code>${c.lines ? `<small>${c.add ? `<b class="ad">+${c.add}</b>` : ''}${c.del ? `<b class="rm">−${c.del}</b>` : ''}</small>` : ''}`,
          c.how === 'deleted' ? '' : diffBox(c))).join('');
      }
      case 'command': {
        const out = String(s.output || '').trim();
        const open = S.openOut.has(s.id);
        const more = out ? `<button class="ag-more" data-out="${esc(s.id)}">${open ? 'Hide output' : 'Show output'}</button>${open ? `<div class="ag-box out">${esc(out)}</div>` : ''}` : '';
        return wrap(s.status === 'failed' ? TONE.bad : TONE.command, live ? 'Running a command' : s.status === 'failed' ? 'A command failed' : 'Ran a command', `<div class="ag-x"><code class="cmd">${esc(s.command || s.tool || '')}</code></div>${more}`);
      }
      case 'nexus': {
        const w = NEXUS_DOES[s.tool] || [`Used ${s.tool || 'Nexus'}`, `Using ${s.tool || 'Nexus'}`];
        const search = /^search/.test(s.tool || '');
        const head = s.status === 'failed' ? `${w[1]} did not work` : live ? w[1] : w[0];
        return wrap(TONE.memory, `${esc(head)}${s.query && search ? ` for <code>${esc(String(s.query).slice(0, 80))}</code>` : ''}`, s.query && !search ? `<div class="ag-x">${esc(String(s.query).slice(0, 240))}</div>` : entryList(s.ids, 3));
      }
      case 'search-web': case 'fetch-web': return wrap(TONE.web, live ? 'Looking on the web' : 'Looked on the web', s.query ? `<div class="ag-x"><code>${esc(String(s.query).slice(0, 160))}</code></div>` : '');
      default: return wrap(TONE.quiet, `${live ? 'Using' : 'Used'} ${esc(String(s.tool || 'a tool').replace(/_/g, ' '))}`);
    }
  }

  // ---------------------------------------------------------------- drawing only what changed
  function keyed(host, items) { // items: [{ id, sig, html() }]
    const have = host._keyed ||= new Map();
    const keep = new Set(items.map((i) => i.id));
    for (const [id, o] of have) if (!keep.has(id)) { o.el.remove(); have.delete(id); }
    let at = host.firstElementChild;
    for (const it of items) {
      let o = have.get(it.id);
      if (!o) { o = { el: document.createElement('div') }; have.set(it.id, o); }
      if (o.sig !== it.sig) { o.el.innerHTML = it.html(); o.sig = it.sig; }
      if (o.el !== at) host.insertBefore(o.el, at); else at = at.nextElementSibling;
    }
  }
  const wipe = (host) => { host.innerHTML = ''; host._keyed = new Map(); };
  const setHTML = (host, html) => { if (host._html !== html) { host._html = html; host.innerHTML = html; } };

  function drawRuns() {
    const row = (id, color, live, title, sub, time) => `<button class="ag-run ${S.view === id ? 'on' : ''}" data-run="${esc(id)}"><span class="t">${color ? dot(color, live) : '<i class="ag-dot off"></i>'}<span>${esc(title)}</span><em data-clock="${esc(id)}">${time}</em></span><span class="s">${esc(sub)}</span></button>`;
    const asking = S.runs.filter((r) => r.status === 'asking');
    const working = S.runs.filter((r) => r.status === 'working');
    const rest = S.runs.filter((r) => !busy(r));
    const part = (name, list, n = '') => (list.length ? `<div class="ag-k">${name}${n}</div>${list.join('')}` : '');
    setHTML(el.runs, (part('Needs you', asking.map((r) => row(r.id, AI[r.provider], true, r.title, `${label(r.provider)} ${askLine(r.asks[0])}`, clock(spent(r)))), `<b>${asking.length}</b>`)
      + part('Working', working.map((r) => row(r.id, AI[r.provider], true, r.title, nowLine(r.now), clock(spent(r)))))
      + part('Started outside Nexus', S.outside.map((o) => row(o.id, AI[o.provider], o.working, o.title, `${o.tool}, ${o.waiting ? 'waiting for you there' : o.working ? 'working' : 'idle'}`, '')))
      + part('Finished', rest.map((r) => row(r.id, r.status === 'failed' ? TONE.bad : '', false, r.title, endedLine(r), rel(r.endedAt || r.createdAt)))))
      || '<div class="ag-none">Tasks you give an agent show up here, with everything it does.</div>');
    $('#ribbon [data-rib="agents"]').dataset.state = asking.length ? 'ask' : working.length ? 'work' : '';
  }

  const current = () => (S.run && S.run.id === S.view ? S.run : null);

  function drawRun() {
    const run = current();
    if (!run || !S.open) return;
    const on = busy(run);
    $('h2', el.mid).textContent = run.title;
    $('h2', el.mid).title = run.task || run.title;
    drawSub();
    $$('.ag-seg button', el.mid).forEach((b) => b.classList.toggle('on', b.dataset.tab === S.tab));
    setHTML($('.ag-acts', el.mid), run.outside ? '' : on ? '<button class="pill" data-do="stop">Stop</button>'
      : `${run.nexusOnly ? '' : '<button class="pill" data-do="folder">Open folder</button>'}<button class="pill danger" data-do="remove">Remove</button>`);
    el.flow.classList.toggle('hidden', S.tab !== 'steps');
    el.map.classList.toggle('hidden', S.tab !== 'map');
    el.mapAsk.classList.toggle('hidden', S.tab !== 'map');

    const asks = run.asks.map((q) => ({ id: q.id, sig: q.id, html: () => askHTML(q, run) }));
    if (S.tab === 'steps') {
      const atEnd = el.flow.scrollHeight - el.flow.scrollTop - el.flow.clientHeight < 80;
      const waiting = new Set(run.asks.map((q) => q.step)); // the card shows those
      const list = grouped(run.steps.filter((s) => s.status !== 'running' || !waiting.has(s.id)));
      const result = run.status === 'done' ? [...list].reverse().find((s) => s.kind === 'said') : null;
      const items = list.map((s, i) => ({
        id: s.id || `${s.kind}-${s.at}-${i}`,
        sig: JSON.stringify([s, on || run.working, s === result, S.openOut.has(s.id), (s.ids || []).filter(entry).length]),
        html: () => stepHTML(s, run, s === result),
      }));
      const note = (id, c, live, head, body = '') => items.push({ id, sig: head + body, html: () => `<div class="ag-st">${dot(c, live)}<div class="ag-h"><span>${head}</span></div>${body ? `<div class="ag-x">${esc(body)}</div>` : ''}</div>` });
      if (run.error && !on) note('-error', TONE.bad, false, run.status === 'stopped' ? 'Stopped' : 'Could not finish', run.error);
      else if (run.status === 'stopped') note('-stopped', TONE.quiet, false, 'You stopped this task');
      else if (run.status === 'working' && !run.steps.some((s) => s.status === 'running' && s.kind !== 'plan')) note('-think', AI[run.provider], true, 'Thinking');
      if (run.outside && !items.length) note('-none', TONE.quiet, false, 'Nothing to show yet');
      keyed(el.steps, items);
      keyed(el.asks, asks);
      if (atEnd) el.flow.scrollTop = el.flow.scrollHeight;
    } else {
      keyed(el.mapAsk, asks);
      taskMap.show(mapData(run, { entry, entryColor, label }), on || !!run.working);
    }
    el.say.classList.toggle('hidden', !!run.outside);
    sayBox.placeholder = on ? `Tell ${label(run.provider)} something about this task…` : `Ask ${label(run.provider)} to carry on…`;
    $('.ag-chip', el.say).textContent = run.outside ? '' : accessName(run);
    drawSide(run);
  }

  function drawSub() {
    const run = current();
    if (!run) return;
    const place = run.nexusOnly ? 'your notes and memories' : lastTwo(run.folder);
    const how = run.outside ? 'started outside Nexus, so you can watch it here but not steer it'
      : busy(run) ? clock(spent(run)) : `${{ done: 'finished', failed: 'did not finish', stopped: 'stopped' }[run.status]} ${rel(run.endedAt)}, took ${clock(run.spent)}`;
    $('.ag-sub', el.mid).textContent = `${run.outside ? run.tool : label(run.provider)} in ${place}, ${how}`;
  }

  function askHTML(q, run) {
    const paths = `<div class="ag-paths">${q.paths.map((p) => `<code>${esc(p)}</code>`).join('')}</div>`;
    const what = q.kind === 'command' ? `<pre class="ag-cmd">${esc(q.command)}</pre>` : q.kind === 'edit' ? paths + diffBox(q.preview) : q.kind === 'read' ? paths : `<pre class="ag-cmd small">${esc(readable(q.input))}</pre>`;
    return `<div class="ag-ask">${dot('#e9b949', true)}<div><div class="q">${esc(label(run.provider))} ${esc(askLine(q))}${run.nexusOnly ? '' : ` in <code>${esc(base(run.folder))}</code>`}</div>${q.reason ? `<div class="why">${esc(q.reason)}</div>` : ''}${what}
      <div class="b"><button class="pill primary" data-ask="${q.id}" data-a="once">Allow once</button><button class="pill" data-ask="${q.id}" data-a="task">${esc(alsoLine(q))}</button><button class="pill" data-ask="${q.id}" data-a="no">Don’t allow</button></div></div></div>`;
  }

  function drawSide(run) {
    const files = Object.entries(run.files).sort((a, b) => (a[1].how === 'read') - (b[1].how === 'read') || b[1].at - a[1].at);
    const tag = (f) => (f.how === 'read' ? '<em>read</em>' : f.how === 'deleted' ? '<em class="rm">deleted</em>' : `${f.how === 'new' ? '<em class="ad">new</em>' : ''}${f.add ? `<em class="ad">+${f.add}</em>` : ''}${f.del ? `<em class="rm">−${f.del}</em>` : ''}`);
    const mem = (id, sub) => { const e = entry(id); return e ? `<button class="ag-m" data-entry="${esc(id)}">${dot(entryColor(e))}<span>${esc(entryText(e))}<small>${esc([clusterName(e.clusterId), sub].filter(Boolean).join(', '))}</small></span></button>` : ''; };
    const none = (t) => `<div class="ag-none">${t}</div>`;
    const fileRow = ([p, f]) => `<button class="ag-f" data-file="${esc(p)}" title="${esc(p)}">${dot(f.how === 'read' ? TONE.read : f.how === 'deleted' ? TONE.bad : TONE.edit)}<span>${esc(run.outside ? base(p) : p)}</span>${tag(f)}</button>`;
    let html = `<div class="ag-k">Files</div>${files.slice(0, 40).map(fileRow).join('') || none(run.nexusOnly ? 'This task has no files' : 'None yet')}${files.length > 40 ? none(`and ${files.length - 40} more`) : ''}`;
    if (!run.outside) {
      const used = run.used.filter(entry);
      html += `<div class="ag-k">Memories used</div>${used.slice(0, 12).map((id) => mem(id)).join('') || none('None yet')}${used.length > 12 ? none(`and ${used.length - 12} more`) : ''}${used.length ? '<button class="pill ag-show" data-do="brain">Show on my brain</button>' : ''}`;
      html += `<div class="ag-k">Saved to your brain</div>${run.saved.map((s) => mem(s.id, rel(s.at)) || `<div class="ag-m">${dot(TONE.quiet)}<span>${esc(s.text)}</span></div>`).join('') || none('Nothing yet')}`;
    }
    setHTML(el.side, html);
  }

  // ---------------------------------------------------------------- giving a task
  const canStart = () => !!(draft.task.trim() && draft.provider && (draft.where === 'nexus' || draft.folder));
  function drawNew() {
    const t = S.tools;
    if (!draft.provider && t) { const want = ctx.defaultProvider(); draft.provider = t[want]?.ok ? want : Object.keys(t).find((k) => t[k].ok) || null; }
    if (!draft.where) { draft.where = S.folders.length ? 'folder' : 'nexus'; draft.folder = S.folders[0] || ''; }
    const op = (group, val, on, h, s, off) => `<button class="ag-op ${on ? 'on' : ''}" data-set="${group}" data-val="${esc(val)}" ${off ? 'disabled' : ''}><b>${h}</b><small>${esc(s)}</small></button>`;
    const chip = (kind, i, html, title = '') => `<span class="ag-chip" title="${esc(title)}">${html}<button type="button" data-drop="${kind}" data-i="${i}" title="Remove">×</button></span>`;
    const folders = [...new Set([draft.folder, ...S.folders].filter(Boolean))].slice(0, 4);
    const who = (p) => op('provider', p, draft.provider === p, dot(AI[p]) + esc(label(p)), !t ? 'Checking…' : t[p].ok ? ctx.modelText(p) : t[p].why, !!t && !t[p].ok);
    el.fresh.innerHTML = `<div class="ag-card"><h2>What should your agent do?</h2>
      <form class="ag-task"><textarea rows="3" placeholder="Describe the task and what done looks like…" spellcheck="true">${esc(draft.task)}</textarea>
        <div class="ag-picked">${draft.files.map((f, i) => chip('files', i, esc(base(f)), f)).join('')}${draft.notes.map((n, i) => chip('notes', i, dot('#d28e05') + esc(entry(n)?.title || 'Untitled note'))).join('')}</div>
        <div class="ag-row"><button type="button" class="pill" data-add>Add files or notes</button><button class="send" ${canStart() ? '' : 'disabled'} title="Start (Enter)">${UP}</button></div><div class="ag-pop hidden"></div></form>
      <div class="ag-lb">Who does it</div><div class="ag-opt">${['claude', 'openai', 'gemini'].map(who).join('')}</div>
      <div class="ag-lb">Where it works</div><div class="ag-opt">${folders.map((f) => op('folder', f, draft.where === 'folder' && draft.folder === f, esc(base(f)), lastTwo(f.replace(/[\\/][^\\/]+$/, '')) || f)).join('')}${op('where', 'nexus', draft.where === 'nexus', 'Nexus only', 'Your notes and memories, no files')}${op('pick', 'folder', false, folders.length ? 'Another folder' : 'A folder', 'Choose one on this computer')}</div>
      <div class="ag-lb">What it can do by itself</div><div class="ag-opt">${ACCESS[draft.where === 'nexus' ? 'nexus' : 'folder'].map(([v, h, s]) => op('access', v, draft.access === v, h, s)).join('')}</div></div>`;
  }
  function popover(q = '') {
    const pop = $('.ag-pop', el.fresh);
    const notes = ctx.notes().filter((n) => !draft.notes.includes(n.id) && (n.title || 'Untitled note').toLowerCase().includes(q.toLowerCase())).sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 7);
    if (!$('input', pop)) { pop.innerHTML = '<input class="field" placeholder="Find a note…"><div></div>'; $('input', pop).oninput = (e) => popover(e.target.value); }
    $('div', pop).innerHTML = `<button type="button" data-files>Choose files on this computer</button>${notes.map((n) => `<button type="button" data-note="${esc(n.id)}">${dot('#d28e05')}<span>${esc(n.title || 'Untitled note')}</span></button>`).join('')}`;
    pop.classList.remove('hidden');
  }
  const taskBox = () => $('.ag-task textarea', el.fresh);
  const grow = (t, max) => { t.style.height = 'auto'; t.style.height = `${Math.min(t.scrollHeight, max)}px`; };
  function redrawNew() {
    const was = taskBox();
    const pos = document.activeElement === was ? was.selectionStart : null;
    const top = el.fresh.scrollTop;
    drawNew();
    grow(taskBox(), 260);
    if (pos != null) { taskBox().focus(); taskBox().setSelectionRange(pos, pos); }
    el.fresh.scrollTop = top;
  }
  const addFiles = (paths) => { for (const p of paths) if (p && !draft.files.includes(p)) draft.files.push(p); redrawNew(); };
  let starting = false;
  async function start() {
    if (starting || !canStart()) return;
    starting = true;
    const clash = draft.where === 'folder' && S.runs.find((r) => busy(r) && r.folder.toLowerCase() === draft.folder.toLowerCase());
    const r = ok(await api.agents.start({ task: draft.task, provider: draft.provider, folder: draft.folder, nexusOnly: draft.where === 'nexus', access: draft.access, files: draft.files, notes: draft.notes }));
    starting = false;
    if (!r) return;
    if (clash) toast(`“${clash.title}” is working in the same folder, so they may change the same files.`);
    Object.assign(draft, { task: '', files: [], notes: [] });
    await refreshList();
    S.run = r.run;
    go(r.run.id);
  }

  // ---------------------------------------------------------------- moving around
  async function refreshList() {
    const r = await api.agents.list();
    if (r?.ok) { S.runs = r.runs; S.outside = r.outside; S.folders = r.folders; }
    drawRuns();
  }
  async function load(id) {
    const r = await api.agents.get({ id });
    if (S.view !== id || !r?.ok) return false;
    if (OUTSIDE.test(id)) {
      const o = S.outside.find((x) => x.id === id) || (S.run?.id === id ? { ...S.run, working: false } : null);
      if (!o) return false;
      S.run = { ...o, outside: true, status: 'outside', steps: r.steps, files: r.files, used: [], saved: [], asks: [], createdAt: o.since || 0 };
    } else S.run = r.run;
    return !!S.run;
  }
  async function go(view) {
    S.view = view;
    S.openOut.clear();
    for (const h of [el.steps, el.asks, el.mapAsk]) wipe(h);
    root.classList.toggle('fresh', view === 'new');
    drawRuns();
    taskMap.stop();
    if (view === 'new') {
      drawNew();
      taskBox().focus();
      const r = await api.agents.tools();
      if (r?.ok) { S.tools = r.tools; if (S.view === 'new' && $('.ag-pop', el.fresh).classList.contains('hidden')) redrawNew(); }
      return;
    }
    sayBox.value = '';
    if (!(await load(view))) { if (S.view === view) go('new'); return; }
    drawRun();
    el.flow.scrollTop = el.flow.scrollHeight;
  }
  async function open(view) {
    if (!S.open) {
      S.open = true;
      root.classList.remove('hidden');
      document.body.classList.add('agents-open');
      onToggle(true);
      S.poll = setInterval(async () => {
        if (document.hidden) return;
        await refreshList();
        if (OUTSIDE.test(S.view) && await load(S.view)) drawRun();
      }, 3000);
      S.tick = setInterval(() => {
        drawSub();
        for (const r of S.runs) if (busy(r)) { const c = $(`[data-clock="${r.id}"]`, el.runs); if (c) c.textContent = clock(spent(r)); }
      }, 1000);
    }
    await refreshList();
    if (!S.open) return;
    const first = S.runs.find((r) => r.status === 'asking') || S.runs.find((r) => r.status === 'working');
    go(view || first?.id || (S.runs.some((r) => r.id === S.view) ? S.view : 'new'));
  }
  function close() {
    if (!S.open) return;
    S.open = false;
    clearInterval(S.poll);
    clearInterval(S.tick);
    taskMap.stop();
    root.classList.add('hidden');
    document.body.classList.remove('agents-open');
    onToggle(false);
  }
  function showOnBrain(ids, text) { close(); light(ids, text); }

  // ---------------------------------------------------------------- input
  root.addEventListener('click', async (e) => {
    if (!e.target.closest('.ag-pop, [data-add]')) $('.ag-pop', el.fresh)?.classList.add('hidden');
    const b = e.target.closest('button');
    if (!b) return;
    const d = b.dataset;
    const run = current();
    if ('new' in d) go('new');
    else if (d.run) go(d.run);
    else if (d.tab) {
      S.tab = d.tab;
      if (S.tab !== 'map') taskMap.stop();
      drawRun();
      if (S.tab === 'steps') el.flow.scrollTop = el.flow.scrollHeight;
    } else if (d.entry) showOnBrain([d.entry], `From “${run?.title}”`);
    else if (d.file) { if (run && !run.outside) api.agents.reveal({ id: run.id, file: d.file }); }
    else if (d.out) { if (!S.openOut.delete(d.out)) S.openOut.add(d.out); drawRun(); }
    else if (d.ask) {
      $$(`[data-ask="${d.ask}"]`, root).forEach((x) => { x.disabled = true; });
      const r = ok(await api.agents.answer({ id: run.id, ask: d.ask, answer: d.a }));
      if (r?.run && current()?.id === r.run.id) { S.run = r.run; drawRun(); }
    } else if (d.do === 'stop') { b.disabled = true; ok(await api.agents.stop({ id: run.id })); b.disabled = false; }
    else if (d.do === 'folder') api.agents.reveal({ id: run.id });
    else if (d.do === 'brain') showOnBrain(run.used, `Used for “${run.title}”`);
    else if (d.do === 'remove') {
      if (!b.classList.contains('sure')) {
        b.classList.add('sure');
        b.textContent = 'Remove this task?';
        setTimeout(() => { if (b.isConnected) { b.classList.remove('sure'); b.textContent = 'Remove'; } }, 4000);
        return;
      }
      b.parentElement._html = null;
      if (!ok(await api.agents.remove({ id: run.id }))) return;
      S.run = null;
      await refreshList();
      go('new');
    } else if ('add' in d) {
      const p = $('.ag-pop', el.fresh);
      if (p.classList.contains('hidden')) { popover(); $('input', p).focus(); } else p.classList.add('hidden');
    } else if ('files' in d) { const r = ok(await api.agents.pick({ what: 'files' })); if (r) addFiles(r.paths); }
    else if (d.note) { draft.notes.push(d.note); redrawNew(); }
    else if (d.drop) { draft[d.drop].splice(Number(d.i), 1); redrawNew(); }
    else if (d.set === 'pick') {
      const r = ok(await api.agents.pick({ what: 'folder' }));
      if (r?.paths[0]) { draft.where = 'folder'; [draft.folder] = r.paths; redrawNew(); }
    } else if (d.set) {
      draft[d.set] = d.val;
      if (d.set === 'folder') draft.where = 'folder';
      redrawNew();
    }
  });
  root.addEventListener('input', (e) => {
    if (e.target === sayBox) grow(sayBox, 140);
    if (e.target === taskBox()) { draft.task = e.target.value; grow(e.target, 260); $('.ag-task .send', el.fresh).disabled = !canStart(); }
  });
  root.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && e.target.tagName === 'TEXTAREA') { e.preventDefault(); e.target.form.requestSubmit(); }
    if (e.key === 'Enter' && e.target.tagName === 'INPUT') e.preventDefault();
    if (e.key === 'Escape' && $('.ag-pop:not(.hidden)', root)) { e.stopPropagation(); $('.ag-pop', root).classList.add('hidden'); }
  });
  root.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (e.target !== el.say) return start();
    const text = sayBox.value.trim();
    const run = current();
    if (!text || !run || run.outside) return;
    sayBox.value = '';
    grow(sayBox, 140);
    const r = ok(await api.agents.say({ id: run.id, text }));
    if (!r) { sayBox.value = text; return; }
    if (r.run && current()?.id === run.id) { S.run = r.run; drawRun(); el.flow.scrollTop = el.flow.scrollHeight; }
  });
  // files dropped here belong to the task, not to the brain's import
  for (const t of ['dragenter', 'dragover', 'dragleave', 'drop']) {
    root.addEventListener(t, (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (t === 'drop' && S.view === 'new') addFiles([...(e.dataTransfer?.files || [])].map((f) => api.pathForFile(f)));
    });
  }

  api.on('agents:changed', ({ run, runs }) => {
    const before = S.runs.find((r) => r.id === run?.id)?.status;
    S.runs = runs;
    drawRuns();
    if (S.open) { if (run && run.id === S.view) { S.run = run; drawRun(); } return; }
    if (!run || before === run.status) return;
    const action = { label: 'Open', run: () => open(run.id) };
    if (run.status === 'asking' && run.asks[0]) toast(`${label(run.provider)} ${askLine(run.asks[0])}.`, { action });
    if (run.status === 'done') toast(`Task finished: ${run.title}`, { action });
    if (run.status === 'failed') toast(`Task did not finish: ${run.title}`, { kind: 'error', action });
  });
  api.on('agents:open', ({ id }) => open(id));
  api.agents.list().then((r) => { if (r?.ok && !S.open) { S.runs = r.runs; drawRuns(); } });

  return { open, close, toggle: () => (S.open ? close() : open()), isOpen: () => S.open, refresh: () => drawRun(), state: S };
}
