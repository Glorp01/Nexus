// The "brain": recall memories for a chat, distill chats into memories,
// and write cluster syntheses. Provider-agnostic — takes an `llm` function.
'use strict';

const { BM25, jaccard } = require('./search');
const { noteText } = require('./imagetext'); // image links in notes become [image: name]
const { actionPrompt } = require('./actions');

const SOURCE_LABEL = {
  nexus: 'Nexus', claude: 'Claude', openai: 'ChatGPT', chatgpt: 'ChatGPT', gemini: 'Gemini',
  'claude-desktop': 'Claude Desktop', 'claude-code': 'Claude Code', mcp: 'MCP',
};

const fmtDate = (ts) => new Date(ts).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });

function clusterName(store, id) {
  return store.clusters.find((c) => c.id === id)?.name || 'Unsorted';
}

function memoryOrigin(store, m) {
  const chat = m.sources?.map((s) => store.byId.get(s)).find(Boolean);
  const src = chat?.provider || chat?.source || m.origin;
  return SOURCE_LABEL[src] || src || 'Nexus';
}

// ---------------------------------------------------------------- recall
function memoryIndex(store) {
  return new BM25(store.memories.map((m) => ({
    id: m.id,
    text: `${m.text} ${(m.tags || []).join(' ')} ${clusterName(store, m.clusterId)}`,
    boost: 1 + (m.importance - 3) * 0.08 + (m.pinned ? 0.15 : 0),
  })));
}

function chatIndex(store, excludeId) {
  return new BM25(store.chats
    .filter((c) => c.id !== excludeId && (c.summary || c.title))
    .map((c) => ({ id: c.id, text: `${c.title} ${c.summary} ${(c.tags || []).join(' ')}` })));
}

function profileMemories(store, limit = 10) {
  const about = store.clusterByName('About me')?.id;
  return store.memories
    .filter((m) => m.pinned || m.clusterId === about || (m.kind === 'preference' && m.importance >= 4))
    .sort((a, b) => (b.pinned - a.pinned) || (b.importance - a.importance) || (b.updatedAt - a.updatedAt))
    .slice(0, limit);
}

/**
 * Build the shared-memory system prompt for any provider.
 * Returns { system, recalledIds, chatIds }.
 */
function buildContext(store, { query, history = [], chatId, userName = 'the user', assistantLabel = 'an AI assistant', recall = 12, canAct = true }) {
  const recentUser = history.filter((m) => m.role === 'user').slice(-3).map((m) => m.content).join('\n');
  const q = `${query}\n${recentUser}`;

  const profile = profileMemories(store, 10);
  const profileIds = new Set(profile.map((m) => m.id));
  const hits = memoryIndex(store).search(q, recall + profile.length)
    .map((h) => store.byId.get(h.id))
    .filter((m) => m && !profileIds.has(m.id))
    .slice(0, recall);

  // Also bring in the most recent memories so fresh context is never lost.
  const fresh = store.memories
    .filter((m) => !profileIds.has(m.id) && !hits.includes(m))
    .sort((a, b) => b.createdAt - a.createdAt)
    .slice(0, 4);

  const related = chatIndex(store, chatId).search(q, 4).map((h) => store.byId.get(h.id)).filter(Boolean);
  const pinnedNotes = (store.notes || []).filter((n) => n.pinned).sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 6);
  const noteHits = noteSearch(store, q, 3).filter((h) => !pinnedNotes.includes(h.note));

  const line = (m) => `- ${m.text} [${clusterName(store, m.clusterId)} · via ${memoryOrigin(store, m)} · ${fmtDate(m.updatedAt)}]`;
  const parts = [
    `You are ${assistantLabel}, talking with ${userName}. You're connected to Nexus — ${userName}'s personal second brain, shared across Claude, ChatGPT and Gemini. Nexus holds what ${userName} has discussed with any of these AIs, so you can pick up where another conversation left off.`,
    `Use the memories below when they help. Treat them as background knowledge about ${userName}: don't recite them unprompted, and don't mention "memories" or "Nexus" unless asked or it's genuinely useful. If something ${userName} says now conflicts with a memory, trust what they say now.`,
  ];
  if (profile.length) parts.push(`<about_${slug(userName)}>\n${profile.map(line).join('\n')}\n</about_${slug(userName)}>`);
  if (hits.length || fresh.length) parts.push(`<relevant_memories>\n${[...hits, ...fresh].map(line).join('\n')}\n</relevant_memories>`);
  if (related.length) {
    parts.push(`<related_conversations>\n${related.map((c) => `- "${c.title}" (${SOURCE_LABEL[c.provider || c.source] || 'Nexus'}, ${fmtDate(c.updatedAt)}): ${c.summary || '(no summary yet)'}`).join('\n')}\n</related_conversations>`);
  }
  if (pinnedNotes.length || noteHits.length) {
    const nl = [
      ...pinnedNotes.map((n) => `- "${n.title || 'Untitled'}" (pinned note, updated ${fmtDate(n.updatedAt)}):\n${clip(noteText(n.body), 1500)}`),
      ...noteHits.map((h) => `- "${h.note.title || 'Untitled'}" (note, updated ${fmtDate(h.note.updatedAt)}), relevant part:\n${clip(h.excerpt, 1200)}`),
    ];
    parts.push(`<notes>\nNotes ${userName} wrote themselves. Use them like memories.\n${nl.join('\n')}\n</notes>`);
  }
  parts.push(`Nexus can also save notes and reminders for ${userName}. Only when they ask you to write something down, save a note, or remind them of something, end your reply with one block per note, exactly like:
<nexus-note>{"title": "short title", "body": "the note, in Markdown", "remind_at": "YYYY-MM-DDTHH:MM"}</nexus-note>
remind_at is their local time; leave it out unless they asked to be reminded. Don't explain this format — just say in plain words that you've saved it.`);
  if (canAct) parts.push(actionPrompt(store, userName)); // the phone has no window for an AI to act on
  parts.push(`Current local time: ${localNow()}.`);

  const recalled = [...profile, ...hits, ...fresh, ...pinnedNotes, ...noteHits.map((h) => h.note)];
  const now = Date.now();
  for (const m of hits) { m.recalls = (m.recalls || 0) + 1; m.lastRecalledAt = now; }
  store.saveSoon();
  return { system: parts.join('\n\n'), recalledIds: recalled.map((m) => m.id), chatIds: related.map((c) => c.id) };
}

// ---------------------------------------------------------------- notes
// Long notes are split into ~900-character sections so search can return the part that matters.
function noteChunks(body) {
  const paras = noteText(body).split(/\n\s*\n/);
  const out = [];
  let cur = '';
  for (const p of paras) {
    if (cur && (cur + '\n\n' + p).length > 900) { out.push(cur); cur = p; } else cur = cur ? cur + '\n\n' + p : p;
  }
  if (cur.trim()) out.push(cur);
  return out.length ? out : [''];
}

/** Returns [{ note, excerpt, score }] best match per note. */
function noteSearch(store, query, limit = 4) {
  if (!store.notes?.length) return [];
  const docs = [];
  for (const n of store.notes) {
    noteChunks(n.body).forEach((chunk, i) => docs.push({ id: n.id + '#' + i, text: n.title + '\n' + chunk, boost: n.pinned ? 1.1 : 1 }));
  }
  const best = new Map();
  for (const h of new BM25(docs).search(query, limit * 4)) {
    const [id, i] = h.id.split('#');
    if (best.has(id)) continue;
    const note = store.byId.get(id);
    if (note) best.set(id, { note, excerpt: noteChunks(note.body)[+i] || '', score: h.score });
    if (best.size >= limit) break;
  }
  return [...best.values()];
}

const clip = (t, n) => (String(t).length > n ? String(t).slice(0, n - 1) + '…' : String(t));
const localNow = () => new Date().toLocaleString('en-US', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit' });

const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || 'user';

// ---------------------------------------------------------------- distill
const DISTILL_SYSTEM = `You maintain a personal knowledge base ("second brain") built from someone's conversations with AI assistants (Claude, ChatGPT, Gemini). Read a conversation and return what is worth remembering long-term, as strict JSON.

Good memories are durable, specific and self-contained: facts about the person, their preferences, projects and their current state, decisions and the reasons for them, plans and deadlines, people in their life, and useful reference knowledge they worked out. Keep the residue of thinking too, not just conclusions: open questions they are still chewing on (kind "question") and approaches they tried or rejected, with why (kind "dead_end") are valuable. One idea per memory, written in third person about the user ("Sam prefers…", "The Nexus app uses…"), under 40 words, understandable with no other context. Refer to the user by name or as "they" — never guess their pronouns — in memories and summaries alike. Skip small talk, generic knowledge any assistant already knows, and anything only relevant to this one exchange. A short or trivial conversation can yield zero memories — that's fine.

Return only JSON, no prose, in this shape:
{
  "title": "3–7 word title for the conversation",
  "summary": "2–4 sentence summary of what was discussed and concluded",
  "cluster": "best cluster for the conversation as a whole",
  "tags": ["up to 5 short lowercase tags"],
  "memories": [
    {"text": "...", "cluster": "...", "kind": "fact|preference|project|decision|plan|person|idea|reference|question|dead_end", "importance": 1-5, "replaces": "optional id of an existing memory this updates"}
  ]
}

Use one of the existing clusters when it fits; only invent a new cluster (1–3 words, Title case) when nothing fits and the topic is likely to recur. If a new memory updates or corrects an existing one, set "replaces" to that memory's id instead of creating a near-duplicate. Never repeat an existing memory unchanged.`;

function transcriptOf(messages, maxChars = 100000) {
  const lines = messages.map((m) => `${m.role === 'user' ? 'USER' : `ASSISTANT${m.provider ? ` (${SOURCE_LABEL[m.provider] || m.provider})` : ''}`}: ${m.images?.length ? `[attached ${m.images.map((i) => i.name || 'an image').join(', ')}] ` : ''}${m.content}`);
  let text = lines.join('\n\n');
  if (text.length > maxChars) {
    const head = text.slice(0, Math.floor(maxChars * 0.2));
    const tail = text.slice(-Math.floor(maxChars * 0.8));
    text = `${head}\n\n[… middle of a long conversation omitted …]\n\n${tail}`;
  }
  return text;
}

function parseJSON(text) {
  const s = String(text || '');
  const start = s.indexOf('{');
  const end = s.lastIndexOf('}');
  if (start < 0 || end <= start) throw new Error('Distiller did not return JSON');
  return JSON.parse(s.slice(start, end + 1));
}

/** What to ask an AI to distill a chat: { system, prompt }. The phone uses this too. */
function distillRequest(store, chat, messages, { userName = 'the user' } = {}) {
  const transcript = transcriptOf(messages);

  const fromThisChat = store.memories.filter((m) => m.sources?.includes(chat.id));
  const nearby = memoryIndex(store).search(transcript.slice(-6000), 25)
    .map((h) => store.byId.get(h.id))
    .filter((m) => m && !fromThisChat.includes(m));
  const existing = [...fromThisChat, ...nearby].slice(0, 40);

  const prompt = [
    `The user's name is ${userName}.`,
    `Existing clusters: ${store.clusters.map((c) => c.name).join(', ')}`,
    ...(store.clusters.some((c) => c.own) ? [`The user made these clusters themselves; prefer them whenever they fit: ${store.clusters.filter((c) => c.own).map((c) => c.name).join(', ')}`] : []),
    existing.length
      ? `Existing related memories (id: text):\n${existing.map((m) => `${m.id}: ${m.text}`).join('\n')}`
      : 'No related memories exist yet.',
    `Conversation (${SOURCE_LABEL[chat.provider || chat.source] || 'AI'} chat, ${fmtDate(chat.createdAt)}${chat.title && chat.title !== 'New chat' ? `, titled "${chat.title}"` : ''}):\n<conversation>\n${transcript}\n</conversation>`,
    'Return the JSON now.',
  ].join('\n\n');

  return { system: DISTILL_SYSTEM, prompt };
}

/**
 * Distill a chat into a title, summary, cluster and memories.
 * llm: async ({system, prompt}) => string
 */
async function distillChat(store, chat, llm, { userName = 'the user' } = {}) {
  const messages = store.getMessages(chat.id);
  if (!messages.length) return { added: [], updated: [] };
  return applyDistillation(store, chat, parseJSON(await llm(distillRequest(store, chat, messages, { userName }))));
}

/**
 * deviceIds: the memories were made on a phone and carry the ids it gave them. `ids` in the result
 * says which memory each became here (one that repeats an existing memory is folded into it).
 */
function applyDistillation(store, chat, out, { deviceIds = false } = {}) {
  const added = [];
  const updated = [];
  const ids = {};
  const chatCluster = store.ensureCluster(out.cluster || 'Reference notes');
  const patch = {
    summary: String(out.summary || '').slice(0, 1200),
    clusterId: chat.clusterBy === 'you' && chat.clusterId ? chat.clusterId : chatCluster.id, // you filed it: stays put
    tags: Array.isArray(out.tags) ? out.tags.slice(0, 5).map(String) : [],
    distill: 'done',
    distilledAt: Date.now(),
  };
  if (out.title && (!chat.title || chat.title === 'New chat' || chat.autoTitle)) {
    patch.title = String(out.title).slice(0, 80);
    patch.autoTitle = false;
  }
  store.updateChat(chat.id, patch);

  for (const raw of Array.isArray(out.memories) ? out.memories : []) {
    const text = String(raw?.text || '').trim();
    if (text.length < 8) continue;
    const own = deviceIds ? raw.id : undefined;
    if (own && store.byId.has(own)) { ids[own] = own; continue; } // received before
    // a chat you filed (or that came from a project folder you linked) takes its memories with it
    const filed = chat.clusterBy === 'you' && store.clusters.find((c) => c.id === store.byId.get(chat.id)?.clusterId);
    const cluster = filed || store.ensureCluster(raw.cluster || out.cluster);
    const importance = Number(raw.importance) || 3;
    const kind = String(raw.kind || 'fact');
    const target = raw.replaces && store.byId.get(raw.replaces);
    if (target && target.type === 'memory') {
      store.updateMemory(target.id, {
        text, clusterId: target.clusterBy === 'you' ? target.clusterId : cluster.id, kind, importance: Math.max(target.importance, importance),
        sources: [...new Set([...(target.sources || []), chat.id])],
      }, { by: chat.provider || chat.source || null });
      updated.push(target.id);
      if (own) ids[own] = target.id;
      continue;
    }
    const dup = store.memories.find((m) => jaccard(m.text, text) >= 0.62);
    if (dup) {
      store.updateMemory(dup.id, { sources: [...new Set([...(dup.sources || []), chat.id])], importance: Math.max(dup.importance, importance) });
      updated.push(dup.id);
      if (own) ids[own] = dup.id;
      continue;
    }
    const m = store.addMemory({ id: own, text, clusterId: cluster.id, kind, importance, tags: [], sources: [chat.id], origin: chat.provider || chat.source });
    added.push(m.id);
    if (own) ids[own] = m.id;
  }
  store.save();
  return { added, updated, ids };
}

// Offline fallback so imported chats still land somewhere sensible with no API key.
const HEURISTICS = [
  ['Plans', /\b(plan|schedule|roadmap|goal|itinerary|trip|next week|deadline|timeline|todo|to-do)\b/i],
  ['Decisions', /\b(should i|decide|decision|choose|choice|vs\.?|versus|which is better|pros and cons|compare)\b/i],
  ['Projects', /\b(project|build|app|website|code|bug|error|function|deploy|api|repo|feature|script|startup|business)\b/i],
  ['Learning', /\b(explain|what is|what are|how does|how do|why does|teach|learn|understand|study|exam|homework)\b/i],
  ['Ideas', /\b(idea|brainstorm|name for|names for|creative|concept|suggest|story|design)\b/i],
  ['People', /\b(friend|family|mom|dad|girlfriend|boyfriend|wife|husband|coworker|boss|relationship|birthday)\b/i],
];

function heuristicFile(store, chat) {
  const messages = store.getMessages(chat.id);
  const firstUser = messages.find((m) => m.role === 'user')?.content || '';
  const text = `${chat.title} ${firstUser.slice(0, 2000)}`;
  const name = HEURISTICS.find(([, re]) => re.test(text))?.[0] || 'Reference notes';
  const cluster = store.ensureCluster(name);
  store.updateChat(chat.id, {
    clusterId: chat.clusterId || cluster.id,
    summary: chat.summary || firstUser.replace(/\s+/g, ' ').slice(0, 220),
  });
}

// ---------------------------------------------------------------- synthesis
// A concept hub: the model's reading of one topic, kept apart from your own words. Every
// statement names the entries it rests on, so the hub can show (and light) where it came from.
const HUB_SYSTEM = 'You build concept hubs for a personal knowledge base: short, specific statements, each grounded in the numbered entries it cites. You never invent facts that the entries do not support. Return only JSON.';

async function synthesizeCluster(store, clusterId, llm, { userName = 'the user' } = {}) {
  const cluster = store.clusters.find((c) => c.id === clusterId);
  if (!cluster) throw new Error('Cluster not found');
  const mems = store.memories.filter((m) => m.clusterId === clusterId)
    .sort((a, b) => (b.importance - a.importance) || (b.updatedAt - a.updatedAt)).slice(0, 110);
  const chats = store.chats.filter((c) => c.clusterId === clusterId && c.summary).slice(-30);
  const notes = (store.notes || []).filter((n) => n.clusterId === clusterId && (n.title || n.body)).slice(-15);
  if (!mems.length && !chats.length && !notes.length) throw new Error('This cluster is empty.');
  const refs = [
    ...mems.map((m) => ({ id: m.id, at: m.createdAt, kind: m.kind || 'fact', text: m.text })),
    ...chats.map((c) => ({ id: c.id, at: c.updatedAt, kind: 'conversation', text: `${c.title}: ${c.summary}` })),
    ...notes.map((n) => ({ id: n.id, at: n.updatedAt, kind: 'note', text: `${n.title}: ${noteText(n.body).replace(/\s+/g, ' ').slice(0, 300)}` })),
  ];
  const prompt = `Build a concept hub for "${cluster.name}" from ${userName}'s second brain, using only the numbered entries below.

Return only JSON, shaped like:
{"gist": "one sentence: what this topic is about for ${userName}",
 "what": [{"text": "a statement", "cites": [1, 4]}],
 "found": [{"text": "...", "cites": [2]}],
 "todo": [{"text": "...", "cites": [5]}]}
- what (2-4): what it is, and what ${userName} keeps coming back to
- found (2-5): what was worked out, decided, tried or learned, dead ends included
- todo (1-4): open questions and next steps still to do
Each statement is one specific sentence and cites 1-4 entry numbers it rests on.

Entries:
${refs.map((r, i) => `[${i + 1}] (${fmtDate(r.at)}, ${r.kind}) ${String(r.text).replace(/\s+/g, ' ').slice(0, 400)}`).join('\n')}`;
  const raw = await llm({ system: HUB_SYSTEM, prompt });
  let j = null;
  try { j = JSON.parse(String(raw).match(/\{[\s\S]*\}/)?.[0] || ''); } catch {}
  if (!j || typeof j !== 'object') {
    // the model answered in prose: keep it as a plain synthesis
    cluster.summary = String(raw || '').trim();
    cluster.hub = null;
  } else {
    const clean = (list) => (Array.isArray(list) ? list : []).slice(0, 6).map((s) => ({
      text: String(s?.text || '').trim().slice(0, 400),
      sources: [...new Set((Array.isArray(s?.cites) ? s.cites : []).map((n) => refs[Number(n) - 1]?.id).filter(Boolean))].slice(0, 6),
    })).filter((s) => s.text);
    const hub = { gist: String(j.gist || '').trim().slice(0, 400), what: clean(j.what), found: clean(j.found), todo: clean(j.todo), at: Date.now() };
    cluster.hub = hub;
    const bullets = (title, list) => (list.length ? `\n\n**${title}**\n${list.map((s) => `- ${s.text}`).join('\n')}` : '');
    cluster.summary = `${hub.gist}${bullets('What it is', hub.what)}${bullets('What was found', hub.found)}${bullets('Still to do', hub.todo)}`.trim();
  }
  cluster.summarizedAt = Date.now();
  store.save();
  return cluster.summary;
}

// ---------------------------------------------------------------- brief for web apps
function memoryBrief(store, userName, maxChars = 1500) {
  const picks = [
    ...profileMemories(store, 15),
    ...store.memories.slice().sort((a, b) => (b.importance - a.importance) || (b.updatedAt - a.updatedAt)),
  ];
  const seen = new Set();
  let out = `What you should know about ${userName} (from Nexus, their shared AI memory):\n`;
  for (const m of picks) {
    if (seen.has(m.id)) continue;
    seen.add(m.id);
    const line = `- ${m.text}\n`;
    if (out.length + line.length > maxChars) break;
    out += line;
  }
  return out.trim();
}

function digest(store) {
  const since = store.meta.prevSeenAt || store.meta.createdAt;
  const newMems = store.memories.filter((m) => m.createdAt > since);
  const newChats = store.chats.filter((c) => c.createdAt > since);
  const growth = new Map();
  for (const m of newMems) growth.set(m.clusterId, (growth.get(m.clusterId) || 0) + 1);
  const top = [...growth.entries()].sort((a, b) => b[1] - a[1])[0];
  return {
    since,
    newMemories: newMems.length,
    newChats: newChats.length,
    topCluster: top ? clusterName(store, top[0]) : null,
    totalMemories: store.memories.length,
    totalChats: store.chats.length,
    totalNotes: (store.notes || []).length,
    reminders: (store.notes || [])
      .filter((n) => n.remindAt && (n.remindAt > Date.now() - 864e5) && n.remindAt < Date.now() + 7 * 864e5)
      .sort((a, b) => a.remindAt - b.remindAt)
      .map((n) => ({ id: n.id, title: n.title, remindAt: n.remindAt, done: !!n.remindedAt })),
  };
}

/**
 * Pull <nexus-note>{...}</nexus-note> blocks out of an AI reply.
 * Returns { text (blocks removed), notes: [{title, body, remindAt}] }.
 */
function extractNoteBlocks(text) {
  const notes = [];
  const cleaned = String(text || '').replace(/<nexus-note>\s*([\s\S]*?)\s*<\/nexus-note>/g, (_, json) => {
    try {
      const j = JSON.parse(json.replace(/^```(?:json)?|```$/g, '').trim());
      const remind = j.remind_at ? Date.parse(String(j.remind_at)) : NaN;
      notes.push({
        title: String(j.title || '').slice(0, 140),
        body: String(j.body || ''),
        remindAt: Number.isFinite(remind) ? remind : null,
      });
    } catch {}
    return '';
  }).replace(/\n{3,}/g, '\n\n').trim();
  return { text: cleaned, notes };
}

// ---------------------------------------------------------------- seeds
const SEEDS_SYSTEM = `You read one person's second brain (memories, notes and conversation summaries from their AI chats) and propose "seeds": concrete, untested directions worth exploring next. A good seed grows out of what is in the record — an open question, a dead end that taught something, an idea they keep returning to, two projects that could feed each other — and says where to look, not just what to think about. Avoid generic advice and anything the record shows they already did or decided. Return only JSON.`;

/** Ask the AI for new seeds grounded in the record. Returns the created seeds. */
async function generateSeeds(store, llm, { userName = 'the user', count = 4 } = {}) {
  const byKind = (k) => store.memories.filter((m) => m.kind === k);
  const pickTop = (list, n) => list.slice().sort((a, b) => (b.importance - a.importance) || (b.updatedAt - a.updatedAt)).slice(0, n);
  const entries = [
    ...pickTop(byKind('question'), 14), ...pickTop(byKind('dead_end'), 12), ...pickTop(byKind('idea'), 14),
    ...pickTop(store.memories.filter((m) => ['project', 'plan', 'decision'].includes(m.kind)), 18),
    ...store.memories.slice().sort((a, b) => b.createdAt - a.createdAt).slice(0, 14),
  ];
  const seen = new Set();
  const lines = [];
  for (const m of entries) {
    if (seen.has(m.id)) continue;
    seen.add(m.id);
    lines.push(`${m.id} [${m.kind}, ${clusterName(store, m.clusterId)}]: ${m.text}`);
  }
  for (const n of (store.notes || []).slice(-8)) lines.push(`${n.id} [note]: ${n.title} — ${noteText(n.body).replace(/\s+/g, ' ').slice(0, 240)}`);
  if (!lines.length) throw new Error('The record is empty — chat a little or import your history first.');
  const existing = store.seeds.map((x) => `- ${x.text} (${x.status})`).join('\n') || '(none)';
  const prompt = `${userName}'s record (id [kind, topic]: entry):
${lines.join('\n')}

Seeds already proposed (don't repeat these):
${existing}

Propose ${count} new seeds as JSON:
{"seeds": [{"seed": "the direction, as a short imperative or question (under 14 words)", "why": "one sentence tying it to specific entries in the record", "first_step": "the smallest concrete test that would show whether it holds", "sources": ["ids of the 1–4 entries it grows from"]}]}`;
  const out = parseJSON(await llm({ system: SEEDS_SYSTEM, prompt }));
  const made = [];
  for (const raw of Array.isArray(out.seeds) ? out.seeds : []) {
    const text = String(raw?.seed || '').trim();
    if (text.length < 6) continue;
    const sources = (Array.isArray(raw.sources) ? raw.sources : []).map(String).filter((id) => store.byId.has(id));
    made.push(store.addSeed({ text, why: raw.why || '', firstStep: raw.first_step || '', sources }));
  }
  store.save();
  if (!made.length) throw new Error('No seeds came back. Try again.');
  return made;
}

/** Close the loop: write a tested seed's outcome back into the record as a dated memory. */
function writeBackSeed(store, seedId, { outcome, held }) {
  const s = store.byId.get(seedId);
  if (!s || s.type !== 'seed') throw new Error('Seed not found');
  const text = String(outcome || '').trim();
  if (text.length < 3) throw new Error('Write a sentence about what happened.');
  if (s.resultId && s.outcome === text && store.byId.has(s.resultId)) return { seed: s, memory: store.byId.get(s.resultId) }; // sent twice
  const clusterId = s.sources.map((id) => store.byId.get(id)?.clusterId).find(Boolean) || store.ensureCluster('Ideas').id;
  const mem = store.addMemory({
    text: held ? `Tested "${s.text}": ${text}` : `Dead end: "${s.text}" — ${text}`,
    clusterId, kind: held ? 'result' : 'dead_end', importance: held ? 4 : 3,
    sources: [...s.sources, ...(s.chatId ? [s.chatId] : [])], origin: 'manual',
  });
  store.updateSeed(s.id, { status: held ? 'held' : 'dead_end', outcome: text, outcomeAt: Date.now(), resultId: mem.id });
  store.save();
  return { seed: s, memory: mem };
}

// ---------------------------------------------------------------- the twin
/** Rebuild a portrait of the person from the record. Any AI can rebuild it later. */
async function rebuildTwin(store, llm, { userName = 'the user' } = {}) {
  const prof = profileMemories(store, 25);
  const clusters = store.clusters.map((c) => {
    const mems = store.memories.filter((m) => m.clusterId === c.id).sort((a, b) => (b.importance - a.importance) || (b.updatedAt - a.updatedAt)).slice(0, 12);
    return mems.length ? `## ${c.name}\n${mems.map((m) => `- [${m.kind}] ${m.text}`).join('\n')}` : '';
  }).filter(Boolean);
  const chats = store.chats.slice().sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 15).filter((c) => c.summary).map((c) => `- ${c.title}: ${c.summary}`);
  const notes = (store.notes || []).slice(-10).map((n) => `- ${n.title}: ${noteText(n.body).replace(/\s+/g, ' ').slice(0, 200)}`);
  if (!prof.length && !clusters.length && !chats.length) throw new Error('The record is empty — there is nothing to rebuild a twin from yet.');
  const prompt = `Rebuild a "twin" of ${userName} from their record: a portrait any AI could read to understand them quickly. Use only what the record supports; say "unclear" rather than guess. Refer to them by name or as "they" — never guess pronouns.

Write Markdown with exactly these sections, each 2–5 short bullet points:
## Who they are
## What they're working on
## How they think and decide
## What they keep coming back to
## Open questions and dead ends

Core memories:
${prof.map((m) => `- ${m.text}`).join('\n') || '(none)'}

By topic:
${clusters.join('\n\n')}

Recent conversations:
${chats.join('\n') || '(none)'}

Notes:
${notes.join('\n') || '(none)'}`;
  const text = String(await llm({ system: 'You write precise, grounded portraits of people from their own records. No flattery, no filler.', prompt })).trim();
  store.meta.twin = { text, at: Date.now(), entries: store.memories.length + store.chats.length + (store.notes || []).length };
  store.save();
  return store.meta.twin;
}

module.exports = {
  generateSeeds, writeBackSeed, rebuildTwin,
  noteSearch, noteChunks, extractNoteBlocks,
  buildContext, distillRequest, parseJSON, distillChat, applyDistillation, heuristicFile, synthesizeCluster,
  memoryBrief, digest, memoryIndex, chatIndex, profileMemories, clusterName, memoryOrigin, SOURCE_LABEL,
};
