// "Use my subscription": chat through the official command-line tools you're already
// signed into — Claude Code (Claude Pro/Max), Codex (ChatGPT plans) and Antigravity CLI
// or Gemini CLI (Google account) — instead of API keys. Nexus never reads their login tokens; it just
// runs the real tools, with their file/command tools switched off, in an empty folder.
'use strict';

const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { fromClaudeCode, fromCodex, fromAntigravity, antigravityId } = require('./models');

const isWin = process.platform === 'win32';
const SANDBOX = path.join(os.tmpdir(), 'nexus-chat');
fs.mkdirSync(SANDBOX, { recursive: true });

const CLI = {
  claude: {
    bin: 'claude', tool: 'Claude Code', plan: 'Claude Pro or Max',
    install: 'npm install -g @anthropic-ai/claude-code', login: 'claude auth login',
    // only used when Claude Code can't list its own models
    models: [{ id: 'opus', name: 'Opus' }, { id: 'sonnet', name: 'Sonnet' }, { id: 'haiku', name: 'Haiku' }].map((m) => ({ ...m, hint: '', efforts: [], normal: null, older: false })),
  },
  openai: {
    bin: 'codex', tool: 'Codex', plan: 'a ChatGPT plan',
    install: 'npm install -g @openai/codex', login: 'codex login',
    models: null,
  },
  // Google moved Gemini CLI users to Antigravity CLI (agy); use it when present.
  gemini: {
    get bin() { return agyPath() || 'gemini'; },
    get tool() { return agyPath() ? 'Antigravity CLI' : 'Gemini CLI'; },
    plan: 'a Google account (free works)',
    install: 'npm install -g @google/gemini-cli',
    get login() { const a = agyPath(); return a ? '"' + a + '"' : 'gemini'; },
    site: 'https://antigravity.google/',
    models: null,
  },
};

/** Antigravity CLI installs a native agy.exe, usually outside this process's PATH. */
let _agy;
function agyPath() {
  if (_agy !== undefined && (_agy === null || fs.existsSync(_agy))) return _agy;
  const exe = isWin ? 'agy.exe' : 'agy';
  const dirs = [
    process.env.AGY_PATH && path.dirname(process.env.AGY_PATH),
    process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'agy', 'bin'),
    path.join(os.homedir(), '.local', 'bin'),
    ...String(process.env.PATH || '').split(path.delimiter),
  ].filter(Boolean);
  _agy = dirs.map((d) => path.join(d, exe)).find((p) => { try { return fs.statSync(p).isFile(); } catch { return false; } }) || null;
  return _agy;
}
const resetAgy = () => { _agy = undefined; };

// Keep API keys out of the child so the tools use the signed-in subscription,
// and stop a nested Claude Code from thinking it runs inside another session.
const STRIP = [
  'ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_BASE_URL', 'OPENAI_API_KEY', 'OPENAI_BASE_URL',
  'GEMINI_API_KEY', 'GOOGLE_API_KEY', 'GOOGLE_GEMINI_BASE_URL', 'GOOGLE_GENAI_USE_VERTEXAI',
  'ELECTRON_RUN_AS_NODE', 'NEXUS_DATA_DIR', 'CLAUDECODE', 'CLAUDE_CODE_ENTRYPOINT', 'CLAUDE_CODE_SSE_PORT',
];
function childEnv(extra = {}) {
  const env = { ...process.env, NO_COLOR: '1', FORCE_COLOR: '0', ...extra };
  for (const k of STRIP) delete env[k];
  return env;
}

const quote = (a) => {
  const s = String(a);
  if (/["\r\n%]/.test(s)) throw new Error(`Unsafe argument for the command line: ${s.slice(0, 40)}`);
  return s === '' || /[\s&|<>^()!,;=']/.test(s) ? `"${s}"` : s;
};

function killTree(child) {
  if (!child || child.exitCode !== null) return;
  if (isWin) spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true });
  else child.kill('SIGTERM');
}

/** Run a CLI, feed `input` on stdin, call onLine for each stdout line. */
function run(bin, args, { input = '', onLine, signal, env, direct = false, timeoutMs = 10 * 60 * 1000 } = {}) {
  return new Promise((resolve, reject) => {
    // npm installs these as .cmd/.ps1 shims on Windows, so they need a shell there;
    // native executables (direct) are launched as-is.
    const child = isWin && !direct
      ? spawn(`${bin} ${args.map(quote).join(' ')}`, [], { shell: true, cwd: SANDBOX, env: childEnv(env), windowsHide: true })
      : spawn(bin, args, { cwd: SANDBOX, env: childEnv(env) });
    let out = '', err = '', buf = '';
    const timer = setTimeout(() => { killTree(child); reject(new Error(`${bin} took too long and was stopped.`)); }, timeoutMs);
    const onAbort = () => { killTree(child); reject(Object.assign(new Error('Stopped.'), { name: 'AbortError' })); };
    signal?.addEventListener('abort', onAbort, { once: true });
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (d) => {
      out += d;
      buf += d;
      let nl;
      while ((nl = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, nl).trim();
        buf = buf.slice(nl + 1);
        if (line) onLine?.(line);
      }
    });
    child.stderr.on('data', (d) => { err = (err + d).slice(-8000); });
    child.on('error', (e) => { clearTimeout(timer); reject(e); });
    child.on('close', (code) => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      if (buf.trim()) onLine?.(buf.trim());
      resolve({ code, out, err });
    });
    child.stdin.on('error', () => {});
    child.stdin.end(input, 'utf8');
  });
}

const parse = (line) => { try { return JSON.parse(line); } catch { return null; } };
const tmpFile = (text) => {
  const f = path.join(SANDBOX, `sys-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}.md`);
  fs.writeFileSync(f, text, 'utf8');
  return f;
};

const CHAT_RULES = `\n\nYou are running inside Nexus as a plain chat assistant. You have no tools: don't try to read files, browse, or run commands. Answer the user directly, formatted in Markdown.`;
const TASK_RULES = `\n\nYou have no tools: don't try to read files, browse, or run commands. Reply with exactly the requested output and nothing else.`;

/** Every image attached in the history ({ name, mime, data, path }), in the order conversationPrompt numbers them. */
const promptImages = (messages) => messages.flatMap((m) => (m.role === 'user' ? (m.images || []).filter((im) => im?.data) : []));

/** Turn a chat history into one prompt, since each CLI call starts fresh. Images are
 *  sent alongside it, so the text says where each one was attached ("[image 1: name]"). */
function conversationPrompt(messages, maxChars = Infinity) {
  let n = 0;
  const textOf = (m) => {
    const imgs = m.role === 'user' ? (m.images || []).filter((im) => im?.data) : [];
    const tags = imgs.map((im) => `[image ${++n}: ${im.name || 'attached image'}]`).join(' ');
    const body = String(m.content || '').trim() ? String(m.content) : '';
    return tags ? `${tags}${body ? `\n${body}` : ''}` : body;
  };
  const turns = messages.map((m) => ({ role: m.role, content: textOf(m) })).filter((m) => m.content.trim());
  if (turns.length === 1) {
    const only = String(turns[0].content);
    return only.length > maxChars ? '[start of the message omitted]\n' + only.slice(-(maxChars - 40)) : only;
  }
  let lines = turns.map((m) => (m.role === 'user' ? 'User' : 'Assistant') + ': ' + m.content);
  const wrap = (ls, cut) => 'Here is our conversation so far:\n\n<conversation>\n' + (cut ? '[earlier messages omitted]\n\n' : '') +
    ls.join('\n\n') + "\n</conversation>\n\nWrite your reply to the user's last message. Reply with the message only.";
  let cut = false;
  while (lines.length > 1 && wrap(lines, cut).length > maxChars) { lines = lines.slice(1); cut = true; }
  let out = wrap(lines, cut);
  if (out.length > maxChars) out = wrap([lines[0].slice(0, 6) + '… ' + lines[0].slice(-(maxChars - 400))], true);
  return out;
}

function explain(provider, text) {
  const info = CLI[provider];
  const t = String(text || '').trim();
  if (/not (logged|signed) in|please run \/login|login required|unauthori[sz]ed|authenticat|oauth|sign in|auth method|GEMINI_API_KEY/i.test(t)) {
    return `${info.tool} isn't signed in. Open Settings → AI providers → ${info.tool} and click Sign in.`;
  }
  if (/usage limit|rate.?limit|quota|too many requests|limit reached|exhausted/i.test(t)) {
    return `You've hit your ${info.plan} usage limit for now. Try again later, or switch this AI to an API key.`;
  }
  if (/is not recognized|command not found|ENOENT|cannot find/i.test(t)) {
    return `${info.tool} isn't installed. Run: ${info.install}`;
  }
  return t ? `${info.tool}: ${t.split('\n').filter(Boolean).slice(-3).join(' ').slice(0, 400)}` : `${info.tool} stopped without replying.`;
}

// ---------------------------------------------------------------- per tool
async function claudeChat({ model, effort, system, messages, onText, signal, rules = CHAT_RULES }) {
  const sys = tmpFile(system + rules);
  let text = '', usedModel = null, result = null, deltas = false;
  try {
    // With images, the prompt goes in as one stream-json user message carrying image blocks.
    const imgs = promptImages(messages);
    const prompt = conversationPrompt(messages);
    const input = imgs.length
      ? JSON.stringify({
        type: 'user', parent_tool_use_id: null, session_id: '',
        message: {
          role: 'user',
          content: [
            ...imgs.flatMap((im, i) => [
              { type: 'text', text: `Image ${i + 1}${im.name ? ` (${im.name})` : ''}:` },
              { type: 'image', source: { type: 'base64', media_type: im.mime, data: im.data } },
            ]),
            { type: 'text', text: prompt },
          ],
        },
      }) + '\n'
      : prompt;
    const args = [
      '-p', '--output-format', 'stream-json', '--verbose', '--include-partial-messages',
      ...(imgs.length ? ['--input-format', 'stream-json'] : []),
      '--safe-mode', '--tools', '', '--strict-mcp-config', '--no-session-persistence', '--disable-slash-commands',
      '--system-prompt-file', sys,
      ...(model ? ['--model', model] : []), ...(effort ? ['--effort', effort] : []),
    ];
    const r = await run('claude', args, {
      input, signal,
      onLine: (line) => {
        const ev = parse(line);
        if (!ev) return;
        if (ev.type === 'system' && ev.subtype === 'init') usedModel = ev.model || usedModel;
        if (ev.type === 'stream_event' && ev.event?.type === 'content_block_delta' && ev.event.delta?.type === 'text_delta') {
          deltas = true;
          text += ev.event.delta.text;
          onText?.(ev.event.delta.text);
        }
        if (ev.type === 'assistant' && !deltas) {
          const t = (ev.message?.content || []).filter((b) => b.type === 'text').map((b) => b.text).join('');
          if (t) { text += t; onText?.(t); }
        }
        if (ev.type === 'result') result = ev;
      },
    });
    if (result?.is_error || (!text && r.code !== 0)) throw new Error(explain('claude', result?.result || r.err || r.out));
    if (!text && result?.result) { text = result.result; onText?.(text); }
    return { text, model: usedModel || model || 'Claude Code', stopReason: result?.subtype || 'end' };
  } finally {
    fs.rm(sys, { force: true }, () => {});
  }
}

async function codexChat({ model, effort, system, messages, onText, signal, rules = CHAT_RULES }) {
  const sys = tmpFile(system + rules);
  let text = '', error = null;
  const seen = new Map(); // item id -> text already emitted
  const emit = (id, full) => {
    const prev = seen.get(id) || '';
    if (full.startsWith(prev) && full.length > prev.length) {
      const d = full.slice(prev.length);
      text += d;
      onText?.(d);
      seen.set(id, full);
    }
  };
  try {
    const args = [
      // images first: --image takes several values, so it must be followed by another flag
      'exec', ...promptImages(messages).filter((im) => im.path).map((im) => `--image=${im.path}`),
      '--json', '--skip-git-repo-check', '--ephemeral', '--ignore-user-config', '--ignore-rules',
      '--color', 'never', '-s', 'read-only', '-C', SANDBOX,
      '-c', `model_instructions_file='${sys.replace(/\\/g, '/')}'`, // TOML literal string
      ...(model ? ['-m', model] : []), ...(effort ? ['-c', `model_reasoning_effort=${effort}`] : []),
      '-',
    ];
    const r = await run('codex', args, {
      input: conversationPrompt(messages), signal,
      onLine: (line) => {
        const ev = parse(line);
        if (!ev) return;
        const item = ev.item;
        if (item && /agent_message|assistant_message/.test(item.type || item.item_type || '') && typeof item.text === 'string') {
          if (text && !seen.has(item.id || 'x')) { text += '\n\n'; onText?.('\n\n'); }
          emit(item.id || 'x', item.text);
        }
        if (ev.type === 'error' || ev.type === 'turn.failed') error = ev.message || ev.error?.message || JSON.stringify(ev);
      },
    });
    if (!text) throw new Error(explain('openai', error || r.err || r.out));
    return { text, model: model || 'Codex', stopReason: 'end' };
  } finally {
    fs.rm(sys, { force: true }, () => {});
  }
}

const NO_IMAGES = (tool) => new Error(`${tool} can't see images from Nexus. Install Antigravity CLI, add a Gemini API key, or ask Claude or ChatGPT about this image.`);

async function geminiChat({ model, system, messages, onText, signal, rules = CHAT_RULES }) {
  if (promptImages(messages).length) throw NO_IMAGES('Gemini CLI');
  const sys = tmpFile(system + rules);
  let text = '', usedModel = null, error = null;
  try {
    const args = [
      '-p', 'Reply to the conversation above.', '-o', 'stream-json',
      '--approval-mode', 'plan', '--skip-trust', '-e', 'none', '--allowed-mcp-server-names', 'none',
      ...(model ? ['-m', model] : []),
    ];
    const r = await run('gemini', args, {
      input: conversationPrompt(messages), signal, env: { GEMINI_SYSTEM_MD: sys },
      onLine: (line) => {
        const ev = parse(line);
        if (!ev) return;
        if (ev.type === 'init') usedModel = ev.model || usedModel;
        if (ev.type === 'message' && ev.role === 'assistant' && typeof ev.content === 'string') {
          text += ev.content;
          onText?.(ev.content);
        }
        if (ev.type === 'error') error = ev.message || ev.error?.message || error;
        if (ev.type === 'result' && ev.status === 'error') error = ev.error?.message || error || 'error';
      },
    });
    if (!text) throw new Error(explain('gemini', error || r.err || r.out));
    return { text, model: usedModel || model || 'Gemini CLI', stopReason: 'end' };
  } finally {
    fs.rm(sys, { force: true }, () => {});
  }
}

// Antigravity CLI has no system-prompt flag and ignores plain stdin, so the whole prompt
// goes in the -p argument (Windows caps a command line at ~32k characters).
const AGY_BUDGET = 28000;
const AGY_DEFAULT_MODEL = 'gemini-3.8-flash-low'; // ~2 s replies, on accounts that still offer it
let agyIds = []; // what Antigravity offered the last time Nexus asked
let agyCurrent = '';
/** The Antigravity model id for what was picked ('' = leave it to Antigravity). */
function agyModel(model, effort) {
  if (!model && !effort && agyIds.includes(AGY_DEFAULT_MODEL)) return AGY_DEFAULT_MODEL;
  return antigravityId(agyIds, agyCurrent, model, effort);
}
async function agyChat({ model, effort, system, messages, onText, signal, rules = CHAT_RULES }) {
  if (promptImages(messages).length) throw NO_IMAGES('This version of Antigravity CLI');
  const agy = agyPath();
  const use = agyModel(model, effort);
  const head = '<instructions>\n' + system + rules + '\nEverything you need is in this message; tools are unavailable here.\n</instructions>\n\n';
  const body = conversationPrompt(messages, Math.max(4000, AGY_BUDGET - head.length));
  const attempt = async (extra) => {
    let text = '', result = null;
    const args = [
      '-p=' + (head + body + extra).slice(0, AGY_BUDGET + 2000), '--output-format', 'stream-json',
      '--mode', 'plan', '--sandbox', '--settings', JSON.stringify({ agentMode: '' }),
      ...(use ? ['--model', use] : []),
    ];
    const r = await run(agy, args, {
      direct: true, signal,
      onLine: (line) => {
        const ev = parse(line);
        if (!ev) return;
        const su = ev.step_update;
        if (su && su.step_type === 'agent_response' && typeof su.text_delta === 'string') {
          text += su.text_delta;
          onText?.(su.text_delta);
        }
        if (ev.event === 'result') result = ev.result;
      },
    });
    return { text, result, r };
  };
  let { text, result, r } = await attempt('');
  if (!text.trim() && result?.status === 'SUCCESS' && result.denied_actions?.length) {
    // it reached for a tool; ask again, more firmly
    ({ text, result, r } = await attempt('\n\nIMPORTANT: tools are disabled. Answer in plain text using only what is above.'));
  }
  if (!text.trim()) throw new Error(explain('gemini', result?.error || r.err || r.out));
  return { text, model: use || 'Antigravity', stopReason: result?.finished_reason || 'end' };
}

// ---------------------------------------------------------------- Antigravity over ACP
// Launching agy for every message costs ~5 s of start-up and sign-in. One long-running
// `agy acp` process (Agent Client Protocol: JSON-RPC over stdio) signs in once, then each
// message gets a fresh session and answers in ~2 s. It exits after 10 idle minutes.
class AgyAcp {
  constructor() {
    this.proc = null; this.ready = null; this.seq = 0; this.busy = 0;
    this.pending = new Map(); this.listeners = new Map(); this.idleTimer = null; this.stderr = '';
  }

  start() {
    if (this.ready) return this.ready;
    const agy = agyPath();
    if (!agy) return Promise.reject(Object.assign(new Error('Antigravity CLI is not installed'), { acpStart: true }));
    const proc = spawn(agy, ['acp'], { cwd: SANDBOX, env: childEnv(), windowsHide: true });
    this.proc = proc;
    this.stderr = '';
    let buf = '';
    proc.stdout.setEncoding('utf8');
    proc.stdout.on('data', (d) => {
      buf += d;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).trim();
        buf = buf.slice(i + 1);
        if (line) this.onLine(line);
      }
    });
    proc.stderr.on('data', (d) => { this.stderr = (this.stderr + d).slice(-4000); });
    proc.stdin.on('error', () => {});
    const fail = (err) => {
      if (this.proc !== proc) return;
      this.proc = null; this.ready = null;
      for (const p of this.pending.values()) { clearTimeout(p.timer); p.reject(err); }
      this.pending.clear();
      for (const l of this.listeners.values()) l.onExit?.(err);
    };
    proc.on('error', (e) => fail(Object.assign(e, { acpStart: true })));
    proc.on('exit', (code) => fail(new Error(`Antigravity stopped (exit ${code}). ${this.stderr.trim().split('\n').slice(-2).join(' ')}`)));
    this.ready = this.request('initialize', {
      protocolVersion: 1,
      clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
      clientInfo: { name: 'nexus', version: '1.0.0' },
    }, 30000).then((r) => { this.caps = r?.agentCapabilities || {}; return r; })
      .catch((e) => { this.stop(); throw Object.assign(e, { acpStart: true }); });
    return this.ready;
  }

  onLine(line) {
    let m;
    try { m = JSON.parse(line); } catch { return; }
    if (m.id !== undefined && m.method) {
      // The agent asking Nexus for something (a permission, a file, a terminal). Nexus chats
      // have no tools, so the answer is always no.
      this.write(m.method === 'session/request_permission'
        ? { jsonrpc: '2.0', id: m.id, result: { outcome: { outcome: 'cancelled' } } }
        : { jsonrpc: '2.0', id: m.id, error: { code: -32601, message: 'Not available in Nexus' } });
      this.listeners.get(m.params?.sessionId)?.onToolAttempt?.(m.method);
      return;
    }
    if (m.id !== undefined) {
      const p = this.pending.get(m.id);
      if (!p) return;
      this.pending.delete(m.id);
      clearTimeout(p.timer);
      if (m.error) p.reject(new Error(m.error.message || 'Antigravity error'));
      else p.resolve(m.result);
      return;
    }
    if (m.method === 'session/update') this.listeners.get(m.params?.sessionId)?.onUpdate?.(m.params.update || {});
  }

  write(obj) { if (this.proc) this.proc.stdin.write(JSON.stringify(obj) + '\n'); }

  request(method, params, timeoutMs = 5 * 60 * 1000) {
    return new Promise((resolve, reject) => {
      if (!this.proc) return reject(new Error('Antigravity is not running'));
      const id = ++this.seq;
      const timer = setTimeout(() => { this.pending.delete(id); reject(new Error(`Antigravity didn't respond in time (${method}).`)); }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      this.write({ jsonrpc: '2.0', id, method, params });
    });
  }

  touch() {
    clearTimeout(this.idleTimer);
    this.idleTimer = setTimeout(() => { if (!this.busy) this.stop(); else this.touch(); }, 10 * 60 * 1000);
  }

  stop() {
    clearTimeout(this.idleTimer);
    const p = this.proc;
    this.proc = null; this.ready = null;
    if (p) killTree(p);
  }

  async newSession() {
    await this.start();
    this.touch();
    const sess = await this.request('session/new', { cwd: SANDBOX, mcpServers: [] }, 90000);
    agyIds = (sess.models?.availableModels || []).map((m) => m.modelId);
    agyCurrent = sess.models?.currentModelId || '';
    return sess;
  }

  closeSession(sessionId) { if (this.proc) this.request('session/close', { sessionId }, 10000).catch(() => {}); }
}
const acp = new AgyAcp();

async function acpChat({ model, effort, system, messages, onText, signal, rules = CHAT_RULES }) {
  const attempt = async (extra) => {
    let sessionId = null;
    acp.busy += 1;
    try {
      const sess = await acp.newSession();
      sessionId = sess.sessionId;
      const want = agyModel(model, effort);
      if (want && want !== sess.models?.currentModelId) await acp.request('session/set_model', { sessionId, modelId: want }, 30000);
      const text = '<instructions>\n' + system + rules + '\nEverything you need is in this message; tools are unavailable here.' + extra + '\n</instructions>\n\n' + conversationPrompt(messages);
      const imgs = promptImages(messages);
      if (imgs.length && acp.caps?.promptCapabilities?.image === false) throw NO_IMAGES('This version of Antigravity CLI');
      const prompt = [{ type: 'text', text }, ...imgs.map((im) => ({ type: 'image', mimeType: im.mime, data: im.data }))];
      let out = '';
      let toolTried = false;
      const exited = new Promise((_, reject) => {
        acp.listeners.set(sessionId, {
          onUpdate: (u) => {
            if (u.sessionUpdate === 'agent_message_chunk' && u.content?.type === 'text' && u.content.text) {
              out += u.content.text;
              onText?.(u.content.text);
            }
          },
          onToolAttempt: () => { toolTried = true; },
          onExit: reject,
        });
      });
      exited.catch(() => {});
      const onAbort = () => acp.write({ jsonrpc: '2.0', method: 'session/cancel', params: { sessionId } });
      signal?.addEventListener('abort', onAbort, { once: true });
      let result;
      try {
        result = await Promise.race([acp.request('session/prompt', { sessionId, prompt }), exited]);
      } finally {
        signal?.removeEventListener('abort', onAbort);
      }
      if (signal?.aborted) throw Object.assign(new Error('Stopped.'), { name: 'AbortError' });
      return { out, toolTried, model: want || sess.models?.currentModelId, stopReason: result?.stopReason };
    } finally {
      acp.busy -= 1;
      acp.touch();
      if (sessionId) { acp.listeners.delete(sessionId); acp.closeSession(sessionId); }
    }
  };
  let r = await attempt('');
  if (!r.out.trim() && r.toolTried) r = await attempt(' IMPORTANT: tools are disabled; answer in plain text using only what is below.');
  if (!r.out.trim()) throw new Error(`Antigravity returned no answer (${r.stopReason || 'unknown'}).`);
  return { text: r.out, model: r.model || 'Antigravity', stopReason: r.stopReason || 'end_turn' };
}

/** Prefer the fast long-running ACP route; fall back to one-shot print mode if ACP can't start. */
async function antigravityChat(opts) {
  try {
    return await acpChat(opts);
  } catch (err) {
    if (err?.name === 'AbortError') throw err;
    if (err?.acpStart) return agyChat(opts);
    throw new Error(explain('gemini', err?.message));
  }
}

function stopAll() { acp.stop(); }

/** Same contract as providers.streamChat, but through the subscription CLIs. */
async function cliChat({ provider, model, effort, system, messages, onText, signal, task = false }) {
  const fn = { claude: claudeChat, openai: codexChat, gemini: agyPath() ? antigravityChat : geminiChat }[provider];
  if (!fn) throw new Error(`Unknown provider ${provider}`);
  try {
    return await fn({ model: model || '', effort: effort || '', system, messages, onText, signal, rules: task ? TASK_RULES : CHAT_RULES });
  } catch (err) {
    if (err?.name === 'AbortError') throw err;
    if (/ENOENT|not recognized/i.test(err?.message || '')) throw new Error(explain(provider, err.message));
    throw err;
  }
}

// ---------------------------------------------------------------- models
/** Start a tool that speaks JSON lines, send `first`, and resolve with what `onMessage` returns. */
function askTool(bin, args, first, onMessage, timeoutMs = 20000) {
  return new Promise((resolve, reject) => {
    const child = isWin
      ? spawn(`${bin} ${args.map(quote).join(' ')}`, [], { shell: true, cwd: SANDBOX, env: childEnv(), windowsHide: true })
      : spawn(bin, args, { cwd: SANDBOX, env: childEnv() });
    const send = (o) => child.stdin.write(JSON.stringify(o) + '\n');
    const end = (fn, v) => { clearTimeout(timer); killTree(child); fn(v); };
    const timer = setTimeout(() => end(reject, new Error(`${bin} didn't list its models`)), timeoutMs);
    let buf = '';
    child.stdin.on('error', () => {});
    child.on('error', (e) => end(reject, e));
    child.on('close', () => end(reject, new Error(`${bin} closed before listing its models`)));
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (d) => {
      buf += d;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const m = parse(buf.slice(0, i));
        buf = buf.slice(i + 1);
        const got = m && onMessage(m, send);
        if (got) { end(resolve, got); return; }
      }
    });
    send(first);
  });
}

/** The models and effort levels this plan offers, from the tool itself. Sends no message, so it uses no quota. */
async function cliModels(provider) {
  try {
    if (provider === 'claude') {
      const list = await askTool('claude', [
        '-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose',
        '--safe-mode', '--tools', '', '--strict-mcp-config', '--no-session-persistence',
      ], { type: 'control_request', request_id: 'models', request: { subtype: 'initialize' } },
      (m) => m.type === 'control_response' && (m.response?.response?.models || []));
      return fromClaudeCode(list);
    }
    if (provider === 'openai') {
      const list = await askTool('codex', ['app-server'],
        { id: 1, method: 'initialize', params: { clientInfo: { name: 'nexus', title: 'Nexus', version: '1.0.0' }, capabilities: {} } },
        (m, send) => {
          if (m.id === 1) { send({ method: 'initialized' }); send({ id: 2, method: 'model/list', params: {} }); }
          return m.id === 2 && (m.result?.data || []);
        });
      return fromCodex(list);
    }
  } catch (err) { console.warn(`${provider} models: ${err.message}`); }
  return { models: CLI[provider].models || [], plain: null };
}

// ---------------------------------------------------------------- status & sign-in
async function cliStatus(provider) {
  const info = CLI[provider];
  try {
    if (provider === 'claude') {
      const [r, offers] = await Promise.all([run('claude', ['auth', 'status'], { timeoutMs: 30000 }), cliModels('claude')]);
      if (/not recognized|ENOENT/i.test(r.err)) return { installed: false };
      const j = parse(r.out.trim().slice(r.out.indexOf('{')));
      if (!j) return { installed: true, signedIn: false, detail: 'Could not read sign-in status', ...offers };
      const plan = j.subscriptionType ? `Claude ${j.subscriptionType.charAt(0).toUpperCase()}${j.subscriptionType.slice(1)}` : null;
      return {
        installed: true,
        signedIn: !!j.loggedIn && j.authMethod !== 'api-key',
        plan, ...offers,
        detail: j.loggedIn && j.authMethod === 'api-key' ? 'Claude Code is using an API key, not a subscription' : null,
      };
    }
    if (provider === 'openai') {
      const [r, offers] = await Promise.all([run('codex', ['login', 'status'], { timeoutMs: 30000 }), cliModels('openai')]);
      const t = `${r.out}\n${r.err}`;
      if (/not recognized|ENOENT/i.test(t)) return { installed: false };
      const chatgpt = /logged in using chatgpt/i.test(t);
      return { installed: true, signedIn: chatgpt, plan: chatgpt ? 'ChatGPT account' : null, ...offers, detail: !chatgpt && /api key/i.test(t) ? 'Codex is signed in with an API key, not ChatGPT' : null };
    }
    if (provider === 'gemini' && (resetAgy(), agyPath())) {
      // Opening a session needs a signed-in account, so it doubles as the sign-in check,
      // lists the models, and warms Antigravity up for the first message.
      try {
        const sess = await acp.newSession();
        acp.closeSession(sess.sessionId);
        const list = (sess.models?.availableModels || []).map((m) => ({ id: m.modelId, name: m.name || m.modelId }));
        return { installed: true, signedIn: true, plan: 'Google account', ...fromAntigravity(list, agyModel('', '')) };
      } catch (err) {
        if (!err?.acpStart) {
          return { installed: true, signedIn: false, plan: null, models: [], detail: explain('gemini', err?.message) };
        }
      }
      // Older Antigravity without ACP: listing models also needs a signed-in account.
      const r = await run(agyPath(), ['models'], { direct: true, timeoutMs: 60000 });
      const list = r.out.split(/\r?\n/).map((l) => l.match(/^([\w.:-]+)\t(.+)$/)).filter(Boolean).map((m) => ({ id: m[1], name: m[2].trim() }));
      agyIds = list.map((m) => m.id);
      const signedIn = r.code === 0 && list.length > 0;
      return {
        installed: true, signedIn, plan: signedIn ? 'Google account' : null, ...fromAntigravity(list, agyModel('', '')),
        detail: signedIn ? null : explain('gemini', r.err || r.out),
      };
    }
    if (provider === 'gemini') {
      const r = await run('gemini', ['--version'], { timeoutMs: 30000 });
      if (r.code !== 0 && /not recognized|ENOENT/i.test(r.err)) return { installed: false };
      const dir = path.join(os.homedir(), '.gemini');
      const creds = ['oauth_creds.json', 'gemini-credentials.json'].some((f) => fs.existsSync(path.join(dir, f)));
      let selected = null;
      try {
        const s = JSON.parse(fs.readFileSync(path.join(dir, 'settings.json'), 'utf8'));
        selected = s.security?.auth?.selectedType || s.selectedAuthType || null;
      } catch {}
      const google = creds || selected === 'oauth-personal';
      return { installed: true, signedIn: google, plan: google ? 'Google account' : null };
    }
  } catch (err) {
    return { installed: false, detail: err.message };
  }
  return { installed: false };
}

/** Open a terminal window running a command the user finishes there (sign-in, install). */
function openTerminal(title, command) {
  if (isWin) {
    spawn('cmd.exe', ['/d', '/c', `start "${title}" cmd /k ${command}`], {
      cwd: SANDBOX, env: childEnv(), detached: true, windowsHide: false, windowsVerbatimArguments: true,
    }).unref();
  } else {
    spawn(command, { cwd: SANDBOX, env: childEnv(), detached: true, shell: true, stdio: 'ignore' }).unref();
  }
  return true;
}
const openSignIn = (provider) => CLI[provider] && openTerminal(`Sign in to ${CLI[provider].tool}`, CLI[provider].login);
const openInstall = (provider) => CLI[provider] && openTerminal(`Install ${CLI[provider].tool}`, CLI[provider].install);

module.exports = { childEnv, quote, killTree, explain, CLI, cliChat, cliStatus, openSignIn, openInstall, conversationPrompt, agyPath, stopAll };
