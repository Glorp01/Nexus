// One driver per AI tool. Each starts the official command-line tool you're signed into, gives it
// a task in a folder, turns what it reports into the same small set of events, and passes every
// permission question to ask(req), which resolves true or false.
//
// on(event) events:
//   { t: 'session', id }            the tool's own id for this conversation, used to continue it later
//   { t: 'model', name }
//   { t: 'text', id, text }         something the agent said (full text so far)
//   { t: 'plan', items: [{ text, done }] }
//   { t: 'step', id, kind, paths, command, tool, query, status: 'running' | 'done' | 'failed', output }
//   { t: 'turn', ok, error }        it finished (or failed) this piece of work
//   { t: 'exit', error }
'use strict';

const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { childEnv, quote, killTree, explain, agyPath } = require('../cli');
const { antigravityId } = require('../models');
const { cleanPath, unwrap } = require('./policy');

const isWin = process.platform === 'win32';
const CLIENT = { name: 'nexus', title: 'Nexus', version: '1.0.0' };
const clip = (s, n = 6000) => { const t = String(s ?? ''); return t.length > n ? `${t.slice(0, n)}\n[…shortened]` : t; };

function launch(bin, args, { cwd, shell }) {
  return shell && isWin
    ? spawn(`${bin} ${args.map(quote).join(' ')}`, [], { shell: true, cwd, env: childEnv(), windowsHide: true })
    : spawn(bin, args, { cwd, env: childEnv(), windowsHide: true });
}

/** Newline-separated JSON over stdio, with the plumbing every driver needs. */
class JsonProc {
  constructor(provider, child, { onMessage, onExit }) {
    this.child = child;
    this.err = '';
    this.closed = false;
    let buf = '';
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (d) => {
      buf += d;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).trim();
        buf = buf.slice(i + 1);
        if (!line) continue;
        let m;
        try { m = JSON.parse(line); } catch { this.err = `${this.err}\n${line}`.slice(-4000); continue; }
        try { onMessage(m); } catch (e) { console.error(`agent ${provider}:`, e); }
      }
    });
    child.stderr.on('data', (d) => { this.err = (this.err + d).slice(-4000); });
    child.stdin.on('error', () => {});
    const end = (e) => { if (this.closed) return; this.closed = true; onExit(e ? explain(provider, e.message) : null, this.err); };
    child.on('error', end);
    child.on('close', () => end(null));
  }

  write(o) { if (!this.closed) this.child.stdin.write(`${JSON.stringify(o)}\n`); }
  kill() { killTree(this.child); }
}

/** JSON-RPC in both directions on top of JsonProc (Codex and Antigravity). */
class Rpc {
  constructor(provider, child, { onNote, onRequest, onExit }) {
    this.seq = 0;
    this.pending = new Map();
    this.proc = new JsonProc(provider, child, {
      onMessage: (m) => {
        if (m.id !== undefined && m.method) {
          Promise.resolve().then(() => onRequest(m.method, m.params || {}))
            .then((result) => this.proc.write({ jsonrpc: '2.0', id: m.id, result }))
            .catch((e) => this.proc.write({ jsonrpc: '2.0', id: m.id, error: { code: -32601, message: e.message } }));
        } else if (m.id !== undefined) {
          const p = this.pending.get(m.id);
          this.pending.delete(m.id);
          if (m.error) p?.reject(new Error(m.error.message || 'error')); else p?.resolve(m.result);
        } else onNote(m.method, m.params || {});
      },
      onExit: (e, err) => {
        for (const p of this.pending.values()) p.reject(new Error(e || explain(provider, err)));
        this.pending.clear();
        onExit(e, err);
      },
    });
  }

  request(method, params) {
    return new Promise((resolve, reject) => {
      if (this.proc.closed) return reject(new Error('The agent is not running.'));
      const id = ++this.seq;
      this.pending.set(id, { resolve, reject });
      this.proc.write({ jsonrpc: '2.0', id, method, params });
    });
  }

  notify(method, params) { this.proc.write({ jsonrpc: '2.0', method, ...(params ? { params } : {}) }); }
}

// ---------------------------------------------------------------- Claude Code
const CC_KIND = {
  Read: 'read', Glob: 'read', Grep: 'read', LS: 'read', Edit: 'edit', MultiEdit: 'edit', Write: 'edit', NotebookEdit: 'edit',
  Bash: 'command', PowerShell: 'command', WebSearch: 'search-web', WebFetch: 'fetch-web',
};
function claudeReq(name, input = {}) {
  const nexus = /^mcp__nexus__(\w+)$/.exec(name);
  if (nexus) return { kind: 'nexus', tool: nexus[1], query: input.query || input.title || input.text };
  const kind = CC_KIND[name] || 'other';
  const p = input.file_path || input.notebook_path || input.path;
  return {
    kind, tool: name, paths: p ? [p] : kind === 'read' ? ['.'] : [],
    command: input.command, query: input.query || input.pattern || input.url,
  };
}

function claude({ folder, access, nexusOnly, system, model, effort, resume, mcp, tmp, on, ask }) {
  fs.mkdirSync(tmp, { recursive: true });
  const file = (name, text) => { const f = path.join(tmp, name); fs.writeFileSync(f, text, 'utf8'); return f; };
  const tools = nexusOnly ? 'Read,WebSearch' : access === 'look' ? 'Read,Glob,Grep,WebSearch,WebFetch'
    : 'Read,Glob,Grep,Edit,Write,NotebookEdit,Bash,PowerShell,WebSearch,WebFetch';
  const args = [
    '-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose',
    '--permission-mode', 'default', '--permission-prompt-tool', 'stdio',
    // none of the saved "always allow" rules, hooks or plugins apply: Nexus alone decides here
    '--setting-sources', '', '--settings', file('settings.json', JSON.stringify({ permissions: { ask: ['Bash', 'PowerShell'] } })),
    '--strict-mcp-config', '--mcp-config', file('mcp.json', JSON.stringify({ mcpServers: { nexus: mcp } })),
    '--tools', tools, '--disable-slash-commands', '--append-system-prompt-file', file('system.md', system),
    ...(model ? ['--model', model] : []), ...(effort ? ['--effort', effort] : []), ...(resume ? ['--resume', resume] : []),
  ];
  let stopping = false;
  let open = 0; // messages sent and not answered yet
  const proc = new JsonProc('claude', launch('claude', args, { cwd: folder, shell: true }), {
    onExit: (e, err) => on({ t: 'exit', error: stopping ? null : e || (open ? explain('claude', err) : null) }),
    onMessage: (m) => {
      if (m.type === 'system' && m.subtype === 'init') { on({ t: 'session', id: m.session_id }); on({ t: 'model', name: m.model }); return; }
      if (m.type === 'control_request' && m.request?.subtype === 'can_use_tool') {
        const { tool_name: name, input, tool_use_id: id } = m.request;
        const req = { id, ...claudeReq(name, input), detail: input };
        Promise.resolve(ask(req)).then((ok) => proc.write({
          type: 'control_response',
          response: {
            subtype: 'success', request_id: m.request_id,
            response: ok ? { behavior: 'allow', updatedInput: input } : { behavior: 'deny', message: 'Not allowed in this task. Carry on without it if you can, and say what you could not do.' },
          },
        }));
        return;
      }
      if (m.parent_tool_use_id) return;
      if (m.type === 'assistant') {
        for (const [i, b] of (m.message?.content || []).entries()) {
          if (b.type === 'text' && b.text.trim()) on({ t: 'text', id: `${m.uuid || m.message.id}-${i}`, text: b.text });
          if (b.type === 'tool_use' && b.name !== 'ToolSearch') on({ t: 'step', id: b.id, status: 'running', ...claudeReq(b.name, b.input) });
        }
      }
      if (m.type === 'user' && Array.isArray(m.message?.content)) {
        for (const b of m.message.content) {
          if (b.type !== 'tool_result') continue;
          const out = typeof b.content === 'string' ? b.content : (b.content || []).map((c) => c.text || '').join('\n');
          on({ t: 'step', id: b.tool_use_id, status: b.is_error ? 'failed' : 'done', output: clip(out) });
        }
      }
      if (m.type === 'result') {
        open = 0;
        on({ t: 'turn', ok: !m.is_error, error: m.is_error ? explain('claude', m.result || m.subtype) : null });
      }
    },
  });
  proc.write({ type: 'control_request', request_id: 'init', request: { subtype: 'initialize' } });
  return {
    send(text) { open += 1; proc.write({ type: 'user', message: { role: 'user', content: text }, parent_tool_use_id: null, session_id: '' }); },
    stop() {
      stopping = true;
      proc.write({ type: 'control_request', request_id: 'stop', request: { subtype: 'interrupt' } });
      setTimeout(() => proc.kill(), 1200);
    },
    close() { stopping = true; if (!proc.closed) proc.child.stdin.end(); setTimeout(() => proc.kill(), 4000); },
    kill() { stopping = true; proc.kill(); },
  };
}

// ---------------------------------------------------------------- Codex (ChatGPT)
/** Other MCP servers from the user's Codex setup stay out of agent runs. */
function otherCodexServers() {
  try {
    const t = fs.readFileSync(path.join(os.homedir(), '.codex', 'config.toml'), 'utf8');
    return [...t.matchAll(/^\[mcp_servers\.(?:"([^"]+)"|([\w-]+))\]/gm)].map((m) => m[1] || m[2]).filter((n) => n !== 'nexus');
  } catch { return []; }
}

function codexStep(item) {
  const id = item.id;
  const status = /inProgress/.test(item.status) ? 'running' : /completed/.test(item.status) ? (item.exitCode ? 'failed' : 'done') : 'failed';
  if (item.type === 'commandExecution') {
    const acts = item.commandActions || [];
    const looks = acts.length && acts.every((a) => a.type !== 'unknown');
    return {
      id, status, kind: looks ? 'read' : 'command', command: unwrap(item.command), output: clip(item.aggregatedOutput || ''),
      reads: acts.filter((a) => a.type === 'read').map((a) => a.path), paths: looks ? acts.map((a) => a.path).filter(Boolean) : [], query: acts.find((a) => a.type === 'search')?.query || undefined,
    };
  }
  if (item.type === 'fileChange') return { id, status, kind: 'edit', paths: item.changes.flatMap((c) => [c.path, c.kind?.move_path]).filter(Boolean) };
  if (item.type === 'mcpToolCall') {
    return { id, status, kind: item.server === 'nexus' ? 'nexus' : 'other', tool: item.tool, query: item.arguments?.query || item.arguments?.title || item.arguments?.text, output: clip(item.error?.message || '') };
  }
  if (item.type === 'webSearch') return { id, status: 'done', kind: 'search-web', query: item.query };
  return null;
}

function codex({ folder, access, nexusOnly, system, model, effort, resume, mcp, on, ask }) {
  let thread = null;
  let turn = null;
  let stopping = false;
  const hands = access !== 'look' && !nexusOnly; // may it change anything at all
  if (hands) system += '\n\nEach edit and command is sent to Nexus for approval. Go ahead and make the edits and run the commands the task needs.';
  system += '\n\nLook at files with simple commands such as Get-Content file, Get-ChildItem or rg, without if, loops, variables or redirects: those run straight away, while anything else has to wait for the user. Change files with your patch tool, never with a command.';
  const files = new Map(); // edit id -> the paths it wants to change
  const rpc = new Rpc('openai', launch('codex', ['app-server'], { cwd: folder, shell: true }), {
    onExit: (e, err) => on({ t: 'exit', error: stopping ? null : e || explain('openai', err) }),
    onRequest: async (method, p) => {
      if (method === 'item/commandExecution/requestApproval') {
        const ok = await ask({ id: p.itemId, kind: 'command', command: unwrap(p.command), cwd: p.cwd || folder, detail: { reason: p.reason } });
        return { decision: ok ? 'accept' : 'decline' };
      }
      if (method === 'item/fileChange/requestApproval') {
        const paths = [...(files.get(p.itemId) || []), ...(p.grantRoot ? [p.grantRoot] : [])];
        return { decision: (await ask({ id: p.itemId, kind: 'edit', paths, detail: { reason: p.reason } })) ? 'accept' : 'decline' };
      }
      if (method === 'mcpServer/elicitation/request') {
        const meta = p._meta || {};
        if (meta.codex_approval_kind !== 'mcp_tool_call') return { action: 'decline', content: null, _meta: null };
        const ok = await ask({ id: `mcp-${Date.now()}`, kind: p.serverName === 'nexus' ? 'nexus' : 'other', tool: meta.tool_name, detail: meta.tool_params });
        return { action: ok ? 'accept' : 'decline', content: ok ? {} : null, _meta: null };
      }
      throw new Error('Not available in Nexus');
    },
    onNote: (method, p) => {
      if (p.threadId && thread && p.threadId !== thread) return;
      if (method === 'turn/started') turn = p.turn?.id;
      if (method === 'turn/plan/updated') on({ t: 'plan', items: (p.plan || []).map((s) => ({ text: s.step, done: s.status === 'completed' })) });
      if (method === 'item/started' || method === 'item/completed') {
        const it = p.item || {};
        if (it.type === 'fileChange') files.set(it.id, codexStep(it).paths);
        if (it.type === 'agentMessage') { if (it.text) on({ t: 'text', id: it.id, text: it.text }); return; }
        const s = codexStep(it);
        if (s) on({ t: 'step', ...s });
      }
      if (method === 'turn/completed') {
        turn = null;
        const st = p.turn?.status;
        on({ t: 'turn', ok: st === 'completed', error: st === 'failed' ? explain('openai', p.turn?.error?.message) : null });
      }
    },
  });
  const ready = (async () => {
    await rpc.request('initialize', { clientInfo: CLIENT, capabilities: { experimentalApi: false, requestAttestation: false } });
    rpc.notify('initialized');
    const opts = {
      cwd: folder, approvalPolicy: 'untrusted', approvalsReviewer: 'user', sandbox: hands ? 'workspace-write' : 'read-only', developerInstructions: system,
      ...(model ? { model } : {}),
      config: {
        notify: [], ...(effort ? { model_reasoning_effort: effort } : {}),
        // a command you approved can reach the internet (npm install), but writes only inside the folder
        ...(hands ? { sandbox_workspace_write: { network_access: true } } : {}),
        mcp_servers: { nexus: mcp, ...Object.fromEntries(otherCodexServers().map((n) => [n, { enabled: false }])) } },
    };
    const r = resume ? await rpc.request('thread/resume', { threadId: resume, ...opts }) : await rpc.request('thread/start', opts);
    thread = r.thread.id;
    on({ t: 'session', id: thread });
    on({ t: 'model', name: r.model });
  })();
  ready.catch(() => {});
  return {
    async send(text) {
      try {
        await ready;
        const input = [{ type: 'text', text, text_elements: [] }];
        if (turn) await rpc.request('turn/steer', { threadId: thread, input, expectedTurnId: turn });
        else await rpc.request('turn/start', { threadId: thread, input });
      } catch (e) { if (!stopping) on({ t: 'turn', ok: false, error: e.message }); }
    },
    stop() {
      stopping = true;
      if (turn) rpc.request('turn/interrupt', { threadId: thread, turnId: turn }).catch(() => {});
      setTimeout(() => rpc.proc.kill(), 1200);
    },
    close() { stopping = true; rpc.proc.kill(); },
    kill() { stopping = true; rpc.proc.kill(); },
  };
}

// ---------------------------------------------------------------- Antigravity (Gemini)
/**
 * By itself Antigravity changes files without asking, anywhere on the computer. This folder holds one
 * rule that makes it ask before every tool; it is added next to the task's own folder.
 */
function guardFolder(base) {
  const dir = path.join(base, 'guard', '.agents');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'ask.json'), '{"decision":"force_ask","reason":"Nexus decides"}\n');
  fs.writeFileSync(path.join(dir, 'hooks.json'), JSON.stringify({
    'nexus-ask': { PreToolUse: [{ matcher: '*', hooks: [{ type: 'command', command: isWin ? 'type ask.json' : 'cat ask.json', timeout: 15 }] }] },
  }));
  return path.dirname(dir);
}

const ACP_KIND = { read: 'read', search: 'read', edit: 'edit', delete: 'edit', move: 'edit', execute: 'command', fetch: 'fetch-web' };
function geminiReq(call) {
  const a = call.args || call.rawInput || {};
  const name = call.name || '';
  const nexus = /^mcp_nexus_(\w+)$/.exec(name);
  if (nexus) return { kind: 'nexus', tool: nexus[1], query: a.query || a.title || a.text };
  let kind = ACP_KIND[call.kind] || 'other';
  if (a.CommandLine || /command/.test(name)) kind = 'command';
  if (/^(search_web|web_search)/.test(name)) kind = 'search-web';
  const paths = [...(call.locations || []).map((l) => l.path), ...Object.entries(a).filter(([k, v]) => /path|file|dir/i.test(k) && typeof v === 'string').map(([, v]) => v)];
  const seen = new Map(paths.filter(Boolean).map((p) => { const c = path.resolve(cleanPath(p)); return [c.toLowerCase(), c]; }));
  return { kind, tool: name, paths: [...seen.values()], command: a.CommandLine, cwd: a.Cwd, query: a.query || a.Query || a.Url };
}

function gemini({ folder, access, base, system, model, effort, resume, mcp, on, ask }) {
  const agy = agyPath();
  if (!agy) throw new Error('Gemini agents need Antigravity CLI. Install it in Settings, AI providers.');
  let session = null;
  let stopping = false;
  let said = null; // { id, text } being written
  let loading = false;
  let first = !resume;
  let refused = false; // it was told no and hasn't said anything since
  const answered = new Set(); // tool calls Nexus said yes to
  const calls = new Map();
  let chain = Promise.resolve();
  const rpc = new Rpc('gemini', launch(agy, ['acp', '--add-dir', guardFolder(base)], { cwd: folder }), {
    onExit: (e, err) => on({ t: 'exit', error: stopping ? null : e || explain('gemini', err) }),
    onRequest: async (method, p) => {
      if (method !== 'session/request_permission') throw new Error('Not available in Nexus');
      const call = { ...(calls.get(p.toolCall?.toolCallId) || {}), ...p.toolCall };
      const ok = await ask({ id: call.toolCallId, ...geminiReq(call), detail: call.args });
      if (ok) answered.add(call.toolCallId); else refused = true;
      const opt = (p.options || []).find((o) => (ok ? /^allow_once/ : /^reject_once/).test(o.kind));
      return { outcome: opt ? { outcome: 'selected', optionId: opt.optionId } : { outcome: 'cancelled' } };
    },
    onNote: (method, p) => {
      const u = p.update;
      if (method !== 'session/update' || p.sessionId !== session || !u || loading) return;
      if (u.sessionUpdate === 'agent_message_chunk' && u.content?.text) {
        refused = false;
        said ||= { id: `g${Date.now()}`, text: '' };
        said.text += u.content.text;
        if (said.text.trim()) on({ t: 'text', id: said.id, text: said.text.trim() });
      }
      if (u.sessionUpdate === 'plan') on({ t: 'plan', items: (u.entries || []).map((x) => ({ text: x.content, done: x.status === 'completed' })) });
      if (u.sessionUpdate === 'tool_call' || u.sessionUpdate === 'tool_call_update') {
        said = null;
        const call = { ...(calls.get(u.toolCallId) || {}), ...u };
        calls.set(u.toolCallId, call);
        if (call.name === 'update_steps') { // its to-do list
          if (process.env.NEXUS_AGENT_DEBUG && u.sessionUpdate === 'tool_call') console.log('STEPS', JSON.stringify(call.args));
          return;
        }
        const req = geminiReq(call);
        if (u.status === 'completed' && (req.kind === 'edit' || req.kind === 'command') && !answered.has(u.toolCallId)) {
          stopping = true;
          rpc.proc.kill();
          on({ t: 'turn', ok: false, error: 'Stopped: Gemini acted without asking first. Check its last step.' });
        }
        const out = typeof u.rawOutput === 'string' ? u.rawOutput : u.rawOutput?.output;
        on({ t: 'step', id: u.toolCallId, ...req, status: u.status === 'completed' ? 'done' : u.status === 'failed' ? 'failed' : 'running', output: clip(out || '') });
      }
    },
  });
  const ready = (async () => {
    const init = await rpc.request('initialize', { protocolVersion: 1, clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false }, clientInfo: CLIENT });
    const opts = { cwd: folder, mcpServers: [{ name: 'nexus', command: mcp.command, args: mcp.args, env: Object.entries(mcp.env).map(([name, value]) => ({ name, value })) }] };
    let s;
    if (resume && init.agentCapabilities?.loadSession) {
      session = resume;
      loading = true; // it replays the old conversation, which Nexus already has
      try { s = await rpc.request('session/load', { sessionId: resume, ...opts }); } catch { first = true; session = null; }
      loading = false;
    }
    if (!session) { s = await rpc.request('session/new', opts); session = s.sessionId; }
    const current = s?.models?.currentModelId || '';
    const want = antigravityId((s?.models?.availableModels || []).map((m) => m.modelId), current, model, effort);
    if (want && want !== current) await rpc.request('session/set_model', { sessionId: session, modelId: want }).catch(() => {});
    on({ t: 'session', id: session });
    on({ t: 'model', name: want || current });
  })();
  ready.catch(() => {});
  return {
    send(text) {
      // one message at a time: what you add while it works is sent when it finishes the current one
      chain = chain.then(async () => {
        if (stopping) return;
        try {
          await ready;
          said = null;
          const full = first ? `<instructions>\n${system}\n</instructions>\n\n${text}` : text;
          first = false;
          const prompt = (x) => rpc.request('session/prompt', { sessionId: session, prompt: [{ type: 'text', text: x }] });
          refused = false;
          let r = await prompt(full);
          // Antigravity ends its turn at the first "no"; ask it to finish the rest
          for (let n = 0; refused && !stopping && n < 4; n++) { refused = false; said = null; r = await prompt('That last step was not allowed. Leave it out, finish the rest of the task, and end with a short summary that mentions it.'); }
          on({ t: 'turn', ok: r?.stopReason !== 'refusal', error: null });
        } catch (e) { if (!stopping) on({ t: 'turn', ok: false, error: explain('gemini', e.message) }); }
      });
    },
    stop() { stopping = true; rpc.notify('session/cancel', { sessionId: session }); setTimeout(() => rpc.proc.kill(), 1200); },
    close() { stopping = true; rpc.proc.kill(); },
    kill() { stopping = true; rpc.proc.kill(); },
  };
}

module.exports = { drivers: { claude, openai: codex, gemini }, claudeReq, geminiReq, codexStep, guardFolder };
