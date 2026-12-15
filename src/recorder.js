// Record Live: brings in the AI sessions already on this computer (Claude Code and Codex keep
// every conversation as a .jsonl file) and keeps bringing in new ones as you work. It reads
// those files only; nothing is sent anywhere, and recording uses no AI at all.
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');

const HOME = os.homedir();
const SANDBOX_HINT = /nexus-chat/i; // Nexus's own subscription chats run there; never record those
const MAX_MSG = 8000;
const MAX_FILE = 60 * 1024 * 1024;

const clip = (s) => (s.length > MAX_MSG ? `${s.slice(0, MAX_MSG)}\n\n[…shortened]` : s);
const firstLine = (s, n = 64) => {
  const t = String(s || '').replace(/\s+/g, ' ').trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};

// ---------------------------------------------------------------- Claude Code
// ~/.claude/projects/<project>/<session>.jsonl — one JSON object per line.
const CC_SKIP = /^\s*<([\w-]+-command|command-name|command-message|command-args|local-command-stdout|local-command-stderr|bash-input|bash-stdout|bash-stderr|user-prompt-submit-hook|task-notification)\b|^\s*Caveat: The messages below were generated/;

function parseClaudeCode(text) {
  let sessionId = null, cwd = null, customTitle = null, aiTitle = null;
  const msgs = [];
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    let j;
    try { j = JSON.parse(line); } catch { continue; }
    if (j.type === 'custom-title' && j.customTitle) customTitle = j.customTitle;
    if (j.type === 'ai-title' && j.aiTitle) aiTitle = j.aiTitle;
    if (j.type === 'summary' && j.summary && !aiTitle) aiTitle = j.summary;
    if (j.type !== 'user' && j.type !== 'assistant') continue;
    if (j.isSidechain || j.isMeta) continue;
    sessionId = sessionId || j.sessionId;
    cwd = cwd || j.cwd;
    const c = j.message?.content;
    let t = typeof c === 'string' ? c : Array.isArray(c) ? c.filter((x) => x?.type === 'text').map((x) => x.text).join('\n') : '';
    if (!t || !t.trim()) continue;
    if (j.type === 'user') {
      if (CC_SKIP.test(t)) continue;
      t = t.replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, '').trim();
      if (!t) continue;
    }
    const at = Date.parse(j.timestamp) || null;
    const prev = msgs[msgs.length - 1];
    if (prev && prev.role === 'assistant' && j.type === 'assistant') { prev.content = clip(`${prev.content}\n\n${t.trim()}`); prev.at = at || prev.at; continue; }
    msgs.push({ role: j.type, content: clip(t.trim()), at });
  }
  if (cwd && SANDBOX_HINT.test(cwd)) return null;
  const firstUser = msgs.find((m) => m.role === 'user');
  if (!firstUser || msgs.length < 2) return null;
  return {
    externalId: sessionId,
    title: firstLine(customTitle || aiTitle || firstUser.content),
    cwd, messages: msgs,
    createdAt: msgs[0].at || null, updatedAt: msgs[msgs.length - 1].at || null,
  };
}

// ---------------------------------------------------------------- Codex
// ~/.codex/sessions/YYYY/MM/DD/rollout-*.jsonl — session_meta, then response items.
const CODEX_SKIP = /^\s*(<environment_context>|<user_instructions>|<permissions instructions>|<INSTRUCTIONS>|# AGENTS\.md instructions|<turn_aborted>)/;
// blocks Codex adds to the user's turn (plugin hints, delegation notes…), stripped before keeping the rest
const CODEX_INJECTED = /^\s*<(recommended_plugins|realtime_delegation|external_codex_apps_open_page|send_user_message_question_reply|environment_context|user_instructions|turn_aborted)\b[^>]*>[\s\S]*?<\/\1>\s*/;

function parseCodex(text) {
  let id = null, cwd = null;
  const msgs = [];
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    let j;
    try { j = JSON.parse(line); } catch { continue; }
    const p = j.payload || {};
    if (j.type === 'session_meta') { id = p.id || p.session_id || id; cwd = p.cwd || cwd; continue; }
    if (j.type !== 'response_item' || p.type !== 'message') continue;
    if (p.role !== 'user' && p.role !== 'assistant') continue;
    let t = (Array.isArray(p.content) ? p.content : []).map((c) => c?.text || '').join('\n').trim();
    if (!t) continue;
    if (p.role === 'user') {
      if (t.includes('## My request for Codex:')) t = t.split('## My request for Codex:').pop().trim();
      else if (CODEX_SKIP.test(t)) continue;
      for (let k = 0; k < 6 && CODEX_INJECTED.test(t); k++) t = t.replace(CODEX_INJECTED, '');
      t = t.replace(/<image\b[^>]*>(\s*<\/image>)?/g, '[image]').trim();
      if (!t || /^<[\w-]+[\s>]/.test(t) && !/[.?!]\s/.test(t.replace(/<[^>]+>/g, ''))) continue;
    }
    const at = Date.parse(j.timestamp) || null;
    const prev = msgs[msgs.length - 1];
    if (prev && prev.role === 'assistant' && p.role === 'assistant') { prev.content = clip(`${prev.content}\n\n${t}`); prev.at = at || prev.at; continue; }
    msgs.push({ role: p.role, content: clip(t), at });
  }
  if (cwd && SANDBOX_HINT.test(cwd)) return null;
  const firstUser = msgs.find((m) => m.role === 'user');
  if (!firstUser || msgs.length < 2) return null;
  return {
    externalId: id, title: firstLine(firstUser.content), cwd, messages: msgs,
    createdAt: msgs[0].at || null, updatedAt: msgs[msgs.length - 1].at || null,
  };
}

// ---------------------------------------------------------------- finding session files
function walk(dir, depth, test, out = []) {
  let list = [];
  try { list = fs.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const d of list) {
    const p = path.join(dir, d.name);
    if (d.isDirectory()) { if (depth > 0) walk(p, depth - 1, test, out); } else if (test(d.name)) out.push(p);
  }
  return out;
}

const SOURCES = {
  'claude-code': {
    label: 'Claude Code', provider: 'claude',
    root: path.join(HOME, '.claude', 'projects'),
    files: (root) => walk(root, 1, (n) => n.endsWith('.jsonl')),
    parse: parseClaudeCode,
  },
  codex: {
    label: 'Codex', provider: 'openai',
    root: path.join(HOME, '.codex', 'sessions'),
    files: (root) => walk(root, 4, (n) => n.startsWith('rollout-') && n.endsWith('.jsonl')),
    parse: parseCodex,
  },
};

function available() {
  return Object.entries(SOURCES).map(([id, s]) => {
    let count = 0;
    try { count = fs.existsSync(s.root) ? s.files(s.root).length : 0; } catch {}
    return { id, label: s.label, root: s.root, found: count };
  });
}

/**
 * One pass over the enabled sources. `seen` maps file path -> { size, mtime, chatId } so only new
 * or grown files are read. `upsert(source, conversation)` stores one and returns 'added' | 'updated' | 'same'.
 * `skip(id, cwd)` says which sessions to leave out (the tasks you gave agents inside Nexus).
 */
async function scan({ sources, seen, upsert, skip = () => false }) {
  const tally = { added: 0, updated: 0, bySource: {} };
  for (const [id, src] of Object.entries(SOURCES)) {
    if (!sources[id] || !fs.existsSync(src.root)) continue;
    for (const file of src.files(src.root)) {
      let st;
      try { st = fs.statSync(file); } catch { continue; }
      const prev = seen[file];
      if (prev && prev.size === st.size && prev.mtime === st.mtimeMs) continue;
      if (st.size > MAX_FILE) { seen[file] = { size: st.size, mtime: st.mtimeMs, skipped: 'too large' }; continue; }
      let conv = null;
      try { conv = src.parse(await fs.promises.readFile(file, 'utf8')); } catch {}
      seen[file] = { size: st.size, mtime: st.mtimeMs };
      await new Promise((r) => setImmediate(r)); // stay responsive while catching up
      if (!conv) continue;
      conv.externalId = conv.externalId || path.basename(file, '.jsonl');
      if (skip(conv.externalId, conv.cwd)) continue;
      conv.createdAt = conv.createdAt || st.birthtimeMs || st.mtimeMs;
      conv.updatedAt = conv.updatedAt || st.mtimeMs;
      const r = upsert(id, src, conv);
      if (r === 'added' || r === 'updated') {
        tally[r] += 1;
        tally.bySource[src.label] = (tally.bySource[src.label] || 0) + 1;
      }
    }
  }
  return tally;
}

module.exports = { SOURCES, available, scan, parseClaudeCode, parseCodex };
