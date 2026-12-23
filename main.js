// Nexus — Electron main process.
'use strict';

const { app, BrowserWindow, ipcMain, dialog, shell, safeStorage, clipboard, nativeTheme, Notification, protocol } = require('electron');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

// ---------------------------------------------------------------- paths & flags
const argv = process.argv.slice(1);
const flag = (name) => {
  const hit = argv.find((a) => a === `--${name}` || a.startsWith(`--${name}=`));
  if (!hit) return null;
  return hit.includes('=') ? hit.slice(hit.indexOf('=') + 1) : true;
};

app.setName('Nexus');
const profileDir = flag('profile-dir');
app.setPath('userData', profileDir ? path.resolve(String(profileDir)) : path.join(app.getPath('appData'), 'Nexus'));
process.env.NEXUS_DATA_DIR = process.env.NEXUS_DATA_DIR || path.join(app.getPath('userData'), 'brain');
if (process.platform === 'win32') app.setAppUserModelId('com.nexus.brain');

const { BrainStore, uid } = require('./src/store');
const brain = require('./src/brain');
const { PROVIDERS, streamChat, complete, listModels, friendlyError } = require('./src/providers');
const { parseExport } = require('./src/importers');
const { EFFORTS, apiEfforts, usableEffort } = require('./src/models');
const { CLI, cliChat, cliStatus, openSignIn, openInstall, stopAll: stopAllCli } = require('./src/cli');
const { jaccard } = require('./src/search');
const images = require('./src/images');
const actions = require('./src/actions');
const L = require('./src/linkcrypto');
const { Hub, localAddresses } = require('./src/hub');
const turns = require('./src/turns');
const phonesync = require('./src/phonesync');
const phonework = require('./src/phonework');
const { Backups, readBackup, applyPending, setAsideDamaged } = require('./src/backup');
const tidy = require('./src/tidy');
const review = require('./src/review');
const boards = require('./src/boards');

// Attached images are served to the page as nexus-img://i/<file> (from brain/images only).
protocol.registerSchemesAsPrivileged([{ scheme: 'nexus-img', privileges: { standard: true, secure: true, supportFetchAPI: true } }]);

const MCP_SERVER = path.join(__dirname, 'mcp', 'server.js');
const CAPTURE = flag('capture');

if (!CAPTURE && !app.requestSingleInstanceLock()) app.quit();

let win = null;
let store = null;
let backups = null;
let startNotice = null; // one thing to say once the window is open, such as a finished restore
let hub = null; // the sync hub your phone connects to (see "Devices & sync")

// ---------------------------------------------------------------- settings
const SETTINGS_FILE = () => path.join(app.getPath('userData'), 'settings.json');
const nice = (s) => s.charAt(0).toUpperCase() + s.slice(1);

let settings = null;
function defaultSettings() {
  return {
    name: nice(os.userInfo().username || 'friend'),
    defaultProvider: 'claude',
    // mode: 'api' (your API key) or 'subscription' (your plan, through the vendor's CLI).
    // Left unset until first launch, when Nexus picks subscription if the CLI is installed.
    // model + effort answer with your API key, subModel + subEffort on your subscription;
    // an empty effort (or subModel) means "whatever the AI normally uses".
    providers: Object.fromEntries(Object.entries(PROVIDERS).map(([id, p]) => [id, { model: p.defaultModel, effort: '', key: null, mode: null, subModel: '', subEffort: '' }])),
    brain: { provider: 'auto', model: '', autoDistill: true, recall: 12 },
    keepInTray: true,
    recordLive: { on: false, sources: { 'claude-code': true, codex: true }, autoDistill: false },
    // your Nexus account and linked devices (the PC is where the account lives)
    account: null,
    devices: [],
    sync: { on: true, port: L.DEFAULT_PORT },
    // auto: a daily copy on this PC. drive: also copy each one into `folder`, which the person picks
    backup: { auto: true, drive: false, folder: null },
  };
}

function loadSettings() {
  const d = defaultSettings();
  let s = {};
  try { s = JSON.parse(fs.readFileSync(SETTINGS_FILE(), 'utf8')); } catch {}
  settings = {
    ...d, ...s,
    providers: Object.fromEntries(Object.keys(PROVIDERS).map((id) => [id, { ...d.providers[id], ...(s.providers?.[id] || {}) }])),
    brain: { ...d.brain, ...(s.brain || {}) },
    recordLive: { ...d.recordLive, ...(s.recordLive || {}), sources: { ...d.recordLive.sources, ...(s.recordLive?.sources || {}) } },
    devices: Array.isArray(s.devices) ? s.devices : [],
    sync: { ...d.sync, ...(s.sync || {}) },
    backup: { ...d.backup, ...(s.backup || {}) },
  };
}

function saveSettings() {
  clearTimeout(saveSettings.t);
  saveSettings.t = null;
  const file = SETTINGS_FILE();
  fs.writeFileSync(`${file}.tmp`, JSON.stringify(settings, null, 2));
  fs.renameSync(`${file}.tmp`, file);
}
function saveSettingsSoon() {
  if (!saveSettings.t) saveSettings.t = setTimeout(saveSettings, 2000);
}

// API keys are encrypted at rest with the OS keystore (DPAPI on Windows) and
// decrypted once into memory at startup.
const keyCache = new Map();
let encAvailable = false;

async function loadKeys() {
  encAvailable = !!(await (safeStorage.isAsyncEncryptionAvailable?.() ?? false));
  for (const id of Object.keys(PROVIDERS)) {
    const enc = settings.providers[id]?.key;
    if (!enc) continue;
    try {
      if (enc.startsWith('enc:')) {
        const r = await safeStorage.decryptStringAsync(Buffer.from(enc.slice(4), 'base64'));
        keyCache.set(id, r.result);
        if (r.shouldReEncrypt) await setKey(id, r.result);
      } else if (enc.startsWith('raw:')) {
        keyCache.set(id, Buffer.from(enc.slice(4), 'base64').toString('utf8'));
      }
    } catch (err) {
      console.error(`Could not decrypt ${id} key:`, err.message);
    }
  }
}

function getKey(provider) {
  return keyCache.get(provider) || null;
}

async function setKey(provider, key) {
  const k = String(key || '').trim();
  if (!k) { settings.providers[provider].key = null; keyCache.delete(provider); return; }
  settings.providers[provider].key = encAvailable
    ? `enc:${(await safeStorage.encryptStringAsync(k)).toString('base64')}`
    : `raw:${Buffer.from(k).toString('base64')}`;
  keyCache.set(provider, k);
}

// ---------------------------------------------------------------- API key vs subscription
const subStatus = {}; // provider -> { installed, signedIn, plan, detail }
const viaSub = (p) => settings.providers[p]?.mode === 'subscription';
// Ready if its route works — or, on a subscription that isn't set up, if a backup API key is saved.
const ready = (p) => (viaSub(p) ? subStatus[p]?.installed !== false || !!getKey(p) : !!getKey(p));

async function refreshSubStatus(only) {
  const list = only ? [only] : Object.keys(PROVIDERS);
  await Promise.all(list.map(async (id) => { subStatus[id] = await cliStatus(id); }));
}

// At start-up only check the AIs that use (or might use) a subscription; checking Gemini
// also starts Antigravity, so skip it when Gemini runs on an API key.
const subStatusTargets = () => Object.keys(PROVIDERS).filter((id) => viaSub(id) || !settings.providers[id].mode);

// First launch: use the subscription for any AI whose CLI is installed and has no API key.
async function autoPickModes() {
  const unset = Object.keys(PROVIDERS).filter((id) => !settings.providers[id].mode);
  if (!unset.length) return;
  await refreshSubStatus();
  for (const id of unset) settings.providers[id].mode = !getKey(id) && subStatus[id]?.installed ? 'subscription' : 'api';
  saveSettings();
}

const subEffort = (id, model = settings.providers[id].subModel) => usableEffort(subStatus[id], model, settings.providers[id].subEffort);

/**
 * Run one AI turn through whichever route this provider is set to. On a subscription,
 * a saved API key is the backup: if the subscription fails before writing anything
 * (not signed in, out of usage, tool error), the key answers instead. Background jobs
 * (`task`) ignore the picked effort, so a high one doesn't eat the plan unseen.
 */
async function runAI({ provider, system, messages, onText, signal, effort, maxTokens, task = false, subModel }) {
  const p = settings.providers[provider];
  const viaKey = async () => {
    const level = effort || (task ? '' : p.effort);
    const res = await streamChat({ provider, apiKey: getKey(provider), model: p.model, system, messages, onText, signal, effort: level, maxTokens });
    return { ...res, effort: apiEfforts(provider, p.model).includes(level) ? level : '' };
  };
  if (!viaSub(provider)) return viaKey();
  let wrote = false;
  try {
    const model = subModel ?? p.subModel ?? '';
    const level = task ? '' : subEffort(provider, model);
    const res = await cliChat({ provider, model, effort: level, system, messages, signal, task, onText: (t) => { wrote = true; onText?.(t); } });
    return { ...res, effort: level };
  } catch (err) {
    if (err?.name === 'AbortError' || signal?.aborted || wrote || !getKey(provider)) throw err;
    const why = String(err?.message || err).replace(/\s+/g, ' ').slice(0, 160);
    console.warn(`${provider} subscription failed, using API key: ${why}`);
    const res = await viaKey();
    return { ...res, viaKey: true, note: `${CLI[provider].tool} didn't answer (${why}), so your API key answered instead.` };
  }
}

function routeLabel(provider) {
  return viaSub(provider)
    ? `${PROVIDERS[provider].label} · ${subStatus[provider]?.plan || CLI[provider].tool}`
    : `${PROVIDERS[provider].label} · ${settings.providers[provider].model}`;
}

function publicSettings() {
  return {
    name: settings.name,
    defaultProvider: settings.defaultProvider,
    brain: settings.brain,
    providers: Object.fromEntries(Object.keys(PROVIDERS).map((id) => {
      const key = getKey(id);
      const p = settings.providers[id];
      const sub = viaSub(id);
      return [id, {
        ...PROVIDERS[id], model: p.model, effort: p.effort || '', hasKey: !!key,
        keyHint: key ? `${key.slice(0, 6)}…${key.slice(-4)}` : '',
        mode: p.mode || 'api', subModel: p.subModel || '', subEffort: p.subEffort || '', ready: ready(id),
        activeModel: sub ? (p.subModel || 'plan default') : p.model, efforts: apiEfforts(id, p.model),
        cli: { tool: CLI[id].tool, plan: CLI[id].plan, install: CLI[id].install, login: CLI[id].login, status: subStatus[id] || null },
      }];
    })),
    dataDir: store.dir,
    mcp: mcpCommand(),
    encrypted: encAvailable,
    keepInTray: settings.keepInTray !== false,
    recordLive: store ? recordStatus() : null,
  };
}

// ---------------------------------------------------------------- helpers
// Events go to this window and, for the ones a phone shows live, to every linked device too.
const FORWARD = new Set(['chat:start', 'chat:delta', 'chat:all', 'distill:status']);
const emit = (channel, data) => {
  if (win && !win.isDestroyed()) win.webContents.send(channel, data);
  if (hub) {
    if (FORWARD.has(channel)) hub.event(channel, data);
    else if (channel === 'brain:changed') hub.scheduleScan(60);
    else if (channel === 'agents:changed') tellPhonesAboutAgents(data.run?.id);
  }
};
const toast = (text, kind = 'info') => emit('toast', { text, kind });

// linked phones hear which tasks moved, and ask for the one they have open
const agentsMoved = new Set();
let agentsPush = null;
function tellPhonesAboutAgents(id) {
  if (id) agentsMoved.add(id);
  agentsPush ||= setTimeout(() => {
    agentsPush = null;
    const runs = agents.list();
    hub?.event('agents:changed', { runs: phonework.runList(runs.filter((r) => agentsMoved.has(r.id))), order: runs.map((r) => r.id) });
    agentsMoved.clear();
  }, 500);
}

const clean = (m) => String(m || '').trim().replace(/[^\w.:/-]/g, ''); // a model name fit for a command line

/** The daily backup. A drive that can't be reached is said once, not every hour. */
async function autoBackup() {
  const before = backups.state.driveError;
  try {
    const s = await backups.runIfDue();
    if (s?.driveError && s.driveError !== before) toast(`Your backup is on this PC, but not on your drive: ${s.driveError}`, 'error');
  } catch (err) {
    console.error('backup failed:', err.message);
    if (/couldn't be read|ENOSPC|EACCES|EPERM/.test(err.message) && !autoBackup.told) { autoBackup.told = true; toast(`Today's backup didn't work: ${err.message}`, 'error'); }
  }
}

function brainLLM() {
  const b = settings.brain;
  let provider = b.provider;
  if (!provider || provider === 'auto' || !ready(provider)) {
    provider = [settings.defaultProvider, 'claude', 'openai', 'gemini'].find((p) => ready(p));
  }
  if (!provider) return null;
  if (viaSub(provider)) {
    const subModel = b.provider === provider && b.model ? clean(b.model) : undefined;
    return {
      provider, model: subModel || settings.providers[provider].subModel || 'plan default', label: routeLabel(provider),
      call: async ({ system, prompt }) => (await runAI({ provider, system, messages: [{ role: 'user', content: prompt }], task: true, subModel })).text,
    };
  }
  const model = b.provider === provider && b.model ? b.model : settings.providers[provider].model;
  const apiKey = getKey(provider);
  return {
    provider, model, label: `${PROVIDERS[provider].label} · ${model}`,
    call: ({ system, prompt }) => complete({ provider, apiKey, model, system, messages: [{ role: 'user', content: prompt }], effort: 'low' }),
  };
}

function snapshot() {
  return {
    clusters: store.clusters,
    memories: store.memories,
    chats: store.chats,
    notes: store.notes,
    seeds: store.seeds,
    twin: store.meta.twin || null,
    meta: store.meta,
    digest: brain.digest(store),
    userName: settings.name,
  };
}

// ---------------------------------------------------------------- chat
const active = new Map(); // chatId -> AbortController

function notReadyError(provider) {
  return viaSub(provider)
    ? `${CLI[provider].tool} isn't installed. Set it up in Settings → AI providers, or switch ${PROVIDERS[provider].label} to an API key.`
    : `Add your ${PROVIDERS[provider].vendor} API key in Settings, or switch ${PROVIDERS[provider].label} to your subscription.`;
}

function ensureChat(chatId, text, provider, model, newChatId) {
  let chat = chatId ? store.byId.get(chatId) : null;
  if (!chat && newChatId) chat = store.byId.get(newChatId) || null; // a phone resending after a dropped connection
  if (chat && chat.type !== 'chat') chat = null;
  if (!chat) {
    chat = store.createChat({ id: newChatId, title: turns.firstTitle(text), source: 'nexus', provider, model });
    chat.autoTitle = true;
  }
  return chat;
}

const modelLabel = (p) => (viaSub(p) ? (settings.providers[p].subModel || CLI[p].tool) : settings.providers[p].model);
const viaLabel = (p, res) => ({ ...(res?.effort ? { effort: res.effort } : {}), ...(res?.viaKey ? { via: 'API key' } : viaSub(p) ? { via: subStatus[p]?.plan || CLI[p].tool } : {}) });

/** Carry out any <nexus-action> blocks in a reply ("talk to it"); returns the reply without them. */
function takeActions(text, provider, chatId) {
  const { text: clean, actions: list } = actions.extractActionBlocks(text);
  if (!list.length) return { text: clean, results: [] };
  const { results } = actions.runActions(store, list, { by: provider, chatId });
  return { text: clean, results };
}

/** Turn any <nexus-note> blocks in a reply into real notes. */
function saveNoteBlocks(text, chatId, provider) {
  const { text: clean, notes } = brain.extractNoteBlocks(text);
  const made = notes.map((n) => {
    const note = store.addNote({ title: n.title || 'Note', body: n.body, remindAt: n.remindAt, source: provider, clusterId: store.ensureCluster('Notes').id });
    note.fromChat = chatId;
    return { id: note.id, title: note.title, remindAt: note.remindAt };
  });
  return { text: clean, notes: made };
}

// ---------------------------------------------------------------- images in chats
const MAX_SEND_IMAGES = 8; // per AI call, newest first; older ones become a short text tag

/** Save the images sent with a message; returns their refs, or throws a readable error. */
function saveMessageImages(list) {
  if (!Array.isArray(list) || !list.length) return [];
  if (list.length > 10) throw new Error('Attach up to 10 images per message.');
  return list.map((im) => images.saveImage(store.dir, im));
}

const withImageData = (history) => turns.withImageData(history, (file) => images.loadImage(store.dir, file), MAX_SEND_IMAGES);

const imageTitle = (refs) => (refs.length === 1 ? refs[0].name.replace(/\.\w+$/, '') : `${refs.length} images`);

/**
 * A turn's question, its history, and how to add the answer. `resume` is the id of a question
 * already in the chat (asked on the phone while this PC was off): its answer goes right under it.
 */
function beginTurn(chat, { text, refs, from, msgId, resume }) {
  if (!resume) {
    const own = typeof msgId === 'string' && /^m_[a-z0-9]{10,24}$/.test(msgId) ? { id: msgId } : {};
    const userMsg = store.appendMessage(chat.id, { ...own, role: 'user', content: text, ...(refs.length ? { images: refs } : {}), ...(from ? { from } : {}) });
    return { userMsg, history: store.getMessages(chat.id), reply: (m) => store.appendMessage(chat.id, m) };
  }
  const all = store.getMessages(chat.id);
  return {
    userMsg: resume, history: all.slice(0, all.findIndex((m) => m.id === resume.id) + 1),
    reply: (m) => store.insertMessages(chat.id, [{ id: uid('m'), at: Date.now(), ...m }], resume.id)[0],
  };
}

async function sendMessage({ chatId, newChatId, text, provider, images: attached, from, msgId, resume }) {
  text = String(resume ? resume.content : text || '').trim();
  if (provider === 'all') return sendAll({ chatId, newChatId, text, attached, from, msgId, resume });
  provider = PROVIDERS[provider] ? provider : settings.defaultProvider;
  const model = modelLabel(provider);
  if (!ready(provider)) return { ok: false, needsKey: provider, error: notReadyError(provider) };
  let refs;
  try { refs = resume ? resume.images || [] : saveMessageImages(attached); } catch (err) { return { ok: false, error: err.message }; }
  if (!text && !refs.length) return { ok: false, error: 'Nothing to send.' };

  const chat = ensureChat(chatId, text || imageTitle(refs), provider, model, newChatId);
  if (active.has(chat.id)) return { ok: false, chatId: chat.id, error: 'This chat is still answering. Wait for it to finish, or stop it first.' };
  const { userMsg, history, reply } = beginTurn(chat, { text, refs, from, msgId, resume });
  const ctx = brain.buildContext(store, {
    query: text, history, chatId: chat.id, userName: settings.name,
    assistantLabel: `${PROVIDERS[provider].label} (made by ${PROVIDERS[provider].vendor})`,
    recall: settings.brain.recall,
  });
  emit('chat:start', { chatId: chat.id, userMessage: userMsg, provider, model, recalled: ctx.recalledIds, chat, resumed: !!resume });

  const ac = new AbortController();
  active.set(chat.id, ac);
  let partial = '';
  try {
    const res = await runAI({
      provider, system: ctx.system, messages: withImageData(history), signal: ac.signal,
      onText: (t) => { partial += t; emit('chat:delta', { chatId: chat.id, text: t }); },
    });
    const { text: clean, notes } = saveNoteBlocks(res.text, chat.id, provider);
    const did = takeActions(clean, provider, chat.id);
    const msg = reply({
      role: 'assistant', content: did.text, provider, model: res.model, note: res.note || undefined,
      ...viaLabel(provider, res), ...(notes.length ? { notes } : {}), ...(did.results.length ? { actions: did.results } : {}),
    });
    store.updateChat(chat.id, { provider, model, distill: settings.brain.autoDistill ? 'pending' : chat.distill, updatedAt: Date.now() });
    store.save();
    emit('brain:changed', { reason: 'chat', addedNotes: notes.map((n) => n.id) });
    return { ok: true, chatId: chat.id, message: msg };
  } catch (err) {
    const error = friendlyError(err);
    if (partial.trim()) {
      const msg = reply({ role: 'assistant', content: partial, provider, model, note: error });
      return { ok: false, chatId: chat.id, error, message: msg };
    }
    return { ok: false, chatId: chat.id, error };
  } finally {
    active.delete(chat.id);
  }
}

// ---------------------------------------------------------------- "All": every AI answers, the best one is shown
const ALL_GRACE_MS = 30000; // after the first answer arrives, how long to wait for the rest

async function sendAll({ chatId, newChatId, text, attached, from, msgId, resume }) {
  const candidates = Object.keys(PROVIDERS).filter(ready);
  if (!candidates.length) return { ok: false, needsKey: settings.defaultProvider, error: 'Set up at least one AI in Settings first (subscription or API key).' };
  let refs;
  try { refs = resume ? resume.images || [] : saveMessageImages(attached); } catch (err) { return { ok: false, error: err.message }; }
  if (!text && !refs.length) return { ok: false, error: 'Nothing to send.' };

  const chat = ensureChat(chatId, text || imageTitle(refs), 'all', 'all', newChatId);
  if (active.has(chat.id)) return { ok: false, chatId: chat.id, error: 'This chat is still answering. Wait for it to finish, or stop it first.' };
  const { userMsg, history, reply } = beginTurn(chat, { text, refs, from, msgId, resume });
  const aiHistory = withImageData(history);
  const ctx = brain.buildContext(store, {
    query: text, history, chatId: chat.id, userName: settings.name,
    assistantLabel: '{{ASSISTANT}}', recall: settings.brain.recall,
  });
  emit('chat:start', { chatId: chat.id, userMessage: userMsg, provider: 'all', recalled: ctx.recalledIds, chat, candidates, resumed: !!resume });

  const ac = new AbortController();
  active.set(chat.id, ac);
  const results = {};
  const controllers = {};
  const status = (provider, state, extra = {}) => emit('chat:all', { chatId: chat.id, provider, state, ...extra });

  try {
    const runs = candidates.map(async (p) => {
      const c = new AbortController();
      controllers[p] = c;
      ac.signal.addEventListener('abort', () => c.abort(), { once: true });
      status(p, 'running');
      const t0 = Date.now();
      try {
        const system = ctx.system.replace('{{ASSISTANT}}', `${PROVIDERS[p].label} (made by ${PROVIDERS[p].vendor})`);
        const res = await runAI({ provider: p, system, messages: aiHistory, signal: c.signal });
        if (!res.text.trim()) throw new Error('It replied with nothing.');
        results[p] = { ok: true, ...res, ms: Date.now() - t0 };
        status(p, 'done', { ms: results[p].ms });
      } catch (err) {
        if (!results[p]) results[p] = { ok: false, error: friendlyError(err) };
        status(p, 'failed', { error: results[p].error });
      }
    });

    // Wait for everyone, but once one answer is in, give the slower ones only a grace period.
    await new Promise((resolve) => {
      let left = runs.length;
      let grace = null;
      const finish = () => { clearTimeout(grace); resolve(); };
      for (const r of runs) {
        r.then(() => {
          left -= 1;
          if (!left) return finish();
          if (!grace && Object.values(results).some((x) => x.ok)) {
            grace = setTimeout(() => {
              for (const p of candidates) if (!results[p]) { results[p] = { ok: false, error: 'Too slow this time.' }; controllers[p].abort(); }
              finish();
            }, ALL_GRACE_MS);
          }
        });
      }
    });

    if (ac.signal.aborted) return { ok: false, chatId: chat.id, error: 'Stopped.' };
    const ok = candidates.filter((p) => results[p]?.ok);
    if (!ok.length) {
      const why = candidates.map((p) => `${PROVIDERS[p].label}: ${results[p]?.error || 'no answer'}`).join(' · ');
      return { ok: false, chatId: chat.id, error: `None of your AIs could answer right now. ${why}` };
    }

    let winner = ok[0];
    let reason = '';
    if (ok.length === 1) {
      reason = `Only ${PROVIDERS[winner].label} answered this time.`;
    } else {
      status(null, 'judging');
      try {
        ({ winner, reason } = await judgeAnswers(text || `(the user sent ${refs.length === 1 ? 'an image' : `${refs.length} images`} without text)`, history, ok.map((p) => ({ provider: p, text: results[p].text, ms: results[p].ms }))));
      } catch (err) {
        winner = ok.includes(settings.defaultProvider) ? settings.defaultProvider : ok[0];
        reason = `Picked automatically (the comparison didn't finish: ${friendlyError(err)}).`;
      }
    }

    const best = results[winner];
    const { text: clean, notes } = saveNoteBlocks(best.text, chat.id, winner);
    const did = takeActions(clean, winner, chat.id);
    const msg = reply({
      role: 'assistant', content: did.text, provider: winner, model: best.model, ...viaLabel(winner, best), note: best.note || undefined,
      ...(notes.length ? { notes } : {}), ...(did.results.length ? { actions: did.results } : {}),
      all: {
        winner, reason,
        candidates: candidates.map((p) => ({ provider: p, ok: !!results[p]?.ok, error: results[p]?.ok ? undefined : results[p]?.error, ms: results[p]?.ms })),
        alternatives: ok.filter((p) => p !== winner).map((p) => ({
          provider: p, model: results[p].model, ...viaLabel(p, results[p]), content: brain.extractNoteBlocks(results[p].text).text,
        })),
      },
    });
    store.updateChat(chat.id, { provider: winner, distill: settings.brain.autoDistill ? 'pending' : chat.distill, updatedAt: Date.now() });
    store.save();
    emit('brain:changed', { reason: 'chat', addedNotes: notes.map((n) => n.id) });
    return { ok: true, chatId: chat.id, message: msg };
  } finally {
    active.delete(chat.id);
  }
}

// ---------------------------------------------------------------- questions that waited for this PC
// Asked on the phone while this PC was off. They're kept in chat.asks (saved with the brain, so a
// restart doesn't lose them) and answered one at a time, oldest first.
let asking = false;
let askTimer = null;
const askTries = new Map(); // message id -> failed tries
const scheduleAsks = (ms = 500) => { clearTimeout(askTimer); askTimer = setTimeout(tickAsks, ms); };

async function tickAsks() {
  if (asking) return;
  const waiting = store.chats.filter((c) => c.asks?.length);
  if (!waiting.length) return;
  const chat = waiting.find((c) => !active.has(c.id));
  if (!chat) return scheduleAsks(5000);
  const ask = chat.asks[0];
  const done = (patch = {}) => { store.updateChat(chat.id, { ...patch, asks: (chat.asks || []).filter((a) => a.msgId !== ask.msgId) }); store.save(); emit('brain:changed', { reason: 'chat' }); };
  const all = store.getMessages(chat.id);
  const q = all.find((m) => m.id === ask.msgId);
  if (!q || turns.answered(all, ask.msgId)) { done(); return scheduleAsks(); }
  const provider = ask.provider === 'all' || ready(ask.provider) ? ask.provider : [settings.defaultProvider, ...Object.keys(PROVIDERS)].find(ready);
  if (!provider) return scheduleAsks(60000); // no AI set up right now: keep it waiting
  asking = true;
  try {
    const r = await sendMessage({ chatId: chat.id, provider, resume: q });
    if (store.byId.get(chat.id) !== chat) return; // deleted meanwhile
    if (r.ok || r.message || r.error === 'Stopped.') done();
    else {
      const n = (askTries.get(ask.msgId) || 0) + 1;
      askTries.set(ask.msgId, n);
      if (n >= 3) {
        // say so in the chat rather than leaving the question hanging
        store.insertMessages(chat.id, [{ id: uid('m'), role: 'assistant', content: '', provider: provider === 'all' ? undefined : provider, at: Date.now(), note: `This question waited for your PC, but it couldn't be answered: ${r.error}` }], ask.msgId);
        done();
      } else return scheduleAsks(30000);
    }
  } finally { asking = false; }
  scheduleAsks();
}

/** Ask one AI to compare anonymised, shuffled answers and pick the best for the user. */
async function judgeAnswers(question, history, answers) {
  // The fastest AI that answered does the judging, to keep the wait short.
  const order = answers.slice().sort(() => Math.random() - 0.5);
  const letters = 'ABCDEFG';
  const judgeProvider = answers.slice().sort((a, b) => (a.ms || 0) - (b.ms || 0))[0].provider;
  const recent = history.slice(-5, -1).map((m) => `${m.role === 'user' ? 'User' : 'Assistant'}: ${String(m.content).slice(0, 600)}`).join('\n');
  const prompt = [
    recent ? `Earlier in the conversation:\n<context>\n${recent}\n</context>` : '',
    `The user now asked:\n<question>\n${question}\n</question>`,
    'Candidate answers from different AI assistants:',
    ...order.map((a, i) => `<answer id="${letters[i]}">\n${String(a.text).slice(0, 7000)}\n</answer>`),
    `Pick the single answer that serves the user best: correct, actually useful for what they asked (the best idea, or the one best suited to the job), clear, and not padded. Return only JSON: {"best": "<letter>", "reason": "<one short sentence on why it's the best, without mentioning letters>"}`,
  ].filter(Boolean).join('\n\n');
  const res = await runAI({
    provider: judgeProvider,
    system: 'You compare answers from several AI assistants and pick the one that is best for the user. You are impartial: judge only the content.',
    messages: [{ role: 'user', content: prompt }],
    task: true,
  });
  const m = String(res.text).match(/\{[\s\S]*\}/);
  if (!m) throw new Error('no verdict returned');
  const verdict = JSON.parse(m[0]);
  const idx = letters.indexOf(String(verdict.best || '').trim().toUpperCase().charAt(0));
  if (idx < 0 || idx >= order.length) throw new Error('unclear verdict');
  return { winner: order[idx].provider, reason: String(verdict.reason || '').slice(0, 300) };
}

// ---------------------------------------------------------------- app updates
// Installed copies (from the GitHub release's Setup.exe) update themselves from new GitHub releases.
// A copy run from source, or built with `npm run package`, has no app-update.yml and can't.
let update = { state: 'idle' };
let updater = null;
function setUpdate(u) { update = { ...u, version: app.getVersion() }; emit('update:status', update); }
function getUpdater() {
  if (updater) return updater;
  if (!app.isPackaged || !fs.existsSync(path.join(process.resourcesPath, 'app-update.yml'))) return null;
  updater = require('electron-updater').autoUpdater;
  updater.on('checking-for-update', () => setUpdate({ state: 'checking' }));
  updater.on('update-not-available', () => setUpdate({ state: 'none', checkedAt: Date.now() }));
  updater.on('update-available', (i) => setUpdate({ state: 'downloading', next: i.version, percent: 0 }));
  updater.on('download-progress', (p) => setUpdate({ state: 'downloading', next: update.next, percent: Math.round(p.percent) }));
  updater.on('update-downloaded', (i) => {
    setUpdate({ state: 'ready', next: i.version });
    emit('toast', { text: `Nexus ${i.version} is ready. Restart from Settings → Updates.`, kind: 'gold', update: true });
  });
  updater.on('error', (err) => setUpdate({ state: 'error', error: String(err?.message || err).split('\n')[0] }));
  return updater;
}
function checkForUpdates() {
  const u = getUpdater();
  if (!u) setUpdate({ state: 'unsupported' });
  else if (!['checking', 'downloading', 'ready'].includes(update.state)) u.checkForUpdates().catch(() => {}); // 'error' event reports it
  return { ...update, version: app.getVersion() };
}

// ---------------------------------------------------------------- reminders
// Windows only shows notifications for apps whose Start Menu shortcut carries the app's ID.
function ensureStartMenuShortcut() {
  if (process.platform !== 'win32' || !app.isPackaged) return;
  const lnk = path.join(app.getPath('appData'), 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Nexus.lnk');
  const want = { target: process.execPath, cwd: path.dirname(process.execPath), appUserModelId: 'com.nexus.brain', icon: process.execPath, iconIndex: 0, description: 'Nexus - your AI second brain' };
  try {
    const cur = fs.existsSync(lnk) ? shell.readShortcutLink(lnk) : null;
    if (!cur || cur.appUserModelId !== want.appUserModelId || cur.target !== want.target) shell.writeShortcutLink(lnk, cur ? 'replace' : 'create', want);
  } catch (err) { console.error('shortcut update failed:', err.message); }
}

function checkReminders() {
  const now = Date.now();
  const due = (store.notes || []).filter((n) => n.remindAt && n.remindAt <= now && !n.remindedAt);
  if (!due.length) return;
  for (const n of due) {
    store.updateNote(n.id, { remindedAt: now });
    if (!CAPTURE && Notification.isSupported()) {
      const notif = new Notification({ title: `Reminder: ${n.title || 'Note'}`, body: String(n.body || '').replace(/\s+/g, ' ').slice(0, 180), icon: path.join(__dirname, 'build', 'icon.ico') });
      notif.on('click', () => { if (win) { if (win.isMinimized()) win.restore(); win.show(); win.focus(); emit('note:open', { id: n.id }); } });
      notif.show();
    }
    emit('toast', { text: `Reminder: ${n.title || 'Note'}`, kind: 'gold', noteId: n.id });
  }
  store.save();
  emit('brain:changed', { reason: 'reminder' });
}

// ---------------------------------------------------------------- distill queue
let distilling = false;
let distillTimer = null;
const scheduleDistill = (ms = 8000) => { clearTimeout(distillTimer); distillTimer = setTimeout(tickDistill, ms); };

async function tickDistill() {
  if (distilling) return;
  const now = Date.now();
  const llm = brainLLM();
  const next = llm && store.chats.find((c) =>
    (c.distill === 'pending' && now - Math.max(c.updatedAt, c.mergedAt || 0) > 20000 && !active.has(c.id) && !c.asks?.length) || c.distill === 'queued');
  if (!next) return scheduleDistill(8000);
  distilling = true;
  const queued = store.chats.filter((c) => c.distill === 'queued').length;
  emit('distill:status', { busy: true, chatId: next.id, title: next.title, queued });
  try {
    const res = await brain.distillChat(store, next, llm.call, { userName: settings.name });
    emit('brain:changed', { reason: 'distill', added: res.added, updated: res.updated, chatId: next.id });
  } catch (err) {
    const msg = friendlyError(err);
    const retry = /rate limit/i.test(msg);
    store.updateChat(next.id, { distill: retry ? next.distill : 'error', distillError: msg });
    if (!retry) toast(`Couldn't distill "${next.title}": ${msg}`, 'error');
  } finally {
    distilling = false;
    const more = store.chats.filter((c) => c.distill === 'queued').length;
    emit('distill:status', { busy: false, queued: more });
    scheduleDistill(more ? 1200 : 8000);
  }
}

// ---------------------------------------------------------------- inbox (MCP writes)
const agentSaved = (it, id, text) => { if (it.agentRun) agents?.savedEntry(it.agentRun, { id, text }); };
function processInbox() {
  const items = store.drainInbox();
  if (!items.length) return;
  const added = [];
  for (const it of items) {
    // a connected agent asked Nexus to show something (show_in_nexus)
    if (it.type === 'show') {
      const list = [];
      if (it.query || it.topic || it.kind || it.from || it.to) list.push({ do: 'show', query: it.query, topic: it.topic, kind: it.kind, from: it.from, to: it.to });
      if (it.view) list.push({ do: 'open', view: it.view });
      const { results } = actions.runActions(store, list, { by: 'mcp' });
      emit('app:actions', { results, by: 'An agent' });
      if (win && !win.isVisible()) win.show();
      continue;
    }
    if (it.type === 'memory' && it.text) {
      const dup = store.memories.find((m) => jaccard(m.text, it.text) >= 0.62);
      if (dup) { store.updateMemory(dup.id, { text: it.text }); agentSaved(it, dup.id, it.text); continue; }
      const c = store.ensureCluster(it.cluster || 'Reference notes');
      added.push(store.addMemory({ text: it.text, clusterId: c.id, importance: it.importance || 3, origin: it.origin || 'mcp' }).id);
      agentSaved(it, added[added.length - 1], it.text);
    }
    if (it.type === 'note' && (it.title || it.body)) {
      const n = store.addNote({
        title: it.title || 'Note', body: it.body || '', pinned: !!it.pinned,
        remindAt: it.remindAt || null, source: it.source || 'mcp', clusterId: store.ensureCluster(it.cluster || 'Notes').id,
      });
      added.push(n.id);
      agentSaved(it, n.id, n.title);
    }
    if (it.type === 'note-append' && it.id) {
      const n = store.byId.get(it.id);
      if (n?.type === 'note') { store.updateNote(n.id, { body: `${n.body.replace(/\s+$/, '')}\n\n${it.text}` }); agentSaved(it, n.id, n.title); }
    }
    if (it.type === 'conversation') {
      const c = store.ensureCluster(it.cluster || 'Reference notes');
      const label = brain.SOURCE_LABEL[it.source] || it.source || 'another app';
      const chat = store.createChat({ title: it.title, source: it.source || 'mcp', provider: null });
      const body = [`**Saved from ${label}**`, it.summary, ...(it.keyPoints?.length ? ['', ...it.keyPoints.map((k) => `- ${k}`)] : [])].join('\n');
      store.setMessages(chat.id, [{ id: uid('m'), role: 'assistant', content: body, at: Date.now() }]);
      store.updateChat(chat.id, { summary: it.summary, clusterId: c.id, distill: 'done', distilledAt: Date.now() });
      agentSaved(it, chat.id, it.title);
      for (const k of it.keyPoints || []) {
        if (store.memories.some((m) => jaccard(m.text, k) >= 0.62)) continue;
        added.push(store.addMemory({ text: k, clusterId: c.id, origin: it.source || 'mcp', sources: [chat.id] }).id);
      }
    }
  }
  store.save();
  emit('brain:changed', { reason: 'inbox', added });
  if (added.length) toast(`${added.length} new ${added.length === 1 ? 'memory' : 'memories'} from a connected app`);
}

// ---------------------------------------------------------------- import
// Claude's export arrives as a download list plus separate zips; look for the zips next to
// the list and in Downloads (browsers add " (1)" to repeats).
function findDownloaded(filename, nearDir) {
  const dirs = [...new Set([nearDir, app.getPath('downloads')].filter(Boolean))];
  const stem = filename.replace(/\.zip$/i, '');
  for (const d of dirs) {
    let names = [];
    try { names = fs.readdirSync(d); } catch { continue; }
    const hit = names
      .filter((n) => n === filename || (n.startsWith(stem) && /^( ?\(\d+\))?\.zip$/i.test(n.slice(stem.length))))
      .map((n) => path.join(d, n))
      .sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs)[0];
    if (hit) return hit;
  }
  return null;
}

function addImportedMemories(mems) {
  let added = 0, dup = 0;
  for (const m of mems) {
    const text = String(m.text || '').trim();
    if (text.length < 8) continue;
    if (store.memories.some((x) => jaccard(x.text, text) >= 0.62)) { dup++; continue; }
    const c = store.ensureCluster(m.cluster || 'About me');
    store.addMemory({ text, clusterId: c.id, kind: m.kind || 'fact', importance: m.importance || 3, origin: m.source || 'manual' });
    added++;
  }
  return { added, dup };
}

async function importFile(file, { depth = 0 } = {}) {
  const name = path.basename(file);
  emit('import:progress', { stage: 'reading', name });
  let parsed;
  try { parsed = parseExport(file); } catch (err) { return { ok: false, error: err.message }; }

  // A download list: import whichever of its zips are already downloaded.
  const missing = [];
  if (parsed.manifest && depth === 0) {
    for (const f of parsed.manifest.files) {
      if (/light_metadata|frames/i.test(f.category || f.filename) && !/conversation|memor|project/i.test(f.filename)) continue; // account info / UI frames
      const hit = findDownloaded(f.filename, path.dirname(file));
      if (!hit) { missing.push(f); continue; }
      try {
        const sub = parseExport(hit);
        parsed.conversations.push(...sub.conversations);
        parsed.memories.push(...sub.memories);
        parsed.notes.push(...sub.notes);
        parsed.seen.push(...sub.seen.map((s) => `${f.filename} → ${s}`));
      } catch (err) { parsed.seen.push(`${f.filename}: ${err.message}`); }
    }
  }

  let added = 0, updated = 0, skipped = 0;
  const bySource = {};
  for (const c of parsed.conversations) {
    bySource[c.source] = (bySource[c.source] || 0) + 1;
    const msgs = c.messages.map((m) => ({
      id: uid('m'), role: m.role, content: m.content, at: m.at || c.createdAt,
      ...(m.role === 'assistant' ? { provider: c.source } : {}),
    }));
    const existing = store.findChatByExternal(c.source, c.externalId);
    if (existing) {
      if (msgs.length > existing.messageCount) {
        store.setMessages(existing.id, msgs);
        store.updateChat(existing.id, { distill: existing.distill === 'done' ? 'imported' : existing.distill, updatedAt: c.updatedAt || existing.updatedAt });
        updated++;
      } else skipped++;
      continue;
    }
    const chat = store.createChat({
      title: c.title, source: c.source, provider: c.source, model: c.model || null,
      createdAt: c.createdAt, importedFrom: name, externalId: c.externalId,
    });
    store.setMessages(chat.id, msgs);
    chat.updatedAt = c.updatedAt || chat.updatedAt;
    brain.heuristicFile(store, chat);
    added++;
  }

  const mem = addImportedMemories(parsed.memories);

  let notesAdded = 0;
  for (const n of parsed.notes) {
    if ((store.notes || []).some((x) => x.title === n.title && x.source === n.source)) continue;
    const note = store.addNote({ title: n.title, body: n.body, source: n.source || 'you', clusterId: store.ensureCluster('Projects').id });
    if (n.createdAt) note.createdAt = n.createdAt;
    notesAdded++;
  }

  store.save();
  emit('brain:changed', { reason: 'import' });
  const pending = store.chats.filter((c) => c.distill === 'imported').length;
  const found = parsed.conversations.length + parsed.memories.length + parsed.notes.length;
  if (!found && !missing.length) {
    return { ok: false, error: `Nothing to import in ${name}. ${parsed.seen.slice(0, 6).join(' · ')}`, seen: parsed.seen };
  }
  return {
    ok: true, added, updated, skipped, total: parsed.conversations.length, bySource, pending,
    memoriesAdded: mem.added, memoriesDup: mem.dup, notesAdded, seen: parsed.seen,
    manifest: parsed.manifest ? { path: file, missing } : null,
  };
}

// ---------------------------------------------------------------- MCP connections
function mcpCommand() {
  return { command: process.execPath, args: [MCP_SERVER], env: { ELECTRON_RUN_AS_NODE: '1' } };
}

function claudeDesktopConfigPath() {
  const candidates = [path.join(process.env.APPDATA || '', 'Claude', 'claude_desktop_config.json')];
  const pk = path.join(process.env.LOCALAPPDATA || '', 'Packages');
  try {
    for (const d of fs.readdirSync(pk)) {
      if (/^Claude_/i.test(d)) candidates.unshift(path.join(pk, d, 'LocalCache', 'Roaming', 'Claude', 'claude_desktop_config.json'));
    }
  } catch {}
  return candidates.find((p) => fs.existsSync(path.dirname(p))) || candidates[candidates.length - 1];
}

function mergeMcpConfig(file) {
  let cfg = {};
  try { cfg = JSON.parse(fs.readFileSync(file, 'utf8')); } catch {}
  cfg.mcpServers = { ...(cfg.mcpServers || {}), nexus: mcpCommand() };
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(cfg, null, 2));
  return file;
}

function runClaudeCode() {
  return new Promise((resolve) => {
    const { command, args } = mcpCommand();
    const q = (s) => `"${s}"`;
    const cmd = `claude mcp add nexus --scope user --env ELECTRON_RUN_AS_NODE=1 -- ${q(command)} ${args.map(q).join(' ')}`;
    const child = spawn(cmd, { shell: true, windowsHide: true });
    let out = '';
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { out += d; });
    child.on('error', (e) => resolve({ ok: false, error: e.message, cmd }));
    child.on('close', (code) => resolve(code === 0 ? { ok: true, out, cmd } : { ok: false, error: out.trim() || `exit ${code}`, cmd }));
  });
}

// ---------------------------------------------------------------- agents
// Tasks you give an AI from the Agents screen (src/agents). Each runs through the same signed-in
// command-line tools as the chats, but with real tools, in the folder you picked; Nexus answers
// its permission questions, or passes them on to you.
const { AgentRuns } = require('./src/agents/runs');
const watch = require('./src/agents/watch');
let agents = null;
const agentSends = new Map(); // run id -> timer, so a busy agent doesn't flood the window

function setUpAgents() {
  const tell = (title, run, body) => {
    if (CAPTURE || !Notification.isSupported() || (win?.isFocused() && win.isVisible())) return;
    const n = new Notification({ title, body, icon: path.join(__dirname, 'build', 'icon.ico') });
    n.on('click', () => { showWindow(); emit('agents:open', { id: run.id }); });
    n.show();
  };
  agents = new AgentRuns({
    dir: path.join(app.getPath('userData'), 'agents'),
    store: () => store,
    userName: () => settings.name,
    mcp: () => { const m = mcpCommand(); return { ...m, env: { ...m.env, NEXUS_DATA_DIR: store.dir } }; },
    onChange: (run) => {
      if (agentSends.has(run.id)) return;
      agentSends.set(run.id, setTimeout(() => {
        agentSends.delete(run.id);
        emit('agents:changed', { run: agents.get(run.id), runs: agents.list() });
      }, run.steps.length > 150 ? 400 : 120));
    },
    onAsk: (run, ask) => tell(`${PROVIDERS[run.provider].label} needs your OK`, run, ask.kind === 'command' ? `Run: ${ask.command}` : run.title),
    onFinish: (run) => { if (run.status !== 'stopped') tell(run.status === 'done' ? 'Task finished' : 'Task did not finish', run, run.title); },
  });
}

/** Which AIs can take a task now, and what's missing for the others. */
async function agentTools() {
  const missing = Object.keys(PROVIDERS).filter((id) => !subStatus[id]);
  await Promise.all(missing.map((id) => refreshSubStatus(id)));
  return Object.fromEntries(Object.keys(PROVIDERS).map((id) => {
    const s = subStatus[id] || {};
    const tool = CLI[id].tool;
    const why = id === 'gemini' && tool !== 'Antigravity CLI' ? 'Needs Antigravity CLI' : !s.installed ? `${tool} isn't installed` : !s.signedIn ? `${tool} isn't signed in` : null;
    return [id, { label: PROVIDERS[id].label, tool, plan: s.plan || null, ok: !why, why }];
  }));
}

function wireAgents() {
  const guard = (fn) => async (_, a) => { try { return { ok: true, ...(await fn(a || {})) }; } catch (err) { return { ok: false, error: err.message }; } };
  const folders = () => {
    const seen = new Map();
    for (const r of agents.list()) if (!r.nexusOnly && !seen.has(r.folder.toLowerCase()) && fs.existsSync(r.folder)) seen.set(r.folder.toLowerCase(), r.folder);
    return [...seen.values()].slice(0, 6);
  };
  handle('agents:list', guard(() => ({ runs: agents.list(), outside: watch.outside(agents.sessions()), folders: folders() })));
  handle('agents:tools', guard(async () => ({ tools: await agentTools() })));
  handle('agents:get', guard(({ id }) => (/^(cc|cx):/.test(id) ? watch.outsideSteps(id) : { run: agents.get(id) })));
  handle('agents:start', guard((a) => ({ run: agents.start({ ...a, model: settings.providers[a.provider]?.subModel || '', effort: PROVIDERS[a.provider] ? subEffort(a.provider) : '' }) })));
  handle('agents:say', guard(({ id, text }) => ({ run: agents.say(id, text) })));
  handle('agents:stop', guard(({ id }) => ({ run: agents.stop(id) })));
  handle('agents:answer', guard(({ id, ask, answer }) => ({ run: agents.answer(id, ask, answer) })));
  handle('agents:remove', guard(({ id }) => ({ removed: agents.remove(id) })));
  handle('agents:pick', guard(async ({ what }) => {
    const r = await dialog.showOpenDialog(win, what === 'files'
      ? { title: 'Files for this task', properties: ['openFile', 'multiSelections'] }
      : { title: 'Where should the agent work?', properties: ['openDirectory'] });
    return { paths: r.canceled ? [] : r.filePaths };
  }));
  handle('agents:reveal', guard(({ id, file }) => {
    const run = agents.get(id);
    if (!run) return {};
    if (file) shell.showItemInFolder(path.resolve(run.folder, file)); else shell.openPath(run.folder);
    return {};
  }));
}

// ---------------------------------------------------------------- Live import
// Brings in the Claude Code and Codex sessions on this computer, then keeps watching for new
// ones. Reading them uses no AI; distilling them into memories is a separate, optional step.
const recorder = require('./src/recorder');
let recTimer = null;
let recWatchers = [];
let recBusy = false;
let recDebounce = null;

function upsertRecorded(id, src, conv) {
  const msgs = conv.messages.map((m) => ({
    id: uid('m'), role: m.role, content: m.content, at: m.at || conv.createdAt,
    ...(m.role === 'assistant' ? { provider: src.provider } : {}),
  }));
  const auto = !!settings.recordLive.autoDistill;
  const existing = store.findChatByExternal(id, conv.externalId);
  const linked = store.folderTopic(conv.cwd);
  if (existing) {
    if (conv.cwd && !existing.cwd) {
      existing.cwd = conv.cwd;
      if (linked && existing.clusterBy !== 'you') Object.assign(existing, { clusterId: linked.id, clusterBy: 'you' });
    }
    if (msgs.length <= existing.messageCount) return 'same';
    store.setMessages(existing.id, msgs);
    const distill = existing.distill === 'done' || existing.distill === 'imported' ? (auto ? 'queued' : 'imported') : existing.distill;
    store.updateChat(existing.id, { updatedAt: conv.updatedAt || Date.now(), distill });
    return 'updated';
  }
  const chat = store.createChat({
    title: conv.title, source: id, provider: src.provider, createdAt: conv.createdAt,
    importedFrom: `Live import · ${src.label}`, externalId: conv.externalId,
  });
  store.setMessages(chat.id, msgs);
  chat.updatedAt = conv.updatedAt || chat.updatedAt;
  chat.cwd = conv.cwd || null;
  if (linked) Object.assign(chat, { clusterId: linked.id, clusterBy: 'you' });
  if (auto) chat.distill = 'queued';
  brain.heuristicFile(store, chat);
  return 'added';
}

function recordStatus() {
  const meta = store?.meta?.recordLive || {};
  const rl = settings.recordLive;
  let line = 'Live import is off';
  if (rl.on) {
    const last = meta.last;
    if (recBusy) line = 'Importing · catching up…';
    else if (last && (last.added || last.updated)) {
      const n = last.added + last.updated;
      line = `Caught up ${n} ${n === 1 ? 'chat' : 'chats'} from ${Object.keys(last.bySource || {}).join(' and ') || 'your tools'}`;
    } else line = 'Importing · nothing new yet';
  }
  return { on: !!rl.on, line, lastScanAt: meta.lastScanAt || null, last: meta.last || null, sources: availableSources(), chosen: rl.sources, autoDistill: !!rl.autoDistill };
}
let availCache = { at: 0, list: [] };
function availableSources() {
  if (Date.now() - availCache.at > 20000) availCache = { at: Date.now(), list: recorder.available() };
  return availCache.list;
}

async function recordTick() {
  if (recBusy || !settings.recordLive.on || !store) return;
  recBusy = true;
  emit('record:status', recordStatus());
  try {
    const meta = (store.meta.recordLive ||= { seen: {} });
    meta.seen ||= {};
    if (!meta.cwdKept) { meta.seen = {}; meta.cwdKept = true; } // read every session once more to learn the folder it ran in
    const t = await recorder.scan({ sources: settings.recordLive.sources, seen: meta.seen, upsert: upsertRecorded, skip: (id) => !!agents?.sessions().has(id) });
    meta.lastScanAt = Date.now();
    if (t.added || t.updated) {
      meta.last = { ...t, at: Date.now() };
      store.save();
      emit('brain:changed', { reason: 'record' });
      if (settings.recordLive.autoDistill) scheduleDistill(2000);
    } else store.saveSoon();
  } catch (err) {
    console.error('Live import:', err.message);
  } finally {
    recBusy = false;
    emit('record:status', recordStatus());
    updateTrayMenu();
  }
}

function startRecording() {
  stopRecording();
  if (!settings.recordLive.on) return;
  recordTick();
  recTimer = setInterval(recordTick, 90 * 1000);
  for (const [id, src] of Object.entries(recorder.SOURCES)) {
    if (!settings.recordLive.sources[id] || !fs.existsSync(src.root)) continue;
    try {
      recWatchers.push(fs.watch(src.root, { recursive: true }, () => {
        clearTimeout(recDebounce);
        recDebounce = setTimeout(recordTick, 4000);
      }));
    } catch {}
  }
}

function stopRecording() {
  clearInterval(recTimer);
  recTimer = null;
  for (const w of recWatchers) { try { w.close(); } catch {} }
  recWatchers = [];
}

function setRecordLive(on) {
  settings.recordLive.on = !!on;
  saveSettings();
  if (on) startRecording(); else stopRecording();
  emit('record:status', recordStatus());
  emit('settings:changed', publicSettings());
  updateTrayMenu();
}

// ---------------------------------------------------------------- tray
// Closing the window keeps Nexus in the tray, so reminders and Live import keep going.
let tray = null;
let quitting = false;

function showWindow() {
  if (!win) return;
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

function command(name) { showWindow(); emit('app:command', name); }

function buildTray() {
  if (tray || CAPTURE) return;
  const { Tray, nativeImage } = require('electron');
  const img = nativeImage.createFromPath(path.join(__dirname, 'build', 'icon.ico'));
  tray = new Tray(img.isEmpty() ? img : img.resize({ width: 16, height: 16, quality: 'best' }));
  tray.setToolTip('Nexus');
  tray.on('click', showWindow);
  updateTrayMenu();
}

function updateTrayMenu() {
  if (!tray) return;
  const { Menu } = require('electron');
  const status = recordStatus();
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Open Nexus', click: showWindow },
    { label: 'New note', accelerator: 'CmdOrCtrl+Shift+N', click: () => command('note') },
    { label: 'Command palette…', accelerator: 'CmdOrCtrl+K', click: () => command('palette') },
    { label: 'When you wrote', click: () => command('when') },
    { type: 'separator' },
    { label: 'Import files…', click: () => command('import') },
    { label: 'Live import', type: 'checkbox', checked: status.on, click: (item) => setRecordLive(item.checked) },
    { label: status.line, enabled: false },
    { type: 'separator' },
    { label: 'Settings…', accelerator: 'CmdOrCtrl+,', click: () => command('settings') },
    { label: 'Quit Nexus', accelerator: 'CmdOrCtrl+Q', click: () => { quitting = true; app.quit(); } },
  ]));
}

// ---------------------------------------------------------------- devices & sync
// Your Nexus account lives on this PC. Phones sign in to it (QR code, or email + password) and
// then stay in sync live: the PC numbers every change and each device catches up from where it
// left off, sending its own edits back (made offline too). AI replies on the phone run here,
// on your subscriptions, and stream to the phone as they're written.
const HUB_HOST = flag('hub-host');           // tests: --hub-host=127.0.0.1 keeps sync off the network
const HUB_PORT = Number(flag('hub-port')) || 0;
const RELEASE_DIR = path.join(__dirname, 'mobile', 'release');
let hubError = null;
let pwKeyCache = null;
let hubFingerprint = '';

async function sealSecret(text) {
  return encAvailable ? `enc:${(await safeStorage.encryptStringAsync(String(text))).toString('base64')}` : `raw:${Buffer.from(String(text)).toString('base64')}`;
}
async function openSecret(v) {
  if (!v) return null;
  if (v.startsWith('enc:')) return (await safeStorage.decryptStringAsync(Buffer.from(v.slice(4), 'base64'))).result;
  if (v.startsWith('raw:')) return Buffer.from(v.slice(4), 'base64').toString('utf8');
  return null;
}

const devices = {
  get: (id) => settings.devices.find((d) => d.id === id) || null,
  add: (d) => { settings.devices.push(d); saveSettings(); },
  touch: (id, patch) => { const d = devices.get(id); if (d) { Object.assign(d, patch); saveSettingsSoon(); } },
  remove: (id) => { settings.devices = settings.devices.filter((d) => d.id !== id); saveSettings(); },
};

/** What a phone needs to know about your AIs (never the keys). */
function aiSummary() {
  const providers = {};
  const all = publicSettings().providers;
  for (const id of Object.keys(PROVIDERS)) {
    const o = phonework.offer(all[id]);
    providers[id] = {
      label: PROVIDERS[id].label, vendor: PROVIDERS[id].vendor, ready: ready(id),
      mode: settings.providers[id].mode || 'api', model: modelLabel(id), apiModel: settings.providers[id].model, apiEffort: settings.providers[id].effort,
      via: viaSub(id) ? (subStatus[id]?.plan || CLI[id].tool) : 'API key', using: { name: o.name, effort: phonework.EFFORT_NAMES[o.effort] || '' },
    };
  }
  const llm = brainLLM();
  return { providers, defaultProvider: settings.defaultProvider, distiller: llm ? llm.label : null };
}

/** Every model and effort each AI offers right now, for the picker on a phone. */
async function modelOffers(only) {
  const out = {};
  await Promise.all(Object.keys(PROVIDERS).filter((id) => !only || id === only).map(async (id) => {
    if (viaSub(id) && !subStatus[id]) await refreshSubStatus(id);
    const got = !viaSub(id) && getKey(id) ? await HANDLERS['models:list'](null, id) : null;
    out[id] = phonework.offer(publicSettings().providers[id], got?.models, got?.error);
  }));
  return out;
}

/** The brain as sync entries, small and important things first (see syncindex.js). */
function* syncEntries() {
  yield ['meta:profile', { name: settings.name, account: settings.account ? { name: settings.account.name, email: settings.account.email } : null, pcName: settings.account?.pcName || '' }];
  yield ['meta:ai', aiSummary()];
  if (store.meta.twin) yield ['meta:twin', store.meta.twin];
  for (const c of store.clusters) yield [`cl:${c.id}`, c];
  for (const n of store.notes || []) yield [`note:${n.id}`, n];
  for (const m of store.memories) {
    const { recalls, lastRecalledAt, ...doc } = m; // recall counts change all the time and phones don't need them
    yield [`mem:${m.id}`, doc];
  }
  for (const s of store.seeds || []) yield [`seed:${s.id}`, s];
  for (const c of store.chats) yield [`chat:${c.id}`, c];
  for (const c of store.chats) yield [`msgs:${c.id}`, undefined, `${c.messageCount}|${c.msgRev || 0}`];
}
function loadSyncDoc(k) {
  if (!k.startsWith('msgs:')) return null;
  const id = k.slice(5);
  return store.byId.get(id)?.type === 'chat' ? { chatId: id, messages: store.getMessages(id) } : null;
}

function releaseInfo() {
  if (hub) return hub.releaseInfo();
  try {
    const j = JSON.parse(fs.readFileSync(path.join(RELEASE_DIR, 'latest.json'), 'utf8'));
    return { versionName: j.versionName, versionCode: j.versionCode, builtAt: j.builtAt || null, notes: j.notes || [] };
  } catch { return null; }
}

function syncStatus() {
  const acc = settings.account;
  const addrs = localAddresses();
  const base = { addresses: addrs, tailscale: addrs.find((a) => a.kind === 'tailscale')?.ip || null, app: releaseInfo() };
  if (!acc) return { ...base, account: null };
  const online = hub ? hub.online() : new Set();
  return {
    ...base,
    account: { name: acc.name, email: acc.email, createdAt: acc.createdAt, pcName: acc.pcName },
    on: settings.sync.on !== false, running: !!hub?.port, port: hub?.port || null, error: hubError,
    fingerprint: hubFingerprint,
    devices: settings.devices.map((d) => ({
      id: d.id, name: d.name, model: d.model, platform: d.platform, appVersion: d.appVersion, appBuild: d.appBuild,
      createdAt: d.createdAt, lastSeenAt: d.lastSeenAt, how: d.how, online: online.has(d.id),
    })).sort((a, b) => (b.lastSeenAt || 0) - (a.lastSeenAt || 0)),
  };
}
const pushSyncStatus = () => emit('sync:status', syncStatus());

async function startHub() {
  if (hub || !settings.account || settings.sync.on === false) return;
  const acc = settings.account;
  hubError = null;
  try {
    const priv = await L.importPrivate(await openSecret(acc.keys.priv));
    pwKeyCache = await openSecret(acc.pw.key);
    hubFingerprint = await L.fingerprint(acc.keys.pub);
    const h = new Hub({
      keys: { priv, pub: acc.keys.pub },
      account: () => {
        const a = settings.account || acc;
        return { name: a.name, email: a.email, hubId: a.hubId, pcName: a.pcName, pwSalt: a.pw.salt, pwIters: a.pw.iters };
      },
      pwKey: () => pwKeyCache,
      devices,
      collect: syncEntries,
      loadDoc: loadSyncDoc,
      rpc: remoteCall,
      indexFile: path.join(store.dir, 'sync-index.json'),
      releaseDir: RELEASE_DIR,
      onChange: (what, dev) => {
        pushSyncStatus();
        if (what === 'paired') {
          toast(`${dev.name} is linked. It's syncing now.`, 'gold');
          emit('sync:paired', { id: dev.id, name: dev.name });
        }
      },
    });
    await h.start({ port: HUB_PORT || settings.sync.port || L.DEFAULT_PORT, host: HUB_HOST || '0.0.0.0', discovery: !HUB_HOST });
    hub = h;
    console.log(`sync hub on ${HUB_HOST || '0.0.0.0'}:${hub.port}`);
  } catch (err) {
    hubError = err.message;
    console.error('sync hub failed to start:', err.message);
  }
  pushSyncStatus();
}
function stopHub() { if (hub) { hub.stop(); hub = null; } pushSyncStatus(); }

async function createAccount({ name, email, password, pcName, sync = true }) {
  email = L.normalizeEmail(email);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) throw new Error('Enter a valid email address.');
  if (String(password || '').length < 8) throw new Error('Use at least 8 characters for your password.');
  const salt = L.randomB64u(16);
  const pwKey = await L.passwordKey(password, salt, L.PW_ITERS);
  const keys = await L.generateHubKeys();
  const who = String(name || settings.name).trim().slice(0, 40) || settings.name;
  settings.account = {
    name: who, email, createdAt: Date.now(), hubId: `hub_${L.randomB64u(9)}`,
    pcName: String(pcName || '').trim().slice(0, 40) || `${who.split(' ')[0]}'s PC`,
    pw: { salt, iters: L.PW_ITERS, key: await sealSecret(pwKey) },
    keys: { pub: keys.pub, priv: await sealSecret(keys.priv) },
  };
  settings.devices = [];
  settings.sync.on = !!sync;
  saveSettings();
  await startHub();
  return syncStatus();
}

// ---- signing in to Nexus on this PC. The account is the one Devices & sync uses; it lives only here.
// shortcut: a gate in front of the window, not encryption; the brain's files on disk stay readable.
let signedIn = false;
const authState = () => ({ account: !!settings.account, signedIn: !settings.account ? false : signedIn || (!!settings.stayIn && !settings.helloLock), name: settings.account?.name || '', email: settings.account?.email || '', stayIn: !!settings.stayIn, hello: !!settings.helloLock });

/** Windows Hello (PIN, fingerprint or face), through the WinRT UserConsentVerifier in src/hello.ps1. */
function hello(mode, message = 'Unlock Nexus') {
  if (process.platform !== 'win32') return Promise.resolve('DeviceNotPresent');
  return new Promise((resolve) => {
    require('child_process').execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', path.join(__dirname, 'src', 'hello.ps1'), mode, message],
      { windowsHide: true, timeout: 120000 }, (err, out) => resolve(err ? 'Error' : String(out).trim().split(/\s+/).pop() || 'Error'));
  });
}
const HELLO_ERR = { Canceled: 'Windows Hello was cancelled.', NotConfiguredForUser: 'Set up a Windows Hello PIN first (Windows Settings → Accounts → Sign-in options).', DeviceNotPresent: 'Windows Hello isn’t available on this PC.', DisabledByPolicy: 'Windows Hello is turned off on this PC by policy.', RetriesExhausted: 'Too many tries. Try again in a moment.', DeviceBusy: 'Windows Hello is busy. Try again.' };
const helloFail = (r) => { throw new Error(HELLO_ERR[r] || 'Windows Hello couldn’t confirm it’s you.'); };
async function signIn({ email, password, stayIn }) {
  const acc = settings.account;
  if (!acc) throw new Error('Create your account first.');
  const key = await L.passwordKey(password, acc.pw.salt, acc.pw.iters);
  if (L.normalizeEmail(email) !== acc.email || key !== await openSecret(acc.pw.key)) throw new Error('That email and password don’t match this account.');
  signedIn = true;
  settings.stayIn = !!stayIn;
  saveSettings();
  return authState();
}

async function changePassword(password) {
  if (!settings.account) throw new Error('Create your account first.');
  if (String(password || '').length < 8) throw new Error('Use at least 8 characters for your password.');
  const salt = L.randomB64u(16);
  const key = await L.passwordKey(password, salt, L.PW_ITERS);
  settings.account.pw = { salt, iters: L.PW_ITERS, key: await sealSecret(key) };
  pwKeyCache = key;
  saveSettings();
}

// ---- what a linked device may do. Most requests are the same ones this window makes.
const REMOTE_OK = new Set([
  'chat:messages', 'chat:send', 'chat:stop', 'chat:rename', 'chat:delete', 'chat:distill',
  'memory:add', 'memory:update', 'memory:delete', 'note:add', 'note:update', 'note:delete',
  'action:undo', 'action:resolveShow', 'seeds:generate', 'seeds:update', 'seeds:writeBack', 'seeds:delete',
  'twin:rebuild', 'cluster:synthesize', 'import:distillAll',
]);
const ID_ONLY = new Set(['chat:messages', 'chat:stop', 'chat:delete', 'chat:distill', 'memory:delete', 'note:delete', 'action:undo', 'seeds:delete', 'cluster:synthesize']);
const DELETES = { 'chat:delete': 'chat', 'note:delete': 'note', 'memory:delete': 'memory', 'seeds:delete': 'seed' };
const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const b64bytes = (b64) => Buffer.from(String(b64 || ''), 'base64');

/** An edit to a note from another device, merged with any edit made here in the meantime. */
function remoteNoteUpdate(device, { id, patch = {}, prev = null, full = null }) {
  const ctx = { remote: device };
  const n = store.byId.get(id);
  if (!n || n.type !== 'note') {
    // deleted elsewhere while this device was editing it: keep the edit rather than lose it
    if (!full) return null;
    const note = store.addNote({ id, title: full.title || '', body: full.body || '', pinned: !!full.pinned, remindAt: full.remindAt || null, clusterId: store.ensureCluster(full.cluster || 'Notes').id, source: 'you' });
    note.madeOn = device.name;
    store.save();
    emit('brain:changed', { reason: 'sync' });
    return note;
  }
  const current = (f) => (f === 'cluster' ? store.clusters.find((c) => c.id === n.clusterId)?.name || '' : n[f]);
  const apply = {};
  let otherBody = null;
  for (const [f, v] of Object.entries(patch)) {
    if (!['title', 'body', 'pinned', 'remindAt', 'cluster'].includes(f)) continue;
    // changed here and there to different things: for the text keep both; otherwise the newer edit wins
    if (f === 'body' && prev && 'body' in prev && !same(current('body'), prev.body) && !same(current('body'), v)) { otherBody = v; continue; }
    apply[f] = v;
  }
  const r = Object.keys(apply).length ? HANDLERS['note:update'](ctx, { id, patch: apply }) : n;
  if (otherBody != null) {
    const copy = store.addNote({ title: `${n.title || 'Note'} (from ${device.name})`, body: otherBody, clusterId: n.clusterId, source: 'you' });
    copy.madeOn = device.name;
    copy.conflictOf = n.id;
    store.save();
    toast(`"${n.title || 'A note'}" was edited here and on ${device.name} at the same time, so both versions are kept.`, 'gold');
    emit('brain:changed', { reason: 'sync', addedNotes: [copy.id] });
  }
  return r;
}

async function remoteCall(device, method, a) {
  const ctx = { remote: device };
  const args = a && typeof a === 'object' ? a : {};
  switch (method) {
    case 'hub:info': return { ai: aiSummary(), app: releaseInfo() };
    case 'device:rename': {
      const name = String(args.name || '').trim().slice(0, 60);
      if (name) { devices.touch(device.id, { name }); saveSettings(); pushSyncStatus(); }
      return { name: devices.get(device.id)?.name };
    }
    case 'app:latest': return releaseInfo();
    case 'app:ticket': {
      const info = hub?.releaseInfo();
      if (!info) throw new Error('There is no app update on your PC right now.');
      const ticket = hub.newTicket(device.id);
      return { ...info, path: `/app/${ticket}/Nexus-${info.versionName}.apk` };
    }
    case 'image:get': {
      const p = images.imagePath(store.dir, args.file);
      if (!p) throw new Error('Unknown image.');
      const buf = await fs.promises.readFile(p);
      return { file: args.file, mime: images.sniff(buf), b64: buf.toString('base64') };
    }
    case 'image:put': { // an image added to a note on the phone (offline too) keeps the name it was given there
      const file = String(args.file || '');
      const p = images.imagePath(store.dir, file);
      if (!p) throw new Error('Bad image name.');
      if (fs.existsSync(p)) return { file, existed: true };
      const buf = b64bytes(args.b64);
      const mime = images.sniff(buf);
      if (!mime || images.MIME[file.split('.').pop()] !== mime) throw new Error("That isn't a PNG, JPG, GIF or WebP image.");
      if (buf.length > 20 * 1024 * 1024) throw new Error('That image is too large (20 MB max).');
      fs.mkdirSync(path.dirname(p), { recursive: true });
      fs.writeFileSync(p, buf);
      return { file };
    }
    case 'image:save': return HANDLERS['image:save'](ctx, { name: args.name, w: args.w, h: args.h, data: b64bytes(args.b64) });
    case 'chat:send':
      return HANDLERS['chat:send'](ctx, {
        chatId: args.chatId || null, newChatId: args.newChatId, msgId: args.msgId, text: args.text, provider: args.provider, from: device.name,
        images: (Array.isArray(args.images) ? args.images : []).map((im) => ({ name: im.name, w: im.w, h: im.h, data: b64bytes(im.b64) })),
      });
    case 'note:add':
    case 'memory:add':
      if (args.id && store.byId.has(args.id)) return store.byId.get(args.id); // sent twice after a dropped connection
      break;
    case 'note:update': return remoteNoteUpdate(device, args);
    // ---- what the phone did on its own while this PC was out of reach (src/phonesync.js)
    case 'chat:append':
    case 'chat:ask': {
      const opts = { autoDistill: settings.brain.autoDistill, busy: active.has(args.id) };
      const r = method === 'chat:ask' ? phonesync.queueAsk(store, device, args, opts) : phonesync.mergeTurn(store, device, args, opts);
      if (r.need) return r;
      store.save();
      emit('brain:changed', { reason: 'sync' });
      if (r.waiting) scheduleAsks();
      return r;
    }
    case 'chat:distilled': {
      const r = phonesync.applyPhoneMemories(store, args);
      store.save();
      emit('brain:changed', { reason: 'distill', added: r.added, updated: r.updated, chatId: args.id });
      return r;
    }
    case 'chat:queueDistill':
      if (store.byId.get(args.id)?.type === 'chat') { store.updateChat(args.id, { distill: 'queued' }); scheduleDistill(1000); }
      return true;
    // ---- the model and effort each AI uses, the same choice as in this PC's chat box
    case 'ai:models': return { providers: await modelOffers() };
    case 'ai:choose': {
      const p = args.provider;
      if (!PROVIDERS[p]) throw new Error('Unknown AI.');
      HANDLERS['settings:update'](ctx, phonework.pick(p, (await modelOffers(p))[p], args));
      emit('settings:changed', publicSettings());
      return { providers: await modelOffers(p) };
    }
    // ---- agents: the tasks run here; a phone can watch them, answer them and give new ones
    case 'agents:list': {
      const r = await HANDLERS[method](ctx);
      return r.ok ? { ...r, runs: phonework.runList(r.runs), folders: phonework.foldersFor(r.folders, r.outside, fs.existsSync) } : r;
    }
    case 'agents:get': {
      const r = await HANDLERS[method](ctx, { id: String(args.id || '') });
      return 'run' in r ? { ...r, run: phonework.runWhole(r.run, args.have) } : r.steps ? { ...r, ...phonework.trimSteps(r.steps, args.have) } : r;
    }
    case 'agents:start': {
      const folder = String(args.folder || '');
      if (!args.nexusOnly) { // a new folder is only ever added on this PC
        const r = await remoteCall(device, 'agents:list');
        if (!r.folders?.includes(folder)) throw new Error('Pick one of the folders on the list. New ones are added on your PC.');
      }
      const r = await HANDLERS[method](ctx, { task: String(args.task || '').slice(0, 20000), provider: args.provider, folder, nexusOnly: !!args.nexusOnly, access: args.access, notes: (Array.isArray(args.notes) ? args.notes : []).slice(0, 20) });
      return { ok: r.ok, error: r.error, id: r.run?.id };
    }
    case 'agents:say':
    case 'agents:stop':
    case 'agents:answer':
    case 'agents:remove': {
      const r = await HANDLERS[method](ctx, { id: String(args.id || ''), text: String(args.text || '').slice(0, 20000), ask: args.ask, answer: args.answer });
      return { ok: r.ok, error: r.error };
    }
    case 'agents:tools': return HANDLERS[method](ctx);
    case 'memory:update': {
      const patch = phonesync.memoryPatch(store, args);
      if (!patch) { store.save(); return true; }
      args.patch = patch;
      break;
    }
    default: break;
  }
  if (!REMOTE_OK.has(method)) throw new Error(`${method || 'That'} isn't available from a linked device.`);
  if (DELETES[method] && store.byId.get(args.id)?.type !== DELETES[method]) return true; // already gone
  if (DELETES[method] && phonesync.changedSince(store.byId.get(args.id), args.was)) return { kept: true };
  if (method === 'chat:delete') active.get(args.id)?.abort();
  return HANDLERS[method](ctx, ID_ONLY.has(method) ? args.id : args);
}

// ---------------------------------------------------------------- IPC
// Every handler is registered here; the ones in REMOTE_OK can also be called by a linked device.
const HANDLERS = {};
const handle = (ch, fn) => { HANDLERS[ch] = fn; ipcMain.handle(ch, fn); };

function wireIPC() {
  const tryAuth = async (fn) => { try { return { ok: true, ...(await fn()) }; } catch (err) { return { ok: false, error: err.message }; } };
  handle('auth:state', () => authState());
  handle('auth:signup', (_, p = {}) => tryAuth(async () => {
    if (settings.account) throw new Error('This PC already has a Nexus account. Sign in instead.');
    await createAccount({ ...p, sync: false }); // sync (and its firewall prompt) waits until a phone is linked
    settings.name = settings.account.name;
    settings.stayIn = !!p.stayIn;
    signedIn = true;
    saveSettings();
    emit('settings:changed', publicSettings());
    return authState();
  }));
  handle('auth:signin', (_, p = {}) => tryAuth(() => signIn(p)));
  handle('auth:helloAvailable', async () => (await hello('check')) === 'Available');
  handle('auth:hello', () => tryAuth(async () => {
    if (win && !win.isDestroyed()) win.focus();
    const r = await hello('verify', 'Unlock Nexus');
    if (r !== 'Verified') helloFail(r);
    signedIn = true;
    return authState();
  }));
  handle('auth:setHello', (_, on) => tryAuth(async () => {
    const r = await hello('verify', on ? 'Use Windows Hello to open Nexus' : 'Stop asking for Windows Hello');
    if (r !== 'Verified') helloFail(r);
    settings.helloLock = !!on;
    saveSettings();
    return authState();
  }));
  handle('auth:signout', () => { signedIn = false; settings.stayIn = false; saveSettings(); return authState(); });
  handle('auth:reset', (_, { password } = {}) => tryAuth(async () => { await changePassword(password); signedIn = true; return authState(); }));
  handle('update:status', () => ({ ...update, version: app.getVersion() }));
  handle('update:check', () => checkForUpdates());
  handle('update:install', () => { if (update.state === 'ready') { quitting = true; getUpdater().quitAndInstall(true, true); } return true; });
  handle('brain:get', () => snapshot());
  handle('chat:messages', (_, id) => store.getMessages(id));
  handle('chat:send', (_, p) => sendMessage(p));
  handle('chat:stop', (_, id) => { active.get(id)?.abort(); return true; });
  handle('chat:rename', (_, { id, title }) => { store.updateChat(id, { title, autoTitle: false }); emit('brain:changed', { reason: 'edit' }); return true; });
  handle('chat:topic', (_, { id, cluster }) => {
    store.updateChat(id, { clusterId: store.ensureCluster(cluster).id, clusterBy: 'you' });
    store.save();
    emit('brain:changed', { reason: 'edit' });
    return true;
  });
  handle('cluster:create', (_, name) => {
    try { const c = store.createCluster(name); store.save(); emit('brain:changed', { reason: 'edit' }); return { ok: true, id: c.id }; } catch (err) { return { ok: false, error: err.message }; }
  });
  handle('cluster:folder', async (_, { id, folder, browse }) => {
    if (browse) {
      const pick = await dialog.showOpenDialog(win, { title: 'Which project folder belongs to this topic?', properties: ['openDirectory'] });
      if (pick.canceled) return { ok: false, canceled: true };
      folder = pick.filePaths[0];
    }
    try { const r = store.linkFolder(id, folder); store.save(); emit('brain:changed', { reason: 'edit' }); return { ok: true, ...r }; } catch (err) { return { ok: false, error: err.message }; }
  });
  handle('cluster:delete', (_, { id, into }) => {
    try { const r = store.deleteCluster(id, into); store.save(); emit('brain:changed', { reason: 'delete' }); return { ok: true, into: r.into.name, moved: r.moved }; } catch (err) { return { ok: false, error: err.message }; }
  });
  handle('chat:delete', (_, id) => {
    const files = store.getMessages(id).flatMap((m) => (m.images || []).map((im) => im.file));
    store.deleteChat(id);
    images.deleteImages(store.dir, files);
    emit('brain:changed', { reason: 'delete' });
    return true;
  });

  // Images for notes are saved as soon as they're added; chat images are saved on send.
  handle('image:save', (_, im) => {
    try { const ref = images.saveImage(store.dir, im || {}); return { ok: true, ...ref, url: images.urlFor(ref.file) }; } catch (err) { return { ok: false, error: err.message }; }
  });
  // Bytes of a stored image, so a note's images can be attached to a new chat.
  handle('image:read', (_, file) => {
    const p = images.imagePath(store.dir, file);
    if (!p) return null;
    try { const buf = fs.readFileSync(p); return { mime: images.sniff(buf), data: new Uint8Array(buf) }; } catch { return null; }
  });
  handle('chat:distill', async (_, id) => {
    const chat = store.byId.get(id);
    const llm = brainLLM();
    if (!chat) return { ok: false, error: 'Chat not found' };
    if (!llm) return { ok: false, error: 'Add an API key in Settings so Nexus can distill memories.' };
    try {
      emit('distill:status', { busy: true, chatId: id, title: chat.title });
      const res = await brain.distillChat(store, chat, llm.call, { userName: settings.name });
      emit('brain:changed', { reason: 'distill', added: res.added, updated: res.updated, chatId: id });
      return { ok: true, ...res };
    } catch (err) {
      return { ok: false, error: friendlyError(err) };
    } finally {
      emit('distill:status', { busy: false, queued: store.chats.filter((c) => c.distill === 'queued').length });
    }
  });

  handle('memory:add', (e, { id, text, cluster, importance }) => {
    const c = store.ensureCluster(cluster || 'Reference notes');
    const m = store.addMemory({ id: e?.remote ? id : undefined, text, clusterId: c.id, importance: importance || 3, origin: 'manual' });
    store.save();
    emit('brain:changed', { reason: 'manual', added: [m.id] });
    return m;
  });
  handle('memory:update', (_, { id, patch }) => {
    const allowed = {};
    if (typeof patch.text === 'string') allowed.text = patch.text.trim();
    if (patch.cluster) { allowed.clusterId = store.ensureCluster(patch.cluster).id; allowed.clusterBy = 'you'; }
    if (patch.importance) allowed.importance = Math.max(1, Math.min(5, +patch.importance));
    if (typeof patch.pinned === 'boolean') allowed.pinned = patch.pinned;
    const m = store.updateMemory(id, allowed, { by: 'you' });
    store.save();
    emit('brain:changed', { reason: 'edit' });
    return m;
  });
  handle('memory:delete', (_, id) => { store.deleteMemory(id); store.save(); emit('brain:changed', { reason: 'delete' }); return true; });

  const notePatch = (p = {}) => {
    const out = {};
    if (typeof p.title === 'string') out.title = p.title.slice(0, 140);
    if (typeof p.body === 'string') out.body = p.body;
    if (typeof p.pinned === 'boolean') out.pinned = p.pinned;
    if (p.cluster) out.clusterId = store.ensureCluster(p.cluster).id;
    if ('remindAt' in p) { out.remindAt = p.remindAt ? Number(p.remindAt) : null; out.remindedAt = null; }
    return out;
  };
  handle('note:add', (e, p = {}) => {
    const n = store.addNote({ ...notePatch(p), id: e?.remote ? p.id : undefined, clusterId: store.ensureCluster(p.cluster || 'Notes').id, source: 'you' });
    if (e?.remote) n.madeOn = e.remote.name;
    store.save();
    emit('brain:changed', { reason: 'note', addedNotes: [n.id] });
    return n;
  });
  handle('note:update', (_, { id, patch }) => {
    const n = store.updateNote(id, notePatch(patch));
    store.save();
    emit('brain:changed', { reason: 'note-edit' });
    return n;
  });
  handle('record:scan', async () => { await recordTick(); return recordStatus(); });
  handle('action:undo', (_, id) => {
    const r = actions.undo(store, String(id || ''));
    if (r.ok) emit('brain:changed', { reason: 'undo' });
    return r;
  });
  // light entries the same way your AI does (used by search in the palette)
  handle('action:resolveShow', (_, a) => actions.resolveShow(store, a || {}));

  handle('note:delete', (_, id) => {
    const n = store.byId.get(id);
    const mine = n?.type === 'note' ? images.noteImages(n.body).map((x) => x.file) : [];
    store.deleteNote(id);
    store.save();
    // remove its images unless another note embeds the same file
    const elsewhere = new Set((store.notes || []).flatMap((x) => images.noteImages(x.body).map((i) => i.file)));
    images.deleteImages(store.dir, mine.filter((f) => !elsewhere.has(f)));
    emit('brain:changed', { reason: 'delete' });
    return true;
  });

  // ---- the loop: seeds grown from the record, tested, and written back
  handle('seeds:generate', async () => {
    const llm = brainLLM();
    if (!llm) return { ok: false, error: 'Set up an AI first (subscription or API key).' };
    try {
      const made = await brain.generateSeeds(store, llm.call, { userName: settings.name });
      emit('brain:changed', { reason: 'seeds' });
      return { ok: true, seeds: made, by: llm.label };
    } catch (err) { return { ok: false, error: friendlyError(err) }; }
  });
  handle('seeds:update', (_, { id, patch = {} }) => {
    const allowed = {};
    if (['untested', 'testing', 'held', 'dead_end'].includes(patch.status)) allowed.status = patch.status;
    if (typeof patch.chatId === 'string') allowed.chatId = patch.chatId;
    if (typeof patch.text === 'string' && patch.text.trim()) allowed.text = patch.text.trim().slice(0, 300);
    const seed = store.updateSeed(id, allowed);
    store.save();
    emit('brain:changed', { reason: 'seeds' });
    return seed;
  });
  handle('seeds:writeBack', (_, { id, outcome, held }) => {
    try {
      const r = brain.writeBackSeed(store, id, { outcome, held: !!held });
      emit('brain:changed', { reason: 'writeback', added: [r.memory.id] });
      return { ok: true, ...r };
    } catch (err) { return { ok: false, error: err.message }; }
  });
  handle('seeds:delete', (_, id) => { store.deleteSeed(id); store.save(); emit('brain:changed', { reason: 'seeds' }); return true; });

  // ---- the twin: a portrait rebuilt from the record
  handle('twin:rebuild', async () => {
    const llm = brainLLM();
    if (!llm) return { ok: false, error: 'Set up an AI first (subscription or API key).' };
    try {
      const twin = await brain.rebuildTwin(store, llm.call, { userName: settings.name });
      store.meta.twin.by = llm.label;
      store.save();
      emit('brain:changed', { reason: 'twin' });
      return { ok: true, twin: store.meta.twin };
    } catch (err) { return { ok: false, error: friendlyError(err) }; }
  });

  handle('cluster:synthesize', async (_, id) => {
    const llm = brainLLM();
    if (!llm) return { ok: false, error: 'Add an API key in Settings first.' };
    try {
      const summary = await brain.synthesizeCluster(store, id, llm.call, { userName: settings.name });
      emit('brain:changed', { reason: 'synth' });
      return { ok: true, summary };
    } catch (err) { return { ok: false, error: friendlyError(err) }; }
  });

  handle('settings:get', () => publicSettings());
  handle('settings:update', (_, patch) => {
    if (typeof patch.name === 'string' && patch.name.trim()) settings.name = patch.name.trim().slice(0, 40);
    if (PROVIDERS[patch.defaultProvider]) settings.defaultProvider = patch.defaultProvider;
    if (patch.models) for (const [p, m] of Object.entries(patch.models)) if (PROVIDERS[p] && m) settings.providers[p].model = String(m);
    if (patch.subModels) for (const [p, m] of Object.entries(patch.subModels)) if (PROVIDERS[p]) settings.providers[p].subModel = clean(m);
    if (patch.efforts) for (const [p, e] of Object.entries(patch.efforts)) if (PROVIDERS[p]) settings.providers[p].effort = EFFORTS.includes(e) ? e : '';
    if (patch.subEfforts) for (const [p, e] of Object.entries(patch.subEfforts)) if (PROVIDERS[p]) settings.providers[p].subEffort = EFFORTS.includes(e) ? e : '';
    // an effort the new model doesn't have goes back to normal instead of waiting unseen
    for (const [p, v] of Object.entries(settings.providers)) {
      if (!apiEfforts(p, v.model).includes(v.effort)) v.effort = '';
      v.subEffort = subEffort(p);
    }
    if (patch.brain) settings.brain = { ...settings.brain, ...patch.brain };
    if (typeof patch.keepInTray === 'boolean') settings.keepInTray = patch.keepInTray;
    hub?.scheduleScan();
    if (patch.recordLive) {
      const r = patch.recordLive;
      if (r.sources) for (const [k, v] of Object.entries(r.sources)) if (k in settings.recordLive.sources) settings.recordLive.sources[k] = !!v;
      if (typeof r.autoDistill === 'boolean') settings.recordLive.autoDistill = r.autoDistill;
      if (typeof r.on === 'boolean' && r.on !== settings.recordLive.on) { saveSettings(); setRecordLive(r.on); }
      else if (settings.recordLive.on && r.sources) startRecording();
    }
    saveSettings();
    return publicSettings();
  });
  handle('settings:setKey', async (_, { provider, key }) => {
    if (!PROVIDERS[provider]) return publicSettings();
    await setKey(provider, key);
    saveSettings();
    scheduleDistill(1000);
    return publicSettings();
  });
  handle('settings:setMode', async (_, { provider, mode }) => {
    if (!PROVIDERS[provider] || !['api', 'subscription'].includes(mode)) return publicSettings();
    settings.providers[provider].mode = mode;
    if (settings.brain.provider === provider) settings.brain.model = ''; // model names differ between the two routes
    saveSettings();
    if (mode === 'subscription') await refreshSubStatus(provider);
    scheduleDistill(1000);
    return publicSettings();
  });
  handle('cli:status', async (_, provider) => {
    await refreshSubStatus(PROVIDERS[provider] ? provider : undefined);
    return publicSettings();
  });
  handle('cli:signIn', (_, provider) => openSignIn(provider));
  handle('cli:install', (_, provider) => openInstall(provider));
  handle('models:list', async (_, provider) => {
    try { return { ok: true, models: await listModels(provider, getKey(provider)) }; } catch (err) { return { ok: false, error: friendlyError(err) }; }
  });

  handle('import:pick', async () => {
    const r = await dialog.showOpenDialog(win, {
      title: 'Import ChatGPT, Claude or Gemini history',
      properties: ['openFile', 'multiSelections'],
      filters: [{ name: 'Chat exports', extensions: ['zip', 'json', 'jsonl', 'html', 'htm', 'md', 'txt'] }, { name: 'All files', extensions: ['*'] }],
    });
    if (r.canceled) return { ok: false, canceled: true };
    const results = [];
    for (const f of r.filePaths) results.push({ file: path.basename(f), ...(await importFile(f)) });
    return { ok: true, results };
  });
  handle('import:file', async (_, file) => ({ ok: true, results: [{ file: path.basename(file), ...(await importFile(file)) }] }));
  // Paste memories copied from Claude / ChatGPT / Gemini settings: one per line or paragraph
  handle('import:pasteMemories', (_, { text, source }) => {
    const { memoriesFromText } = require('./src/importers');
    const mems = memoriesFromText(String(text || ''), { source: ['claude', 'openai', 'gemini'].includes(source) ? source : 'manual', cluster: 'About me' });
    const r = addImportedMemories(mems);
    store.save();
    emit('brain:changed', { reason: 'import', added: [] });
    return { ok: true, ...r, found: mems.length };
  });
  handle('import:distillAll', () => {
    let n = 0;
    for (const c of store.chats) if (c.distill === 'imported' || c.distill === 'error') { c.distill = 'queued'; n++; }
    store.save();
    scheduleDistill(300);
    const llm = brainLLM();
    return { queued: n, llm: llm ? llm.label : null, viaSubscription: llm ? viaSub(llm.provider) : false };
  });
  handle('import:pause', () => {
    for (const c of store.chats) if (c.distill === 'queued') c.distill = 'imported';
    store.save();
    return true;
  });

  handle('connect:claudeDesktop', () => {
    try { const f = mergeMcpConfig(claudeDesktopConfigPath()); return { ok: true, file: f }; } catch (err) { return { ok: false, error: err.message }; }
  });
  handle('connect:geminiCli', () => {
    try { const f = mergeMcpConfig(path.join(os.homedir(), '.gemini', 'settings.json')); return { ok: true, file: f }; } catch (err) { return { ok: false, error: err.message }; }
  });
  handle('connect:claudeCode', () => runClaudeCode());
  handle('brief:copy', () => {
    const text = brain.memoryBrief(store, settings.name);
    clipboard.writeText(text);
    return { ok: true, chars: text.length };
  });
  handle('clipboard:write', (_, text) => { clipboard.writeText(String(text)); return true; });

  // ---- backups (this PC only: none of these are in REMOTE_OK)
  const backupTry = async (fn) => { try { return { ok: true, ...(await fn()) }; } catch (err) { return { ok: false, error: err.message }; } };
  handle('backup:status', () => backups.status());
  handle('backup:now', () => backupTry(() => { store.save(); return backups.run({ force: true }); }));
  handle('backup:set', (_, { auto, drive, pick } = {}) => backupTry(async () => {
    const b = settings.backup;
    if (typeof auto === 'boolean') b.auto = auto;
    if (pick || (drive === true && !b.folder)) {
      const r = await dialog.showOpenDialog(win, { title: 'Where should backups be copied? Pick a folder that syncs to your drive, or one on another disk', defaultPath: b.folder || process.env.OneDrive || os.homedir(), properties: ['openDirectory', 'createDirectory'] });
      if (r.canceled) return backups.status();
      const inside = path.relative(app.getPath('userData'), r.filePaths[0]);
      if (!inside.startsWith('..') && !path.isAbsolute(inside)) throw new Error('That folder is inside Nexus\'s own data. Pick one on your drive instead.');
      b.folder = r.filePaths[0];
      b.drive = true;
    } else if (typeof drive === 'boolean') b.drive = drive;
    saveSettings();
    return b.drive && (drive || pick) ? backups.run() : backups.status();
  }));
  let pickedBackup = null; // a file chosen in the dialog; the page only ever names listed ones
  const backupFile = (ref) => (ref?.where === 'file' ? pickedBackup : backups.pathOf(ref || {}));
  handle('backup:pick', async () => {
    const r = await dialog.showOpenDialog(win, { title: 'Choose a Nexus backup', defaultPath: backups.driveDir || undefined, properties: ['openFile'], filters: [{ name: 'Nexus backups', extensions: ['gz'] }] });
    if (r.canceled) return { ok: false, canceled: true };
    pickedBackup = r.filePaths[0];
    return backupTry(async () => ({ name: path.basename(pickedBackup), where: 'file', info: (await readBackup(pickedBackup)).info }));
  });
  handle('backup:inspect', (_, ref) => backupTry(async () => {
    const file = backupFile(ref);
    if (!file) throw new Error('That backup is no longer there.');
    return { info: (await readBackup(file)).info };
  }));
  handle('backup:restore', (_, ref) => backupTry(async () => {
    const file = backupFile(ref);
    if (!file) throw new Error('That backup is no longer there.');
    store.save();
    const info = await backups.stage(file);
    setTimeout(() => { app.relaunch(); quitting = true; app.quit(); }, 400);
    return { info };
  }));
  handle('backup:openFolder', (_, where) => shell.openPath((where === 'drive' && backups.driveDir) || backups.dir));
  handle('app:startNotice', () => { const n = startNotice; startNotice = null; return n; });

  // ---- tidy up: repeats, disagreements and out-of-date memories
  const tidied = (r) => { if (r.ok) emit('brain:changed', { reason: 'tidy' }); return r; };
  handle('tidy:scan', () => { const llm = brainLLM(); return { ...tidy.findIssues(store), ai: llm ? { label: llm.label, requests: tidy.aiBatches(store).length } : null }; });
  handle('tidy:merge', (_, { keep, ids } = {}) => tidied(tidy.merge(store, String(keep), Array.isArray(ids) ? ids.map(String) : [])));
  handle('tidy:forget', (_, id) => tidied(tidy.forget(store, String(id))));
  handle('tidy:dismiss', (_, key) => tidied(tidy.dismiss(store, key)));
  let tidyBusy = false;
  handle('tidy:ai', async () => {
    const llm = brainLLM();
    if (!llm) return { ok: false, error: 'Set up an AI first (subscription or API key).' };
    if (tidyBusy) return { ok: false, error: 'It is already checking.' };
    tidyBusy = true;
    try { return { ok: true, found: await tidy.aiCheck(store, llm.call, { by: llm.label.split(' · ')[0], onProgress: (i, n) => emit('tidy:progress', { i, n }) }) }; }
    catch (err) { return { ok: false, error: friendlyError(err) }; }
    finally { tidyBusy = false; }
  });

  // ---- review and boards (neither changes a memory, so nothing else needs telling)
  handle('review:due', () => review.dueNow(store));
  handle('review:grade', (_, { id, how } = {}) => review.grade(store, String(id), String(how)));
  handle('boards:save', (_, b) => boards.save(store, b));
  handle('boards:remove', (_, id) => boards.remove(store, String(id)));

  handle('data:openFolder', () => shell.openPath(store.dir));
  handle('data:export', async () => {
    const r = await dialog.showSaveDialog(win, { title: 'Export your Nexus brain', defaultPath: `nexus-brain-${new Date().toISOString().slice(0, 10)}.json` });
    if (r.canceled) return { ok: false };
    const data = { ...store.snapshot(), exportedAt: Date.now(), messages: Object.fromEntries(store.chats.map((c) => [c.id, store.getMessages(c.id)])) };
    fs.writeFileSync(r.filePath, JSON.stringify(data, null, 2));
    return { ok: true, file: r.filePath };
  });
  handle('app:fullscreen', () => { win.setFullScreen(!win.isFullScreen()); return win.isFullScreen(); });
  handle('app:openExternal', (_, url) => {
    if (/^https:\/\//.test(url)) shell.openExternal(url);
    return true;
  });

  // ---- devices & sync
  const tryIt = async (fn) => { try { return { ok: true, ...(await fn()) }; } catch (err) { return { ok: false, error: err.message }; } };
  handle('sync:status', () => syncStatus());
  handle('sync:create', (_, p = {}) => tryIt(() => createAccount(p)));
  handle('sync:password', (_, { password }) => tryIt(async () => { await changePassword(password); return syncStatus(); }));
  handle('sync:pair', async () => {
    if (!hub) return { ok: false, error: hubError || 'Sync is off.' };
    const { code, expiresAt } = hub.newPairCode();
    const url = hub.pairUrl(code);
    const svg = await require('qrcode').toString(url, { type: 'svg', errorCorrectionLevel: 'M', margin: 1, color: { dark: '#000000', light: '#ffffff' } });
    return { ok: true, url, svg, expiresAt, fingerprint: hubFingerprint, addrs: hub.linkAddrs(), port: hub.port };
  });
  handle('sync:revoke', (_, id) => { hub ? hub.revoke(id) : devices.remove(id); pushSyncStatus(); return syncStatus(); });
  handle('sync:renameDevice', (_, { id, name }) => {
    const n = String(name || '').trim().slice(0, 60);
    if (n) { devices.touch(id, { name: n }); saveSettings(); }
    return syncStatus();
  });
  handle('sync:account', (_, p = {}) => {
    if (!settings.account) return syncStatus();
    if (typeof p.pcName === 'string' && p.pcName.trim()) settings.account.pcName = p.pcName.trim().slice(0, 40);
    if (typeof p.name === 'string' && p.name.trim()) settings.account.name = p.name.trim().slice(0, 40);
    saveSettings();
    hub?.scheduleScan();
    return syncStatus();
  });
  handle('sync:toggle', async (_, on) => {
    settings.sync.on = !!on;
    saveSettings();
    if (on) await startHub(); else stopHub();
    return syncStatus();
  });
  handle('sync:signOutAll', () => { for (const d of [...settings.devices]) (hub ? hub.revoke(d.id) : devices.remove(d.id)); pushSyncStatus(); return syncStatus(); });
  handle('sync:showApk', () => {
    const apk = path.join(RELEASE_DIR, 'Nexus.apk');
    if (fs.existsSync(apk)) shell.showItemInFolder(apk); else shell.openPath(RELEASE_DIR);
    return true;
  });
  handle('sync:remove', () => {
    stopHub();
    settings.account = null;
    settings.devices = [];
    pwKeyCache = null;
    saveSettings();
    return syncStatus();
  });
}

// ---------------------------------------------------------------- window
function createWindow() {
  win = new BrowserWindow({
    width: CAPTURE ? Number(flag('capture-width')) || 1600 : 1480,
    height: CAPTURE ? Number(flag('capture-height')) || 1000 : 940,
    minWidth: 900,
    minHeight: 600,
    show: false,
    backgroundColor: '#0b0b0b',
    title: 'Nexus',
    icon: path.join(__dirname, 'build', 'icon.ico'),
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: '#00000000', symbolColor: '#8d8d8d', height: 40 },
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: true,
      backgroundThrottling: false,
    },
  });
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https:\/\//.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, url) => {
    if (!url.startsWith('file://')) { e.preventDefault(); if (/^https:\/\//.test(url)) shell.openExternal(url); }
  });
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  win.once('ready-to-show', () => { if (!CAPTURE || flag('show')) win.show(); });
  // closing hides to the tray (reminders and Live import keep going); Quit from the tray menu
  win.on('close', (e) => {
    if (quitting || CAPTURE || settings.keepInTray === false || !tray) return;
    e.preventDefault();
    win.hide();
    if (settings.helloLock) { signedIn = false; win.webContents.reload(); } // locked again until Windows Hello says it's you
    if (!settings.trayHinted) {
      settings.trayHinted = true;
      saveSettings();
      if (Notification.isSupported()) new Notification({ title: 'Nexus is still running', body: 'It keeps your reminders and Live import going. Open it or quit from the tray icon.', icon: path.join(__dirname, 'build', 'icon.ico') }).show();
    }
  });

  if (CAPTURE) {
    win.webContents.on('console-message', (e) => {
      const level = e.level ?? e.params?.level;
      const message = e.message ?? e.params?.message;
      if (level === 'error' || level === 3 || level === 'warning' || level === 2) process.stdout.write(`[renderer ${level}] ${message}\n`);
    });
    win.webContents.once('did-finish-load', async () => {
      const delay = Number(flag('capture-delay')) || 6000;
      const script = flag('eval');
      if (script) setTimeout(() => win.webContents.executeJavaScript(String(script)).catch((e) => console.error(e)), 2500);
      setTimeout(async () => {
        const img = await win.webContents.capturePage();
        fs.writeFileSync(path.resolve(String(CAPTURE)), img.toPNG());
        const fps = await win.webContents.executeJavaScript('document.getElementById("fps")?.textContent').catch(() => '');
        console.log(`captured ${CAPTURE} ${fps}`);
        app.exit(0);
      }, delay);
    });
  }
}

app.on('second-instance', () => showWindow());

app.whenReady().then(async () => {
  nativeTheme.themeSource = 'dark';
  loadSettings();
  await loadKeys();
  try {
    const at = applyPending(process.env.NEXUS_DATA_DIR);
    if (at) startNotice = { kind: 'gold', text: `Your brain is back to how it was on ${new Date(at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}. A copy of how it was before is in Settings, Backup.` };
    else if (setAsideDamaged(process.env.NEXUS_DATA_DIR)) startNotice = { kind: 'error', text: 'Your brain file couldn\'t be read, so Nexus kept it aside and started empty. Put a backup back in Settings, Backup.' };
  } catch (err) {
    dialog.showErrorBox('Nexus couldn\'t finish restoring your backup', `${err.message}\n\nNothing was lost. Close anything that might be using the Nexus folder, then open Nexus again.`);
    return app.exit(1);
  }
  store = new BrainStore(process.env.NEXUS_DATA_DIR);
  backups = new Backups({ store, dir: path.join(app.getPath('userData'), 'backups'), settings: () => settings.backup });
  store.meta.prevSeenAt = store.meta.lastSeenAt || null;
  store.meta.lastSeenAt = Date.now();
  store.save();
  // chats that were mid-distill when the app closed
  for (const c of store.chats) if (c.distill === 'running') c.distill = 'pending';

  protocol.handle('nexus-img', async (req) => {
    const file = decodeURIComponent(new URL(req.url).pathname.replace(/^\/+/, ''));
    const p = images.imagePath(store.dir, file);
    if (!p) return new Response('Not found', { status: 404 });
    try {
      const buf = await fs.promises.readFile(p);
      return new Response(buf, { headers: { 'content-type': images.MIME[p.split('.').pop()], 'cache-control': 'max-age=31536000, immutable' } });
    } catch { return new Response('Not found', { status: 404 }); }
  });

  // every save is a chance something changed for your other devices
  const rawSave = store.save.bind(store);
  store.save = () => { rawSave(); hub?.scheduleScan(); };

  setUpAgents();
  wireIPC();
  wireAgents();
  createWindow();
  startHub();
  // Find out which subscription tools are installed / signed in, then tell the UI.
  autoPickModes()
    .then(() => Promise.all(subStatusTargets().map((id) => refreshSubStatus(id))))
    .then(() => emit('settings:changed', publicSettings()))
    .catch((err) => console.error('subscription check failed:', err.message));
  processInbox();
  try { fs.watch(store.inboxDir, () => setTimeout(processInbox, 250)); } catch {}
  setInterval(processInbox, 15000);
  if (!CAPTURE) ensureStartMenuShortcut();
  setTimeout(checkReminders, 3000);
  if (!CAPTURE) { setTimeout(checkForUpdates, 20000); setInterval(checkForUpdates, 6 * 3600e3); }
  setInterval(checkReminders, 20000);
  if (!CAPTURE) { setTimeout(autoBackup, 90000); setInterval(autoBackup, 3600e3); }
  scheduleDistill(5000);
  scheduleAsks(9000); // once it's known which AIs are ready
  buildTray();
  setTimeout(startRecording, 4000);
});

app.on('before-quit', () => {
  quitting = true;
  try { store?.save(); } catch {}
  try { if (saveSettings.t) saveSettings(); } catch {}
  try { hub?.stop(); } catch {}
  agents?.shutdown();
  stopAllCli();
  stopRecording();
});
app.on('window-all-closed', () => app.quit());
