#!/usr/bin/env node
// Nexus MCP server (stdio). Lets Claude Desktop, Claude Code, Gemini CLI or any MCP
// client read the shared brain and add to it. Writes go to the brain's inbox folder;
// the Nexus app picks them up, so the two processes never write the same file.
'use strict';

const fs = require('fs');
const path = require('path');
const { BrainStore } = require(path.join(__dirname, '..', 'src', 'store.js'));
const brain = require(path.join(__dirname, '..', 'src', 'brain.js'));
const { noteText } = require(path.join(__dirname, '..', 'src', 'images.js'));

const SERVER = { name: 'nexus', version: '1.0.0' };
const SUPPORTED = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];

const INSTRUCTIONS = `Nexus is the user's personal second brain, shared across Claude, ChatGPT and Gemini. It holds memories and summaries from all of their past AI conversations.
- At the start of a conversation where past context could help (their projects, preferences, plans, earlier decisions), call search_memory or get_profile.
- When the user shares something durable (a preference, decision, plan, project detail, fact about their life), call remember.
- At the end of a substantive conversation, call save_conversation with a summary and key points so other AIs can build on it.
- The user also keeps notes in Nexus. Use search_notes / read_note to look things up in them, and create_note (optionally with remind_at) when they ask you to write something down or remind them.`;

const tools = [
  {
    name: 'search_notes',
    description: "Search the notes the user wrote in Nexus (or list the most recent ones when no query is given). Returns ids, titles and the most relevant part of each note.",
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'What to look for. Leave empty to list recent notes.' },
        limit: { type: 'number', description: 'Max notes (default 8).' },
      },
    },
  },
  {
    name: 'read_note',
    description: 'Read one Nexus note in full by id.',
    inputSchema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] },
  },
  {
    name: 'show_in_nexus',
    description: "Show something in the user's Nexus window: light matching entries on their brain map (by words, topic, kind or dates) and/or open a view. Use it when they ask to see or find something in Nexus.",
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Words to match.' },
        topic: { type: 'string', description: 'A topic name in their brain.' },
        kind: { type: 'string', enum: ['fact', 'idea', 'question', 'decision', 'plan', 'dead_end', 'conversation', 'note'] },
        from: { type: 'string', description: 'YYYY-MM-DD' },
        to: { type: 'string', description: 'YYYY-MM-DD' },
        view: { type: 'string', enum: ['galaxy', 'brain', 'threads', 'strata', 'loop', 'rings', 'when', 'table'], description: 'A view to open.' },
      },
    },
  },
  {
    name: 'create_note',
    description: "Save a new note to the user's Nexus brain. Set remind_at to have Nexus remind them.",
    inputSchema: {
      type: 'object',
      properties: {
        title: { type: 'string' },
        body: { type: 'string', description: 'The note, in Markdown.' },
        remind_at: { type: 'string', description: 'Optional local date-time to remind them, e.g. 2026-11-20T09:00.' },
        pinned: { type: 'boolean', description: 'Share this note with every AI in every chat.' },
      },
      required: ['title', 'body'],
    },
  },
  {
    name: 'append_to_note',
    description: 'Add text to the end of an existing Nexus note.',
    inputSchema: { type: 'object', properties: { id: { type: 'string' }, text: { type: 'string' } }, required: ['id', 'text'] },
  },
  {
    name: 'search_memory',
    description: "Search the user's Nexus brain (memories from all their Claude, ChatGPT and Gemini chats) and related past conversation summaries.",
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'What to look for, in natural language or keywords.' },
        limit: { type: 'number', description: 'Max memories to return (default 10).' },
      },
      required: ['query'],
    },
  },
  {
    name: 'get_profile',
    description: 'Get the core things Nexus knows about the user: who they are, preferences, and their most important memories.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'recent_conversations',
    description: "List the user's most recent AI conversations across Claude, ChatGPT and Gemini, with summaries.",
    inputSchema: {
      type: 'object',
      properties: { limit: { type: 'number', description: 'How many (default 10, max 50).' } },
    },
  },
  {
    name: 'get_conversation',
    description: 'Read the transcript of one past conversation by its id (from search_memory or recent_conversations).',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string' },
        max_chars: { type: 'number', description: 'Truncate the transcript to this many characters from the end (default 20000).' },
      },
      required: ['id'],
    },
  },
  {
    name: 'remember',
    description: 'Save one durable memory about the user to Nexus so every AI they use can recall it later. One idea per call, written in third person.',
    inputSchema: {
      type: 'object',
      properties: {
        text: { type: 'string', description: 'The memory, self-contained, under 40 words.' },
        cluster: { type: 'string', description: 'Topic cluster, e.g. Projects, Plans, Decisions, Ideas, Learning, People, About me.' },
        importance: { type: 'number', description: '1 (minor) to 5 (core).' },
      },
      required: ['text'],
    },
  },
  {
    name: 'save_conversation',
    description: 'Save a summary of the current conversation to Nexus, with its key points, so other AIs can continue from it.',
    inputSchema: {
      type: 'object',
      properties: {
        title: { type: 'string' },
        summary: { type: 'string', description: '2-4 sentences.' },
        key_points: { type: 'array', items: { type: 'string' }, description: 'Durable facts, decisions or plans worth remembering.' },
        cluster: { type: 'string' },
        source: { type: 'string', description: 'Which app this came from, e.g. claude-desktop, claude-code, gemini-cli.' },
      },
      required: ['title', 'summary'],
    },
  },
];

// When Nexus starts an agent itself, it asks this server to note which entries the agent reads
// (so the Agents screen can show them), to sign what it saves, and, for "look only", to offer no
// tools that write.
const AGENT = { log: process.env.NEXUS_AGENT_LOG, run: process.env.NEXUS_AGENT_RUN, by: process.env.NEXUS_AGENT_PROVIDER };
const WRITES = new Set(['create_note', 'append_to_note', 'remember', 'save_conversation']);
const offered = tools.filter((t) => !(process.env.NEXUS_READONLY === '1' && WRITES.has(t.name)) && !(AGENT.run && t.name === 'show_in_nexus'));
const signed = () => (AGENT.run ? { agentRun: AGENT.run, ...(AGENT.by ? { origin: AGENT.by, source: AGENT.by } : {}) } : {});
let touched = [];
const touch = (list) => { touched.push(...list.map((x) => x.id)); return list; };
function logAgent(tool, args) {
  if (!AGENT.log) return;
  try { fs.appendFileSync(AGENT.log, `${JSON.stringify({ at: Date.now(), tool, query: String(args?.query || '').slice(0, 200), ids: [...new Set(touched)] })}\n`); } catch {}
}

const fmt = (ts) => new Date(ts).toLocaleDateString('en-CA'); // local YYYY-MM-DD

function handleTool(name, args = {}) {
  const store = new BrainStore();
  const cname = (id) => brain.clusterName(store, id);
  switch (name) {
    case 'search_notes': {
      const limit = Math.min(Math.max(Number(args.limit) || 8, 1), 40);
      const q = String(args.query || '').trim();
      const list = q
        ? brain.noteSearch(store, q, limit)
        : (store.notes || []).slice().sort((a, b) => b.updatedAt - a.updatedAt).slice(0, limit).map((note) => ({ note, excerpt: noteText(note.body) }));
      if (!list.length) return q ? 'No notes match that.' : 'The user has no notes yet.';
      touch(list.map((x) => x.note));
      return list.map(({ note, excerpt }) => `- (${note.id}) "${note.title || 'Untitled'}"${note.pinned ? ' [pinned]' : ''}${note.remindAt ? ` [reminder ${new Date(note.remindAt).toLocaleString('en-CA')}]` : ''}, updated ${fmt(note.updatedAt)}:\n  ${String(excerpt).slice(0, 500).replace(/\n/g, '\n  ')}`).join('\n');
    }
    case 'read_note': {
      const n = store.byId.get(String(args.id || ''));
      if (!n || n.type !== 'note') return { error: `No note with id ${args.id}` };
      touch([n]);
      return `# ${n.title || 'Untitled'}\n(${n.pinned ? 'pinned, ' : ''}updated ${fmt(n.updatedAt)}${n.remindAt ? `, reminder ${new Date(n.remindAt).toLocaleString('en-CA')}` : ''})\n\n${noteText(n.body, store.dir)}`; // images show their file path, so tools that can open files can view them
    }
    case 'show_in_nexus': {
      const want = ['query', 'topic', 'kind', 'from', 'to', 'view'].filter((k) => args[k]);
      if (!want.length) return { error: 'Say what to show (query, topic, kind or dates) or which view to open.' };
      store.writeInbox({ type: 'show', ...Object.fromEntries(want.map((k) => [k, String(args[k]).slice(0, 200)])) });
      return 'Shown in the Nexus window (if Nexus is open).';
    }
    case 'create_note': {
      if (!args.title && !args.body) return { error: 'title or body is required.' };
      const remind = args.remind_at ? Date.parse(String(args.remind_at)) : NaN;
      store.writeInbox({ type: 'note', title: String(args.title || '').slice(0, 140), body: String(args.body || ''), pinned: !!args.pinned, remindAt: Number.isFinite(remind) ? remind : null, source: 'mcp', ...signed() });
      return `Note saved to Nexus${Number.isFinite(remind) ? `, with a reminder for ${new Date(remind).toLocaleString('en-CA')}` : ''}.`;
    }
    case 'append_to_note': {
      const n = store.byId.get(String(args.id || ''));
      if (!n || n.type !== 'note') return { error: `No note with id ${args.id}` };
      store.writeInbox({ type: 'note-append', id: n.id, text: String(args.text || ''), ...signed() });
      return `Added to "${n.title}".`;
    }
    case 'search_memory': {
      const limit = Math.min(Math.max(Number(args.limit) || 10, 1), 40);
      const hits = brain.memoryIndex(store).search(String(args.query || ''), limit).map((h) => store.byId.get(h.id)).filter(Boolean);
      const convs = brain.chatIndex(store).search(String(args.query || ''), 5).map((h) => store.byId.get(h.id)).filter(Boolean);
      const notes = brain.noteSearch(store, String(args.query || ''), 3);
      touch([...hits, ...convs, ...notes.map((x) => x.note)]);
      if (!hits.length && !convs.length && !notes.length) return 'Nothing in Nexus matches that yet.';
      const lines = [];
      if (hits.length) {
        lines.push('Memories:');
        for (const m of hits) lines.push(`- ${m.text} [${cname(m.clusterId)} · via ${brain.memoryOrigin(store, m)} · ${fmt(m.updatedAt)}]`);
      }
      if (convs.length) {
        lines.push('', 'Related conversations:');
        for (const c of convs) lines.push(`- (${c.id}) "${c.title}" — ${brain.SOURCE_LABEL[c.provider || c.source] || c.source}, ${fmt(c.updatedAt)}: ${c.summary || '(no summary)'}`);
      }
      if (notes.length) {
        lines.push('', 'Related notes (use read_note for the full text):');
        for (const { note, excerpt } of notes) lines.push(`- (${note.id}) "${note.title || 'Untitled'}": ${String(excerpt).replace(/\s+/g, ' ').slice(0, 300)}`);
      }
      return lines.join('\n');
    }
    case 'get_profile': {
      const prof = brain.profileMemories(store, 25);
      const top = store.memories.filter((m) => !prof.includes(m)).sort((a, b) => b.importance - a.importance || b.updatedAt - a.updatedAt).slice(0, 15);
      const all = [...prof, ...top];
      const pinned = (store.notes || []).filter((n) => n.pinned);
      if (!all.length && !pinned.length) return 'Nexus does not know anything about the user yet.';
      touch([...all, ...pinned]);
      const out = all.map((m) => `- ${m.text} [${cname(m.clusterId)}]`);
      if (pinned.length) out.push('', 'Pinned notes:', ...pinned.map((n) => `- (${n.id}) "${n.title}": ${noteText(n.body).replace(/\s+/g, ' ').slice(0, 400)}`));
      return out.join('\n');
    }
    case 'recent_conversations': {
      const limit = Math.min(Math.max(Number(args.limit) || 10, 1), 50);
      const chats = store.chats.slice().sort((a, b) => b.updatedAt - a.updatedAt).slice(0, limit);
      touch(chats);
      if (!chats.length) return 'No conversations yet.';
      return chats.map((c) => `- (${c.id}) "${c.title}" — ${brain.SOURCE_LABEL[c.provider || c.source] || c.source}, ${fmt(c.updatedAt)}, ${c.messageCount} messages: ${c.summary || '(no summary yet)'}`).join('\n');
    }
    case 'get_conversation': {
      const chat = store.byId.get(String(args.id || ''));
      if (!chat || chat.type !== 'chat') return { error: `No conversation with id ${args.id}` };
      touch([chat]);
      const max = Math.max(Number(args.max_chars) || 20000, 1000);
      let text = store.getMessages(chat.id).map((m) => `${m.role === 'user' ? 'USER' : 'ASSISTANT'}: ${m.content}`).join('\n\n');
      if (text.length > max) text = `[earlier messages truncated]\n\n${text.slice(-max)}`;
      return `"${chat.title}" (${brain.SOURCE_LABEL[chat.provider || chat.source] || chat.source}, ${fmt(chat.createdAt)})\n\n${text}`;
    }
    case 'remember': {
      const text = String(args.text || '').trim();
      if (text.length < 5) return { error: 'Memory text is too short.' };
      store.writeInbox({ type: 'memory', text, cluster: args.cluster || null, importance: args.importance || 3, origin: 'mcp', ...signed() });
      return 'Saved to Nexus. It will appear in the brain map within a few seconds while the app is open (or next time it opens).';
    }
    case 'save_conversation': {
      if (!args.title || !args.summary) return { error: 'title and summary are required.' };
      store.writeInbox({
        type: 'conversation',
        title: String(args.title).slice(0, 80),
        summary: String(args.summary),
        keyPoints: Array.isArray(args.key_points) ? args.key_points.map(String).slice(0, 30) : [],
        cluster: args.cluster || null,
        source: args.source || 'mcp',
        ...signed(),
      });
      return 'Conversation saved to Nexus.';
    }
    default:
      return { error: `Unknown tool ${name}` };
  }
}

// ---------------------------------------------------------------- JSON-RPC over stdio
function send(msg) { process.stdout.write(`${JSON.stringify(msg)}\n`); }

function onMessage(msg) {
  const { id, method, params } = msg;
  const reply = (result) => id !== undefined && send({ jsonrpc: '2.0', id, result });
  const fail = (code, message) => id !== undefined && send({ jsonrpc: '2.0', id, error: { code, message } });
  try {
    switch (method) {
      case 'initialize': {
        const asked = params?.protocolVersion;
        return reply({
          protocolVersion: SUPPORTED.includes(asked) ? asked : SUPPORTED[0],
          capabilities: { tools: { listChanged: false } },
          serverInfo: SERVER,
          instructions: INSTRUCTIONS,
        });
      }
      case 'ping': return reply({});
      case 'tools/list': return reply({ tools: offered });
      case 'tools/call': {
        if (!offered.some((t) => t.name === params?.name)) return reply({ content: [{ type: 'text', text: `${params?.name} is not available here.` }], isError: true });
        touched = [];
        const out = handleTool(params?.name, params?.arguments || {});
        logAgent(params?.name, params?.arguments);
        if (out && typeof out === 'object' && out.error) return reply({ content: [{ type: 'text', text: out.error }], isError: true });
        return reply({ content: [{ type: 'text', text: String(out) }] });
      }
      case 'resources/list': return reply({ resources: [] });
      case 'prompts/list': return reply({ prompts: [] });
      default:
        if (method?.startsWith('notifications/')) return undefined;
        return fail(-32601, `Method not found: ${method}`);
    }
  } catch (err) {
    process.stderr.write(`[nexus-mcp] ${err.stack || err}\n`);
    return fail(-32603, String(err.message || err));
  }
}

let buffer = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk) => {
  buffer += chunk;
  let nl;
  while ((nl = buffer.indexOf('\n')) >= 0) {
    const line = buffer.slice(0, nl).trim();
    buffer = buffer.slice(nl + 1);
    if (!line) continue;
    let msg;
    try { msg = JSON.parse(line); } catch { send({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }); continue; }
    if (Array.isArray(msg)) msg.forEach(onMessage); else onMessage(msg);
  }
});
process.stdin.on('end', () => process.exit(0));
