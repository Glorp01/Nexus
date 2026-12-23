// "Talk to it": your AI can act on Nexus itself. A reply may end with
//   <nexus-action>{"do": "show", "query": "rover", "from": "2026-09-01"}</nexus-action>
// blocks. Nexus carries them out, says what it did beside the reply, and keeps an undo for
// every change to your record (undo lasts until Nexus restarts).
'use strict';

const { BM25, jaccard } = require('./search');

const VIEWS = ['web', 'galaxy', 'brain', 'threads', 'strata', 'loop', 'rings', 'body', 'shapes', 'data', 'when', 'table', 'overview', 'charts', 'landscape', 'connections', 'calculate', 'board', 'review', 'cards', 'journal', 'flow', 'tidy'];
const ROWS = ['topic', 'kind', 'ai'];
const COLS = ['month', 'week', 'weekday', 'hour', 'kind', 'ai', 'topic'];
const FORMS = ['dots', 'heat', 'waves'];
const KIND_WORDS = {
  fact: 'facts', idea: 'ideas', question: 'questions', decision: 'decisions', plan: 'plans & results',
  dead_end: 'dead ends', conversation: 'conversations', note: 'notes',
};

function actionPrompt(store, userName) {
  const topics = store.clusters
    .map((c) => ({ name: c.name, n: store.memories.filter((m) => m.clusterId === c.id).length + store.chats.filter((x) => x.clusterId === c.id).length }))
    .filter((c) => c.n)
    .slice(0, 30)
    .map((c) => `${c.name} (${c.n})`)
    .join(', ') || 'none yet';
  return `Nexus can also act on its own window for ${userName}. Only when they ask you to show, open, fix or tidy something in Nexus itself, end your reply with one block per action, like:
<nexus-action>{"do": "show", "query": "rover wiring", "from": "2026-09-01", "to": "2026-10-31"}</nexus-action>
Actions:
- show: light matching entries on the map. Any of: "query" (words to match), "topic" (a topic name), "kind" (fact, idea, question, decision, plan, dead_end, conversation or note), "from"/"to" (YYYY-MM-DD).
- open: open a view. "view": web, galaxy, brain, threads, strata, loop, rings (a year wheel), body (a human figure made of their entries), shapes (clusters, sphere, wheel, tree, treemap, timeline), data (charts made of entries), when (activity charts), table, overview (totals and growth), landscape (topics as 3D hills), connections (key memories, gaps, paths between two), calculate (counts and charts from a typed question), charts (topics over time, pace, trending words), board (a whiteboard), review (go over memories so they stick), cards, journal (day by day), flow (which AI each memory came through) or tidy (memories that repeat, disagree or are out of date).
- table: build a table. "rows": topic, kind or ai; "cols": month, week, weekday, hour, kind, ai or topic; optional "form": dots, heat or waves.
- fix: correct a memory. "match": words from the memory as it reads now; "text": the corrected memory. Its earlier wording stays in its history.
- merge: two topics are really one. "from": the topic to fold in; "into": the topic to keep.
- rename: "topic": its current name; "to": the new name.
- forget: a conversation isn't theirs. "chat": words from its title. Memories drawn only from it go with it.
Topics right now: ${topics}.
Say in plain words what you did; never show the block itself.`;
}

function extractActionBlocks(text) {
  const actions = [];
  const cleaned = String(text || '').replace(/<nexus-action>\s*([\s\S]*?)\s*<\/nexus-action>/g, (_, json) => {
    try {
      const j = JSON.parse(json.replace(/^```(?:json)?|```$/g, '').trim());
      if (j && typeof j.do === 'string') actions.push(j);
    } catch {}
    return '';
  }).replace(/\n{3,}/g, '\n\n').trim();
  return { text: cleaned, actions: actions.slice(0, 6) };
}

// ---------------------------------------------------------------- finding things
const norm = (s) => String(s || '').toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ').trim();

function findCluster(store, name) {
  const n = norm(name);
  if (!n) return null;
  let best = null, score = 0;
  for (const c of store.clusters) {
    const cn = norm(c.name);
    const aliases = (c.aliases || []).map(norm);
    let s = cn === n || aliases.includes(n) ? 1 : cn.includes(n) || n.includes(cn) ? 0.8 : jaccard(cn, n);
    if (s > score) { score = s; best = c; }
  }
  return score >= 0.4 ? best : null;
}

function findChat(store, words) {
  if (store.byId.get(words)?.type === 'chat') return store.byId.get(words);
  const n = norm(words);
  let best = null, score = 0;
  for (const c of store.chats) {
    const t = norm(c.title);
    const s = t === n ? 1 : t.includes(n) && n.length > 3 ? 0.85 : jaccard(t, n);
    if (s > score) { score = s; best = c; }
  }
  return score >= 0.35 ? best : null;
}

function findMemory(store, match) {
  if (store.byId.get(match)?.type === 'memory') return store.byId.get(match);
  const n = norm(match);
  if (!n) return null;
  let best = null, score = 0;
  for (const m of store.memories) {
    const t = norm(m.text);
    const s = t.includes(n) && n.length > 6 ? 0.9 : jaccard(t, n);
    if (s > score) { score = s; best = m; }
  }
  return score >= 0.3 ? best : null;
}

const dayMs = (s, end) => {
  if (!s) return null;
  const t = Date.parse(/^\d{4}-\d{2}-\d{2}$/.test(String(s)) ? `${s}T${end ? '23:59:59' : '00:00:00'}` : String(s));
  return Number.isFinite(t) ? t : null;
};
const fmt = (t) => new Date(t).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });

function entryKind(e) {
  if (e.type === 'chat') return 'conversation';
  if (e.type === 'note') return 'note';
  if (['plan', 'project', 'result'].includes(e.kind)) return 'plan';
  return ['idea', 'question', 'decision', 'dead_end'].includes(e.kind) ? e.kind : 'fact';
}

/** The entries a "show" action means: topic, kind and dates filter; words rank. */
function resolveShow(store, a) {
  let list = [...store.memories, ...store.chats, ...(store.notes || [])];
  const bits = [];
  if (a.topic) {
    const c = findCluster(store, a.topic);
    if (!c) return { ok: false, error: `No topic called "${a.topic}".` };
    list = list.filter((e) => e.clusterId === c.id);
    bits.push(c.name);
  }
  if (a.kind && KIND_WORDS[a.kind]) {
    list = list.filter((e) => entryKind(e) === a.kind);
    bits.push(KIND_WORDS[a.kind]);
  }
  const from = dayMs(a.from, false), to = dayMs(a.to, true);
  if (from != null || to != null) {
    list = list.filter((e) => { const t = e.createdAt || e.updatedAt || 0; return (from == null || t >= from) && (to == null || t <= to); });
    bits.push(from != null && to != null ? `${fmt(from)} – ${fmt(to)}` : from != null ? `since ${fmt(from)}` : `until ${fmt(to)}`);
  }
  if (a.query && String(a.query).trim()) {
    const text = (e) => (e.type === 'chat' ? `${e.title} ${e.summary || ''}` : e.type === 'note' ? `${e.title} ${e.body || ''}` : `${e.text} ${(e.tags || []).join(' ')}`);
    const hits = new BM25(list.map((e) => ({ id: e.id, text: text(e) }))).search(String(a.query), 400);
    const top = hits[0]?.score || 0;
    const keep = new Set(hits.filter((h) => h.score >= top * 0.28).map((h) => h.id));
    list = list.filter((e) => keep.has(e.id));
    bits.unshift(`“${String(a.query).trim().slice(0, 40)}”`);
  }
  if (!bits.length) return { ok: false, error: 'Nothing to show was named.' };
  return { ok: true, ids: list.slice(0, 600).map((e) => e.id), label: bits.join(' · '), from, to };
}

// ---------------------------------------------------------------- doing things
const undos = new Map();
let undoSeq = 0;
const keepUndo = (label, fn) => { const id = `u${++undoSeq}`; undos.set(id, { label, fn }); if (undos.size > 60) undos.delete(undos.keys().next().value); return id; };

function runActions(store, actions, { by = null, chatId = null } = {}) {
  const out = [];
  let changed = false;
  for (const a of actions) {
    try {
      const r = runOne(store, a, by, chatId);
      if (r.undoId) changed = true;
      out.push({ do: a.do, ...r });
    } catch (err) {
      out.push({ do: a.do, ok: false, error: String(err.message || err) });
    }
  }
  if (changed) store.save();
  return { results: out, changed };
}

function runOne(store, a, by, chatId) {
  switch (a.do) {
    case 'show': {
      const r = resolveShow(store, a);
      if (!r.ok) return { ok: false, label: 'Couldn’t show that', error: r.error };
      return { ok: true, ids: r.ids, count: r.ids.length, label: `Lit ${r.ids.length} ${r.ids.length === 1 ? 'entry' : 'entries'} · ${r.label}`, short: r.label, from: r.from, to: r.to };
    }
    case 'open': {
      const view = String(a.view || '').toLowerCase();
      if (!VIEWS.includes(view)) return { ok: false, label: 'Couldn’t open that view', error: `Unknown view "${a.view}".` };
      const name = { when: 'When you wrote', table: 'the table builder' }[view] || view[0].toUpperCase() + view.slice(1);
      return { ok: true, view, label: `Opened ${name}` };
    }
    case 'table': {
      const rows = ROWS.includes(a.rows) ? a.rows : 'topic';
      let cols = COLS.includes(a.cols) ? a.cols : 'month';
      if (cols === rows) cols = rows === 'topic' ? 'month' : 'topic';
      const form = FORMS.includes(a.form) ? a.form : 'dots';
      const word = (k) => ({ ai: 'AIs', topic: 'topics', kind: 'kinds' }[k] || k);
      return { ok: true, rows, cols, form, label: `Built a table: ${word(rows)} by ${cols}` };
    }
    case 'fix': {
      const m = findMemory(store, a.id || a.match);
      const text = String(a.text || '').trim();
      if (!m || !text) return { ok: false, label: 'Couldn’t fix that', error: m ? 'No corrected text was given.' : 'No memory matched.' };
      const before = { text: m.text, revisions: (m.revisions || []).slice(), updatedAt: m.updatedAt, lastBy: m.lastBy };
      store.updateMemory(m.id, { text }, { by: by || 'ai' });
      const undoId = keepUndo('fix', () => { Object.assign(m, before); });
      return { ok: true, id: m.id, label: `Corrected a memory: “${text.slice(0, 70)}${text.length > 70 ? '…' : ''}”`, undoId };
    }
    case 'merge': {
      const from = findCluster(store, a.from), into = findCluster(store, a.into);
      if (!from || !into || from === into) return { ok: false, label: 'Couldn’t merge those', error: !from || !into ? 'One of those topics wasn’t found.' : 'That’s the same topic.' };
      const moved = [];
      for (const e of [...store.memories, ...store.chats, ...(store.notes || [])]) if (e.clusterId === from.id) { e.clusterId = into.id; moved.push(e.id); }
      const idx = store.clusters.indexOf(from);
      store.clusters.splice(idx, 1);
      const aliasesBefore = (into.aliases || []).slice();
      into.aliases = [...new Set([...aliasesBefore, from.name, ...(from.aliases || [])])];
      const undoId = keepUndo('merge', () => {
        store.clusters.splice(Math.min(idx, store.clusters.length), 0, from);
        for (const id of moved) { const e = store.byId.get(id); if (e) e.clusterId = from.id; }
        into.aliases = aliasesBefore;
      });
      return { ok: true, label: `Merged “${from.name}” into “${into.name}” (${moved.length} entries)`, undoId };
    }
    case 'rename': {
      const c = findCluster(store, a.topic);
      const to = String(a.to || '').trim().replace(/\s+/g, ' ').slice(0, 40);
      if (!c || !to) return { ok: false, label: 'Couldn’t rename that', error: c ? 'No new name was given.' : `No topic called "${a.topic}".` };
      const old = c.name;
      const aliasesBefore = (c.aliases || []).slice();
      c.name = to;
      c.aliases = [...new Set([...aliasesBefore, old])];
      const undoId = keepUndo('rename', () => { c.name = old; c.aliases = aliasesBefore; });
      return { ok: true, label: `Renamed “${old}” to “${to}”`, undoId };
    }
    case 'forget': {
      const chat = findChat(store, a.chat || a.id);
      if (!chat) return { ok: false, label: 'Couldn’t find that conversation', error: 'No conversation matched.' };
      if (chat.id === chatId) return { ok: false, label: 'Can’t remove the chat we’re in', error: 'Close this chat and delete it from its card instead.' };
      const messages = store.getMessages(chat.id);
      const chatIdx = store.chats.indexOf(chat);
      const gone = store.memories.filter((m) => (m.sources || []).length === 1 && m.sources[0] === chat.id);
      const goneIds = new Set(gone.map((m) => m.id));
      const shared = store.memories.filter((m) => !goneIds.has(m.id) && (m.sources || []).includes(chat.id)).map((m) => ({ m, sources: m.sources.slice() }));
      for (const m of gone) store.deleteMemory(m.id);
      store.deleteChat(chat.id);
      const undoId = keepUndo('forget', () => {
        store.chats.splice(Math.min(chatIdx, store.chats.length), 0, chat);
        store.byId.set(chat.id, chat);
        store.setMessages(chat.id, messages);
        for (const m of gone) { store.memories.push(m); store.byId.set(m.id, m); }
        for (const { m, sources } of shared) m.sources = sources;
      });
      return { ok: true, label: `Took “${chat.title}” out of your record${gone.length ? `, with ${gone.length} ${gone.length === 1 ? 'memory' : 'memories'} drawn from it` : ''}`, undoId };
    }
    default:
      return { ok: false, label: `Unknown action "${a.do}"`, error: 'Not something Nexus can do.' };
  }
}

function undo(store, id) {
  const u = undos.get(id);
  if (!u) return { ok: false, error: 'That can no longer be undone.' };
  u.fn();
  undos.delete(id);
  store.save();
  return { ok: true };
}

module.exports = { actionPrompt, extractActionBlocks, runActions, resolveShow, undo, keepUndo, findCluster };
