// Agents working on this computer that Nexus didn't start: open Claude Code sessions and recent
// Codex ones. Read only: Nexus reads the files those tools keep and changes nothing.
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { claudeReq } = require('./drivers');
const { unwrap } = require('./policy');

const HOME = os.homedir();
const CC = path.join(HOME, '.claude');
const CODEX = path.join(HOME, '.codex', 'sessions');
const OWN = /nexus-chat|[\\/]Nexus[\\/]agents[\\/]/i; // Nexus's own chats and "Nexus only" tasks
const CODEX_LIVE_MS = 3 * 60 * 1000;
const TAIL = 3 * 1024 * 1024;

const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
const readJSON = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
const dirs = (d) => { try { return fs.readdirSync(d, { withFileTypes: true }); } catch { return []; } };
const short = (s, n = 70) => { const t = String(s || '').replace(/\s+/g, ' ').trim(); return t.length > n ? `${t.slice(0, n - 1)}…` : t; };

const where = new Map(); // Claude session id -> its transcript
function claudeFile(id) {
  if (!/^[\w-]+$/.test(id)) return null;
  if (where.has(id)) return where.get(id);
  for (const d of dirs(path.join(CC, 'projects'))) {
    const f = path.join(CC, 'projects', d.name, `${id}.jsonl`);
    if (d.isDirectory() && fs.existsSync(f)) { where.set(id, f); return f; }
  }
  return null;
}

/** The end of a file, from its first whole line. */
function tail(file, bytes = TAIL) {
  const fd = fs.openSync(file, 'r');
  try {
    const size = fs.fstatSync(fd).size;
    const n = Math.min(size, bytes);
    const buf = Buffer.alloc(n);
    fs.readSync(fd, buf, 0, n, size - n);
    const t = buf.toString('utf8');
    return n < size ? t.slice(t.indexOf('\n') + 1) : t;
  } finally { fs.closeSync(fd); }
}
const rows = (text) => text.split('\n').map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);

const heads = new Map(); // Codex file -> { id, cwd, title }
function codexHead(file) {
  if (heads.get(file)?.title) return heads.get(file);
  const h = { id: null, cwd: null, title: null };
  let text = '';
  try { const fd = fs.openSync(file, 'r'); const b = Buffer.alloc(400000); const n = fs.readSync(fd, b, 0, b.length, 0); fs.closeSync(fd); text = b.toString('utf8', 0, n); } catch {}
  for (const j of rows(text)) {
    const p = j.payload || {};
    if (j.type === 'session_meta') { h.id = p.id; h.cwd = p.cwd; }
    if (!h.title && j.type === 'event_msg' && p.type === 'user_message') h.title = short(String(p.message || '').split('## My request for Codex:').pop());
    if (!h.title && j.type === 'response_item' && p.role === 'user') {
      const t = (p.content || []).map((c) => c.text || '').join(' ').split('## My request for Codex:').pop().trim();
      if (t && !/^(<|# AGENTS)/.test(t)) h.title = short(t);
    }
  }
  heads.set(file, h);
  return h;
}

/** Sessions open now. `mine` holds the ids of runs Nexus started. */
function outside(mine = new Set()) {
  const out = [];
  for (const d of dirs(path.join(CC, 'sessions'))) {
    if (!d.name.endsWith('.json')) continue;
    const s = readJSON(path.join(CC, 'sessions', d.name));
    if (!s?.sessionId || !s.pid || mine.has(s.sessionId) || OWN.test(s.cwd || '') || !alive(s.pid)) continue;
    out.push({ id: `cc:${s.sessionId}`, tool: 'Claude Code', provider: 'claude', title: short(s.name) || path.basename(s.cwd || '') || 'Claude Code', folder: s.cwd || '', since: s.startedAt || null, working: s.status === 'busy', waiting: /wait|attention|permission/i.test(s.status || '') });
  }
  const now = Date.now();
  for (let i = 0; i < 2; i++) { // sessions are filed by the day they started
    const day = new Date(now - i * 864e5);
    const dir = path.join(CODEX, String(day.getFullYear()), String(day.getMonth() + 1).padStart(2, '0'), String(day.getDate()).padStart(2, '0'));
    for (const d of dirs(dir)) {
      if (!d.name.endsWith('.jsonl')) continue;
      const f = path.join(dir, d.name);
      let st;
      try { st = fs.statSync(f); } catch { continue; }
      if (now - st.mtimeMs > CODEX_LIVE_MS) continue;
      const h = codexHead(f);
      if (!h.id || mine.has(h.id) || OWN.test(h.cwd || '')) continue;
      where.set(`cx:${h.id}`, f);
      out.push({ id: `cx:${h.id}`, tool: 'Codex', provider: 'openai', title: h.title || 'Codex', folder: h.cwd || '', since: st.birthtimeMs, working: now - st.mtimeMs < 30000, waiting: false });
    }
  }
  return out.sort((a, b) => Number(b.working) - Number(a.working) || (b.since || 0) - (a.since || 0));
}

/** The recent steps and files of one outside session. */
function outsideSteps(id) {
  const steps = [];
  const files = {};
  const byId = new Map();
  const push = (s) => { steps.push(s); if (s.id) byId.set(s.id, s); };
  if (id.startsWith('cc:')) {
    const f = claudeFile(id.slice(3));
    if (!f) return { steps, files };
    for (const j of rows(tail(f))) {
      if (j.isSidechain || j.isMeta || (j.type !== 'assistant' && j.type !== 'user')) continue;
      const at = Date.parse(j.timestamp) || null;
      const c = j.message?.content;
      if (j.type === 'user' && typeof c === 'string' && !/^\s*</.test(c)) push({ kind: 'you', at, status: 'done', text: c.slice(0, 2000) });
      for (const b of Array.isArray(c) ? c : []) {
        if (b.type === 'text' && b.text?.trim() && !/^\s*</.test(b.text)) push({ kind: j.type === 'user' ? 'you' : 'said', at, status: 'done', text: b.text.slice(0, 6000) });
        if (b.type === 'tool_use' && b.name !== 'ToolSearch') push({ id: b.id, at, status: 'running', ...claudeReq(b.name, b.input) });
        if (b.type === 'tool_result' && byId.has(b.tool_use_id)) byId.get(b.tool_use_id).status = b.is_error ? 'failed' : 'done';
      }
    }
  } else if (id.startsWith('cx:')) {
    const f = where.get(id);
    if (!f) return { steps, files };
    for (const j of rows(tail(f))) {
      const p = j.payload || {};
      const at = Date.parse(j.timestamp) || null;
      if (j.type !== 'response_item') continue;
      if (p.type === 'message' && p.role === 'assistant') push({ kind: 'said', at, status: 'done', text: (p.content || []).map((x) => x.text || '').join('\n').slice(0, 6000) });
      if (/^(custom_tool|function|local_shell)_call$/.test(p.type)) {
        let a = p.arguments ?? p.input ?? p.action;
        try { a = typeof a === 'string' ? JSON.parse(a) : a; } catch {}
        const cmd = Array.isArray(a?.command) ? a.command.join(' ') : a?.command || a?.cmd;
        push({ id: p.call_id, at, status: 'running', kind: cmd ? 'command' : 'other', tool: p.name, command: cmd ? short(unwrap(cmd), 300) : undefined });
      }
      if (/_call_output$/.test(p.type || '') && byId.has(p.call_id)) byId.get(p.call_id).status = 'done';
    }
  }
  for (const s of steps) for (const p of s.paths || []) {
    if (p === '.' || (s.kind !== 'read' && s.kind !== 'edit')) continue;
    if (s.kind === 'edit') files[p] = { how: 'edited', at: s.at }; else files[p] ||= { how: 'read', at: s.at };
  }
  return { steps: steps.slice(-250), files };
}

module.exports = { outside, outsideSteps };
