// Answering without the PC. With an API key on this phone, Claude, ChatGPT and Gemini answer here,
// straight from their own services, with the same memories the PC would give them. Without a key
// (or without internet) the question is kept, and the PC answers it when it's back.
// Either way every message goes through the outbox (replica.js), so the PC ends up with all of it.
import providers from '../../src/providers.js';
import brain from '../../src/brain.js';
import { jaccard } from '../../src/search.js';
import { withImageData, firstTitle } from '../../src/turns.js';
import { replica, newId, blobToB64 } from './replica.js';
import { secrets, networkKind, onNetwork, scheduleReminders } from './native.js';
import * as db from './db.js';

const { PROVIDERS, streamChat, complete, listModels, friendlyError } = providers;
export const AIS = ['claude', 'openai', 'gemini'];
export const KEY_PAGES = {
  claude: 'https://platform.claude.com/settings/keys',
  openai: 'https://platform.openai.com/api-keys',
  gemini: 'https://aistudio.google.com/apikey',
};
export const vendor = (p) => PROVIDERS[p].vendor;

// ---------------------------------------------------------------- keys
// kv.phoneAI: { keys: { claude: { hint, model } }, memories }. The keys themselves are in `secrets`.
const conf = () => replica.kv.phoneAI || { keys: {}, memories: false };
export const phoneKey = (p) => conf().keys[p] || null;
export const keyed = () => AIS.filter((p) => phoneKey(p));
export const makesMemories = () => !!conf().memories;
export const setMakesMemories = (on) => replica.setKV('phoneAI', { ...conf(), memories: !!on });
const saveKeyInfo = (p, info) => {
  const keys = { ...conf().keys };
  if (info) keys[p] = info; else delete keys[p];
  return replica.setKV('phoneAI', { ...conf(), keys });
};

/** Check a key with its AI, then keep it. Throws a readable error if it doesn't work. */
export async function addKey(p, key) {
  const value = String(key || '').replace(/\s+/g, '');
  if (!value) throw new Error('Paste the key first.');
  let models;
  try { models = await listModels(p, value, { browser: true }); } catch (err) {
    const why = explain(err);
    throw new Error(/was rejected/.test(why) ? `${vendor(p)} didn’t accept that key. Check that you copied all of it.` : why);
  }
  const want = [replica.view.meta.ai?.providers?.[p]?.apiModel, PROVIDERS[p].defaultModel];
  const model = want.find((m) => m && models.some((x) => x.id === m)) || models[0]?.id;
  if (!model) throw new Error('That key works, but it has no chat models.');
  await secrets.set(p, value);
  await saveKeyInfo(p, { hint: value.slice(-4), model });
  return model;
}
export async function removeKey(p) {
  await secrets.remove(p);
  await saveKeyInfo(p, null);
}
export async function modelsFor(p) {
  const key = await secrets.get(p);
  if (!key) throw new Error('This phone couldn’t open the key. Remove it and add it again.');
  try { return await listModels(p, key, { browser: true }); } catch (err) { throw new Error(explain(err)); }
}
export const setModel = (p, model) => saveKeyInfo(p, { ...phoneKey(p), model });
/** The effort for answers on this phone: the one picked here, otherwise the PC's for its own key. */
export const phoneEffort = (p) => phoneKey(p)?.effort ?? replica.view.meta.ai?.providers?.[p]?.apiEffort ?? '';
export const setEffort = (p, effort) => saveKeyInfo(p, { ...phoneKey(p), effort });

// ---------------------------------------------------------------- what went wrong
/** The request never got there, as opposed to being refused. */
const unreachable = (err) => !err?.status && /connection error|failed to fetch|network ?error|load failed|timed out|err_/i.test(String(err?.message || err));
function explain(err) {
  if (unreachable(err)) return 'No internet connection.';
  const text = friendlyError(err);
  if (/credit balance|insufficient_quota|exceeded your current quota/i.test(text) || /credit balance|insufficient_quota|exceeded your current quota/i.test(String(err?.message))) return 'That account has no API credit left.';
  return text;
}

// ---------------------------------------------------------------- who answers
let internet = true;
onNetwork((s) => { internet = s?.connected !== false; });
networkKind().then((k) => { internet = k !== 'none'; });

const pcHas = (p) => !!replica.view.meta.ai?.providers?.[p]?.ready;
/** Which AIs can take a question right now (some may answer later, when the PC is back). */
export function available() {
  const list = AIS.filter((p) => pcHas(p) || phoneKey(p));
  return AIS.filter(pcHas).length > 1 ? [...list, 'all'] : list;
}
/** Where an answer comes from: 'pc' now, 'phone' now, or 'later' (the PC, when it's back). */
export function route(p) {
  if (replica.online && (p === 'all' || pcHas(p))) return 'pc';
  if (p !== 'all' && phoneKey(p) && internet) return 'phone';
  return 'later';
}
/** A connection being made right now is worth a short wait. */
export function settled(ms = 2500) {
  if (replica.state !== 'connecting') return Promise.resolve();
  return new Promise((resolve) => {
    const off = replica.on('state', (s) => { if (s.state !== 'connecting') end(); });
    const t = setTimeout(end, ms);
    function end() { clearTimeout(t); off(); resolve(); }
  });
}

// ---------------------------------------------------------------- the record, in the shape brain.js reads
/** A chat the PC hasn't summarised yet still tells the other AIs what it was about. */
async function gist(chat) {
  const msgs = await replica.messages(chat.id).catch(() => null);
  const said = (msgs || []).filter((m) => m.role === 'user').map((m) => m.content.replace(/\s+/g, ' ')).join(' / ');
  return said ? `(not summarised yet) They said: ${said.slice(0, 600)}` : '';
}
async function recordForAI() {
  const b = replica.brain();
  const copy = (list) => list.map((x) => ({ tags: [], ...x }));
  const store = { clusters: b.clusters, memories: copy(b.memories), chats: copy(b.chats), notes: copy(b.notes), seeds: b.seeds, meta: {}, saveSoon() {} };
  for (const c of store.chats) if (c.pending && !c.summary) c.summary = await gist(c);
  store.byId = new Map([...store.clusters, ...store.memories, ...store.chats, ...store.notes, ...store.seeds].map((x) => [x.id, x]));
  store.clusterByName = (n) => store.clusters.find((c) => c.name.toLowerCase() === n.toLowerCase());
  return store;
}
const userName = () => replica.view.meta.profile?.name || replica.kv.account?.name || 'the user';

/** The newest pictures in a chat, ready to send to an AI. */
async function withPictures(history) {
  const files = history.filter((m) => m.role === 'user').flatMap((m) => (m.images || []).map((im) => im.file)).slice(-8);
  const loaded = new Map();
  for (const f of files) {
    await replica.imageUrl(f); // fetches it if this phone doesn't have it and the PC is around
    const rec = await db.get('images', f).catch(() => null);
    if (rec) loaded.set(f, { mime: rec.mime || rec.blob.type, data: await blobToB64(rec.blob) });
  }
  return withImageData(history, (f) => loaded.get(f), 8);
}

// ---------------------------------------------------------------- a question
/** A question, with its pictures stored on this phone. */
export function question(text, images) {
  return { id: newId('m'), role: 'user', content: text, at: Date.now(), from: replica.kv.device?.name || 'Phone', images };
}
async function keepPictures(q) {
  if (!q.images.length) { delete q.images; return; }
  const refs = [];
  for (const im of q.images) refs.push({ file: await replica.addImage(im.blob, im.mime || im.blob.type), name: im.name || 'image', mime: im.mime || im.blob.type, w: im.w, h: im.h });
  q.images = refs;
}
const newChat = (q, provider) => ({
  title: firstTitle(q.content || q.images?.[0]?.name || 'Pictures'), source: 'nexus', provider: provider === 'all' ? null : provider, model: null, createdAt: q.at, autoTitle: true,
});

const running = new Map(); // chatId -> AbortController
export const stop = (chatId) => { const ac = running.get(chatId); ac?.abort(); return !!ac; };

/**
 * Put a question in a chat and get it answered, wherever that can happen.
 * Resolves with { ok, message } | { later: true, why } | { ok: false, error }.
 */
export async function ask({ chatId, isNew, q, provider, onText, onStart }) {
  await settled();
  let how = route(provider);
  if (how === 'pc') {
    const pictures = q.images;
    onStart?.('pc');
    try {
      return await replica.send({ chatId, isNew, message: q, provider, images: pictures });
    } catch (err) {
      if (!/offline|closed|timeout/.test(err.message)) throw err;
      // the connection dropped: hand the same question in again when the PC is back. If it did
      // get there the first time, the PC knows it by its id and leaves it at that.
      await keepPictures(q);
      await replica.say(chatId, q, { chat: isNew ? newChat(q, provider) : null, ask: provider });
      return { later: true, why: 'dropped' };
    }
  }
  await keepPictures(q);
  const chat = isNew ? newChat(q, provider) : null;
  if (how === 'later') {
    await replica.say(chatId, q, { chat, ask: provider });
    return { later: true, why: phoneKey(provider) ? 'internet' : 'key' };
  }
  // kept before it's answered, so closing the app halfway loses nothing
  await replica.setKV('answering', { ...replica.kv.answering, [chatId]: { msgId: q.id, provider } });
  await replica.say(chatId, q, { chat });
  onStart?.('phone');
  try { return await answerHere(chatId, q, provider, onText); } finally {
    const { [chatId]: _, ...rest } = replica.kv.answering || {};
    await replica.setKV('answering', rest);
  }
}

async function answerHere(chatId, q, provider, onText) {
  const { model } = phoneKey(provider);
  const ac = new AbortController();
  running.set(chatId, ac);
  let text = '';
  const keep = (m) => {
    const msg = { id: newId('m'), role: 'assistant', at: Date.now(), provider, model, via: 'API key on your phone', ...m };
    return replica.say(chatId, msg, { after: q.id }).then(() => msg);
  };
  try {
    const apiKey = await secrets.get(provider);
    if (!apiKey) throw new Error('This phone couldn’t open the key. Remove it in Settings and add it again.');
    const all = await replica.messages(chatId) || [q];
    const history = all.slice(0, all.findIndex((m) => m.id === q.id) + 1);
    const { system } = brain.buildContext(await recordForAI(), {
      query: q.content, history, chatId, userName: userName(), canAct: false, assistantLabel: `${PROVIDERS[provider].label} (made by ${vendor(provider)})`,
    });
    const res = await streamChat({
      provider, apiKey, model, system, messages: await withPictures(history), signal: ac.signal, browser: true, effort: phoneEffort(provider) || undefined,
      onText: (t) => { text += t; onText?.(t); },
    });
    const { text: clean, notes } = brain.extractNoteBlocks(res.text.replace(/<nexus-action>[\s\S]*?(<\/nexus-action>|$)/g, ''));
    if (!clean && !notes.length) throw new Error('It replied with nothing.');
    const saved = notes.map((n) => ({ id: replica.addNote({ title: n.title || 'Note', body: n.body, remindAt: n.remindAt }), title: n.title || 'Note', remindAt: n.remindAt }));
    if (saved.some((n) => n.remindAt)) scheduleReminders([...replica.view.notes.values()]);
    const message = await keep({ content: clean || 'Saved.', model: res.model || model, ...(res.note ? { note: res.note } : {}), ...(saved.length ? { notes: saved } : {}) });
    return { ok: true, chatId, message };
  } catch (err) {
    const stopped = ac.signal.aborted;
    const error = stopped ? 'Stopped.' : explain(err);
    if (text.trim()) return { ok: false, error, message: await keep({ content: text.replace(/<nexus-(note|action)>[\s\S]*$/, '').trim(), note: error }) };
    if (stopped) return { ok: false, error };
    await replica.askPC(chatId, q, provider); // couldn't be answered here: the PC gets it
    return unreachable(err) ? { later: true, why: 'internet' } : { ok: false, error, later: true };
  } finally {
    running.delete(chatId);
  }
}

/** Questions this phone was answering when the app was closed go to the PC instead. */
export async function resume() {
  const left = Object.entries(replica.kv.answering || {});
  if (!left.length) return;
  await replica.setKV('answering', {});
  for (const [chatId, { msgId, provider }] of left) {
    const msgs = await replica.messages(chatId).catch(() => null) || [];
    const i = msgs.findIndex((m) => m.id === msgId);
    if (i >= 0 && msgs[i + 1]?.role !== 'assistant') { const { waiting: _, ...q } = msgs[i]; await replica.askPC(chatId, q, provider); }
  }
}

// ---------------------------------------------------------------- memories
/** Read a chat for memories here, with this phone's key. Returns how many were found. */
export async function makeMemories(chatId) {
  const chat = replica.view.chats.get(chatId);
  const p = [chat?.provider, ...keyed()].find((x) => phoneKey(x));
  const msgs = await replica.messages(chatId);
  if (!p || !msgs?.length) return 0;
  const store = await recordForAI();
  const { system, prompt } = brain.distillRequest(store, chat, msgs, { userName: userName() });
  let out;
  try {
    out = brain.parseJSON(await complete({ provider: p, apiKey: await secrets.get(p), model: phoneKey(p).model, system, messages: [{ role: 'user', content: prompt }], browser: true }));
  } catch (err) { throw new Error(explain(err)); }
  const memories = (Array.isArray(out.memories) ? out.memories : []).filter((m) => String(m?.text || '').trim().length >= 8).map((m) => {
    const text = String(m.text).trim();
    const replaces = replica.view.memories.has(m.replaces) ? m.replaces : undefined;
    return {
      id: newId('mem'), text, cluster: String(m.cluster || out.cluster || 'Reference notes'), kind: String(m.kind || 'fact'), importance: Math.min(5, Math.max(1, Number(m.importance) || 3)), replaces,
      ...(!replaces && store.memories.some((x) => jaccard(x.text, text) >= 0.62) ? { same: true } : {}),
    };
  });
  await replica.op('chat:distilled', {
    id: chatId, count: msgs.length,
    out: { title: String(out.title || ''), summary: String(out.summary || ''), cluster: String(out.cluster || 'Reference notes'), tags: Array.isArray(out.tags) ? out.tags.slice(0, 5).map(String) : [], memories },
  });
  return memories.filter((m) => !m.same).length;
}
