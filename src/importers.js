// Import chat history and saved memories exported from ChatGPT, Claude and Gemini.
//
// Accepts any of: an export .zip (every file inside is examined), a JSON / JSONL / HTML /
// Markdown file from inside one, or Claude's download list (manifest-*.json), which names
// the separate zips Claude's export now comes as. Nothing here needs network access.
'use strict';

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

// ------------------------------------------------------------ zip reader (with ZIP64)
function readZipEntries(buf) {
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('This .zip looks damaged or incomplete — try downloading it again.');
  let count = buf.readUInt16LE(eocd + 10);
  let ptr = buf.readUInt32LE(eocd + 16);
  // ZIP64 end-of-central-directory (very large exports)
  if ((count === 0xffff || ptr === 0xffffffff) && eocd >= 20 && buf.readUInt32LE(eocd - 20) === 0x07064b50) {
    const e64 = Number(buf.readBigUInt64LE(eocd - 20 + 8));
    if (buf.readUInt32LE(e64) === 0x06064b50) {
      count = Number(buf.readBigUInt64LE(e64 + 32));
      ptr = Number(buf.readBigUInt64LE(e64 + 48));
    }
  }
  const entries = [];
  for (let n = 0; n < count; n++) {
    if (ptr + 46 > buf.length || buf.readUInt32LE(ptr) !== 0x02014b50) break;
    const method = buf.readUInt16LE(ptr + 10);
    let compSize = buf.readUInt32LE(ptr + 20);
    let size = buf.readUInt32LE(ptr + 24);
    const nameLen = buf.readUInt16LE(ptr + 28);
    const extraLen = buf.readUInt16LE(ptr + 30);
    const commentLen = buf.readUInt16LE(ptr + 32);
    let localOff = buf.readUInt32LE(ptr + 42);
    const name = buf.toString('utf8', ptr + 46, ptr + 46 + nameLen);
    // ZIP64 extra field carries the real sizes/offset
    let x = ptr + 46 + nameLen;
    const xEnd = x + extraLen;
    while (x + 4 <= xEnd) {
      const id = buf.readUInt16LE(x), len = buf.readUInt16LE(x + 2);
      if (id === 0x0001) {
        let p = x + 4;
        if (size === 0xffffffff) { size = Number(buf.readBigUInt64LE(p)); p += 8; }
        if (compSize === 0xffffffff) { compSize = Number(buf.readBigUInt64LE(p)); p += 8; }
        if (localOff === 0xffffffff) { localOff = Number(buf.readBigUInt64LE(p)); }
      }
      x += 4 + len;
    }
    entries.push({ name, method, compSize, size, localOff });
    ptr += 46 + nameLen + extraLen + commentLen;
  }
  return {
    entries,
    read(entry) {
      const e = typeof entry === 'string' ? entries.find((x) => x.name === entry) : entry;
      if (!e) return null;
      const lnLen = buf.readUInt16LE(e.localOff + 26);
      const lxLen = buf.readUInt16LE(e.localOff + 28);
      const start = e.localOff + 30 + lnLen + lxLen;
      const data = buf.subarray(start, start + e.compSize);
      if (e.method === 0) return data;
      if (e.method === 8) return zlib.inflateRawSync(data);
      throw new Error(`Unsupported zip compression (${e.method}) for ${e.name}`);
    },
  };
}

// ------------------------------------------------------------ helpers
const decodeEntities = (s) => s
  .replace(/&nbsp;|&#160;/g, ' ').replace(/&emsp;|&ensp;|&thinsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
  .replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(+d))
  .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16))).replace(/&amp;/g, '&');

function htmlToText(html) {
  return decodeEntities(String(html || '')
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|h[1-6]|tr|pre|blockquote|ul|ol|table)>/gi, '\n')
    .replace(/<li[^>]*>/gi, '- ')
    .replace(/<[^>]+>/g, ''))
    .replace(/[  ]/g, ' ')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

const toMs = (v) => {
  if (v == null || v === '') return null;
  if (typeof v === 'number') return v < 1e12 ? Math.round(v * 1000) : v;
  const t = Date.parse(v);
  return Number.isNaN(t) ? null : t;
};

const titleFrom = (text) => {
  const t = String(text || '').replace(/\s+/g, ' ').trim();
  return t.length > 60 ? `${t.slice(0, 57)}…` : t || 'Untitled chat';
};

// Text out of the many shapes a message's content takes.
function textOf(v) {
  if (v == null) return '';
  if (typeof v === 'string') return v;
  if (Array.isArray(v)) return v.map(textOf).filter(Boolean).join('\n');
  if (typeof v === 'object') {
    if (v.type && !['text', 'output_text', 'input_text', 'markdown'].includes(v.type) && !v.text) return '';
    return textOf(v.text ?? v.content ?? v.parts ?? v.value ?? v.message ?? '');
  }
  return '';
}

const roleOf = (m) => {
  const r = String(m.sender ?? m.role ?? m.author?.role ?? m.author ?? m.from ?? '').toLowerCase();
  if (['human', 'user', 'you', 'me'].includes(r)) return 'user';
  if (['assistant', 'ai', 'model', 'bot', 'claude', 'gemini', 'chatgpt'].includes(r)) return 'assistant';
  return null;
};

const sourceFromName = (name) => (/claude|anthropic/i.test(name) ? 'claude' : /gemini|bard|takeout|activity/i.test(name) ? 'gemini' : /chatgpt|openai/i.test(name) ? 'openai' : null);

// ------------------------------------------------------------ ChatGPT
function parseChatGPT(list) {
  const out = [];
  for (const conv of list) {
    const mapping = conv.mapping || {};
    let nodeId = conv.current_node;
    if (!nodeId || !mapping[nodeId]) nodeId = Object.keys(mapping).find((k) => !(mapping[k].children || []).length);
    const chain = [];
    const guard = new Set();
    while (nodeId && mapping[nodeId] && !guard.has(nodeId)) {
      guard.add(nodeId);
      chain.push(mapping[nodeId]);
      nodeId = mapping[nodeId].parent;
    }
    chain.reverse();
    const messages = [];
    for (const node of chain) {
      const msg = node.message;
      if (!msg) continue;
      const role = msg.author?.role;
      if (role !== 'user' && role !== 'assistant') continue;
      if (msg.metadata?.is_visually_hidden_from_conversation) continue;
      const c = msg.content || {};
      if (role === 'assistant' && c.content_type && !['text', 'multimodal_text'].includes(c.content_type)) continue;
      const text = Array.isArray(c.parts) ? c.parts.filter((p) => typeof p === 'string').join('\n') : textOf(c.text);
      if (!text.trim()) continue;
      messages.push({ role, content: text.trim(), at: toMs(msg.create_time) || toMs(conv.create_time) });
    }
    if (!messages.length) continue;
    out.push({
      source: 'openai', externalId: conv.conversation_id || conv.id || `${conv.create_time}`,
      title: conv.title || titleFrom(messages[0].content),
      createdAt: toMs(conv.create_time) || messages[0].at, updatedAt: toMs(conv.update_time) || messages[messages.length - 1].at,
      model: conv.default_model_slug || null, messages,
    });
  }
  return out;
}

// ------------------------------------------------------------ Claude (and generic chat JSON)
function parseChatList(list, source) {
  const out = [];
  for (const conv of list) {
    const raw = conv.chat_messages || conv.messages || conv.turns || conv.conversation || [];
    if (!Array.isArray(raw)) continue;
    const messages = [];
    for (const m of raw) {
      const role = roleOf(m);
      if (!role) continue;
      const text = textOf(m.text) || textOf(m.content) || textOf(m.parts) || textOf(m.message);
      if (!text.trim()) continue;
      messages.push({ role, content: text.trim(), at: toMs(m.created_at ?? m.timestamp ?? m.create_time ?? m.time) });
    }
    if (!messages.length) continue;
    out.push({
      source, externalId: conv.uuid || conv.id || conv.conversation_id || `${source}-${toMs(conv.created_at) || messages[0].at}`,
      title: conv.name || conv.title || titleFrom(messages[0].content),
      createdAt: toMs(conv.created_at ?? conv.create_time) || messages[0].at || Date.now(),
      updatedAt: toMs(conv.updated_at ?? conv.update_time) || messages[messages.length - 1].at || Date.now(),
      messages,
    });
  }
  return out;
}

// Claude's saved memory: Markdown with bold section headings. Each sentence-sized
// statement becomes a memory, filed by its section.
const SECTION_CLUSTER = [
  [/work|career|job|professional/i, 'Projects'], [/project/i, 'Projects'], [/personal|about|identity|background|life/i, 'About me'],
  [/top of mind|current|focus|now|recent|plan|goal/i, 'Plans'], [/history|past|earlier/i, 'Reference notes'],
  [/prefer|style|communicat|how .* like/i, 'About me'], [/people|family|friend|relationship/i, 'People'],
];
function memoriesFromText(text, { source = null, cluster = null } = {}) {
  const out = [];
  let section = cluster;
  for (const rawLine of String(text || '').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    const head = line.match(/^(?:#{1,6}\s*|\*\*|__)(.+?)(?:\*\*|__)?:?$/);
    if (head && line.length < 70 && !/[.!?]$/.test(head[1])) {
      const name = head[1].replace(/\*\*|__/g, '').trim();
      section = SECTION_CLUSTER.find(([re]) => re.test(name))?.[1] || cluster || 'About me';
      continue;
    }
    const body = line.replace(/^([-*•]|\d+[.)])\s+/, '').replace(/\*\*|__/g, '').trim();
    // long paragraphs → sentences; short lines stay whole
    const parts = body.length > 260 ? body.match(/[^.!?]+[.!?]+(\s|$)|[^.!?]+$/g) || [body] : [body];
    for (const p of parts) {
      const t = p.trim();
      if (t.length >= 12 && t.length <= 400) out.push({ text: t, cluster: section || 'About me', source, kind: /prefer/i.test(t) ? 'preference' : 'fact' });
    }
  }
  return out;
}

function claudeMemories(obj, source = 'claude') {
  const out = [];
  const visit = (v, key = '', cluster = null) => {
    if (v == null) return;
    if (typeof v === 'string') {
      if (/memor/i.test(key) || cluster) out.push(...memoriesFromText(v, { source, cluster }));
      return;
    }
    if (Array.isArray(v)) {
      for (const item of v) {
        if (typeof item === 'string' && /memor/i.test(key)) out.push(...memoriesFromText(item, { source, cluster }));
        else if (item && typeof item === 'object') {
          const t = item.text ?? item.content ?? item.memory ?? item.value;
          if (typeof t === 'string' && /memor/i.test(key)) out.push(...memoriesFromText(t, { source, cluster: item.category || item.section || cluster }));
          else visit(item, key, cluster);
        }
      }
      return;
    }
    if (typeof v === 'object') {
      for (const [k, val] of Object.entries(v)) {
        if (/^(uuid|id|account|created|updated)/i.test(k)) continue;
        // project_memories: { <project uuid>: "text" } — file under Projects
        visit(val, /memor/i.test(k) ? k : key, /project/i.test(k) ? 'Projects' : cluster);
      }
    }
  };
  visit(obj);
  return out;
}

// Claude projects → notes (name, description, custom instructions, document names)
function claudeProjects(list) {
  const out = [];
  for (const p of list) {
    if (!p || typeof p !== 'object' || !(p.name || p.title)) continue;
    const docs = Array.isArray(p.docs) ? p.docs : Array.isArray(p.documents) ? p.documents : [];
    const parts = [];
    if (p.description) parts.push(String(p.description).trim());
    if (p.prompt_template || p.instructions) parts.push(`## Instructions\n${String(p.prompt_template || p.instructions).trim()}`);
    if (docs.length) parts.push(`## Files\n${docs.slice(0, 40).map((d) => `- ${d.filename || d.name || 'document'}`).join('\n')}`);
    if (!parts.length) continue;
    out.push({ title: `Claude project: ${p.name || p.title}`, body: parts.join('\n\n'), source: 'claude', externalId: p.uuid || p.id || p.name, createdAt: toMs(p.created_at) });
  }
  return out;
}

// ------------------------------------------------------------ Gemini (Google Takeout "My Activity")
// Takeout stores one entry per prompt/response; entries less than 45 minutes apart are
// regrouped into one conversation.
function groupGemini(turns) {
  turns.sort((a, b) => a.at - b.at);
  const sessions = [];
  let cur = null;
  for (const t of turns) {
    if (!cur || t.at - cur.last > 45 * 60 * 1000) { cur = { turns: [], last: t.at }; sessions.push(cur); }
    cur.turns.push(t);
    cur.last = t.at;
  }
  return sessions.map((s) => {
    const messages = [];
    for (const t of s.turns) {
      messages.push({ role: 'user', content: t.prompt, at: t.at });
      if (t.response) messages.push({ role: 'assistant', content: t.response, at: t.at + 1 });
    }
    return { source: 'gemini', externalId: `gemini-${s.turns[0].at}`, title: titleFrom(s.turns[0].prompt), createdAt: s.turns[0].at, updatedAt: s.last, messages };
  });
}

const PROMPT_VERB = /^(Prompted|Asked|Said|Prompt|Searched for|Queried)\s*:?\s+/i;

function parseGeminiJSON(list) {
  const turns = [];
  for (const e of list) {
    const isGemini = /gemini|bard/i.test(e.header || '') || (e.products || []).some((p) => /Gemini|Bard/i.test(p));
    if (!isGemini) continue;
    const title = decodeEntities(String(e.title || ''));
    if (!PROMPT_VERB.test(title)) continue;
    const response = (e.safeHtmlItem || []).map((x) => htmlToText(x.html)).join('\n\n').trim()
      || (e.subtitles || []).map((x) => x.name || '').join('\n').trim();
    turns.push({ prompt: title.replace(PROMPT_VERB, '').trim(), response, at: toMs(e.time) || Date.now() });
  }
  return groupGemini(turns);
}

// "Nov 14, 2026, 4:31:22 PM PST", "14 Nov 2026, 16:31:22 GMT", "2026-11-14 16:31:22", …
const DATE_LINE = /^(?:[A-Z][a-z]{2,9}\.? \d{1,2}, \d{4}|\d{1,2} [A-Z][a-z]{2,9}\.? \d{4}|\d{4}-\d{2}-\d{2})[, T]+\d{1,2}:\d{2}/;
function parseTakeoutDate(s) {
  const clean = s.replace(/[  ]/g, ' ').trim().replace(/GMT([+-]\d{1,2}):?(\d{2})?$/, (_, h, m = '00') => `GMT${h.length === 2 ? `${h[0]}0${h[1]}` : h}${m}`);
  let t = Date.parse(clean);
  if (Number.isNaN(t)) t = Date.parse(clean.replace(/\s+[A-Z]{2,5}$/, ''));
  return Number.isNaN(t) ? null : t;
}

function parseGeminiHTML(html) {
  const turns = [];
  const blocks = html.split(/<div class="outer-cell/i).slice(1);
  for (const block of blocks) {
    const header = htmlToText((block.match(/<p class="mdl-typography--title">([\s\S]*?)<\/p>/i) || [])[1] || '');
    if (!/gemini|bard/i.test(header) && !/Gemini Apps|Bard/i.test(block)) continue;
    // split on cell starts rather than matching </div>, so nested markup in a response survives
    const cells = block.split(/<div class="content-cell/i).slice(1).map((c) => c.slice(c.indexOf('>') + 1));
    for (let ci = 0; ci < Math.min(cells.length, 2); ci++) {
      const lines = htmlToText(cells[ci]).split('\n').map((l) => l.trim());
      const di = lines.findIndex((l) => DATE_LINE.test(l));
      if (di < 0) continue;
      const promptText = lines.slice(0, di).join('\n').trim();
      if (!PROMPT_VERB.test(promptText)) break;
      let response = lines.slice(di + 1).join('\n').trim();
      if (!response && cells[ci + 1]) response = htmlToText(cells[ci + 1]).replace(/^Products:[\s\S]*$/m, '').trim();
      turns.push({ prompt: promptText.replace(PROMPT_VERB, '').trim(), response, at: parseTakeoutDate(lines[di]) || Date.now() });
      break;
    }
  }
  return groupGemini(turns);
}

// ------------------------------------------------------------ detection
// The JSON array starting at `start`, found by matching brackets (strings respected).
function jsonArrayAt(text, start) {
  if (start < 0) return '';
  let depth = 0, inStr = false, esc = false;
  for (let i = start; i < text.length; i++) {
    const ch = text[i];
    if (inStr) {
      if (esc) esc = false;
      else if (ch === '\\') esc = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') inStr = true;
    else if (ch === '[' || ch === '{') depth++;
    else if (ch === ']' || ch === '}') { depth--; if (depth === 0) return text.slice(start, i + 1); }
  }
  return '';
}

function emptyResult() {
  return { conversations: [], memories: [], notes: [], manifest: null, seen: [] };
}

function parseJSONish(text) {
  try { return JSON.parse(text); } catch {}
  // JSONL: one object per line
  const lines = text.split(/\r?\n/).filter((l) => l.trim());
  if (lines.length > 1 && lines.every((l) => /^\s*[[{]/.test(l))) {
    try { return lines.map((l) => JSON.parse(l)); } catch {}
  }
  return undefined;
}

function parseFile(name, buf, out) {
  const base = path.basename(name);
  const text = buf.toString('utf8').replace(/^﻿/, '');
  const guess = sourceFromName(name);

  if (/\.html?$/i.test(name) || /^\s*<(!doctype|html)/i.test(text)) {
    if (/var\s+jsonData\s*=/.test(text)) {
      // ChatGPT's chat.html embeds the same data as conversations.json
      const raw = jsonArrayAt(text, text.indexOf('[', text.search(/var\s+jsonData\s*=/)));
      try {
        const convs = parseChatGPT(JSON.parse(raw));
        out.conversations.push(...convs);
        out.seen.push(`${base}: ${convs.length} ChatGPT chats`);
        return;
      } catch {}
    }
    if (/Gemini Apps|Bard/i.test(text) && /outer-cell/i.test(text)) {
      const convs = parseGeminiHTML(text);
      out.conversations.push(...convs);
      out.seen.push(`${base}: ${convs.length ? `Gemini activity (${convs.length} conversations)` : 'Gemini activity, but no prompts in it'}`);
      return;
    }
    out.seen.push(`${base}: a web page that isn't a chat export`);
    return;
  }

  if (/\.(md|txt)$/i.test(name)) {
    if (/memor/i.test(base)) {
      const mems = memoriesFromText(text, { source: guess || 'claude' });
      out.memories.push(...mems);
      out.seen.push(`${base}: ${mems.length} saved memories`);
    }
    return;
  }

  const json = parseJSONish(text);
  if (json === undefined) { if (/\.json/i.test(name)) out.seen.push(`${base}: not valid JSON (the file may be cut off)`); return; }

  // Claude's download list
  if (json && Array.isArray(json.data_files) && json.data_files.some((f) => f.export_url || f.filename)) {
    out.manifest = {
      created: toMs(json.created_at),
      files: json.data_files.map((f) => ({ filename: f.filename, category: f.category || '', url: f.export_url || null })).filter((f) => f.filename),
    };
    out.seen.push(`${base}: Claude's download list (${out.manifest.files.length} files)`);
    return;
  }

  const list = Array.isArray(json) ? json
    : Array.isArray(json?.conversations) ? json.conversations
      : Array.isArray(json?.chats) ? json.chats
        : Array.isArray(json?.projects) ? json.projects
          : Array.isArray(json?.items) ? json.items
            : null;
  const sample = (list || []).slice(0, 25).filter((x) => x && typeof x === 'object');

  if (sample.some((c) => c.mapping)) {
    const convs = parseChatGPT(list);
    out.conversations.push(...convs);
    out.seen.push(`${base}: ${convs.length} ChatGPT chats`);
    return;
  }
  if (sample.some((c) => Array.isArray(c.chat_messages) || Array.isArray(c.messages) || Array.isArray(c.turns))) {
    const src = sample.some((c) => Array.isArray(c.chat_messages)) ? 'claude' : guess || 'claude';
    const convs = parseChatList(list, src);
    out.conversations.push(...convs);
    out.seen.push(`${base}: ${convs.length} ${src === 'claude' ? 'Claude' : ''} chats`.replace('  ', ' '));
    return;
  }
  if (sample.some((c) => (c.header || c.products) && c.title)) {
    const convs = parseGeminiJSON(list);
    out.conversations.push(...convs);
    out.seen.push(`${base}: ${convs.length ? `Gemini activity (${convs.length} conversations)` : 'Google activity, but no Gemini prompts in it'}`);
    return;
  }
  if (sample.some((p) => 'prompt_template' in p || Array.isArray(p.docs)) || /project/i.test(base)) {
    const notes = claudeProjects(list || []);
    if (notes.length) { out.notes.push(...notes); out.seen.push(`${base}: ${notes.length} Claude projects`); return; }
  }
  if (/memor/i.test(base) || JSON.stringify(json).slice(0, 4000).match(/"[a-z_]*memor[a-z_]*"\s*:/i)) {
    const mems = claudeMemories(json, guess || 'claude');
    out.memories.push(...mems);
    out.seen.push(`${base}: ${mems.length ? `${mems.length} saved memories` : 'memory file, but it was empty'}`);
    return;
  }
  if (/user|account|metadata|profile/i.test(base)) { out.seen.push(`${base}: account details (skipped)`); return; }
  out.seen.push(`${base}: not a format Nexus knows`);
}

const READABLE = /\.(json|jsonl|ndjson|html?|md|txt)$/i;

/**
 * Parse an export file. Returns { conversations, memories, notes, manifest, seen }.
 * `seen` lists what was found in each file, so failures can say why.
 */
function parseExport(filePath) {
  const out = emptyResult();
  const buf = fs.readFileSync(filePath);
  if (buf.length >= 4 && buf.readUInt32LE(0) === 0x04034b50) {
    const zip = readZipEntries(buf);
    for (const e of zip.entries) {
      if (e.name.endsWith('/') || /__MACOSX|\/\._|^\._/.test(e.name) || !READABLE.test(e.name)) continue;
      try { parseFile(e.name, zip.read(e), out); } catch (err) { out.seen.push(`${path.basename(e.name)}: couldn't be read (${err.message})`); }
    }
    if (!out.seen.length) out.seen.push(`${path.basename(filePath)}: no chat, memory or project files inside`);
  } else {
    parseFile(path.basename(filePath), buf, out);
  }
  return out;
}

module.exports = { parseExport, parseFile, htmlToText, readZipEntries, memoriesFromText, parseGeminiHTML };
