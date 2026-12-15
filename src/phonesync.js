// What a phone did while this PC was out of reach, put into the brain when it's back.
// Each change carries its own ids, so receiving one twice (a dropped connection) changes nothing.
'use strict';

const { answered } = require('./turns');
const brain = require('./brain');
const { FILE_RE } = require('./images');

const CHAT_ID = /^ch_[a-z0-9]{10,24}$/;
const MSG_ID = /^[\w-]{1,40}$/;
const AIS = new Set(['claude', 'openai', 'gemini']);
const str = (v, n) => String(v ?? '').slice(0, n);

/** Keep only what a message may hold, so a device can't put anything else in the record. */
function cleanMessages(list, device, now = Date.now()) {
  return (Array.isArray(list) ? list : []).filter((m) => m && MSG_ID.test(String(m.id || ''))).map((m) => {
    const out = { id: String(m.id), role: m.role === 'assistant' ? 'assistant' : 'user', content: str(m.content, 1e6), at: Math.min(now, Number(m.at) || now) };
    const pics = (Array.isArray(m.images) ? m.images : []).filter((im) => FILE_RE.test(String(im?.file || ''))).slice(0, 10)
      .map((im) => ({ file: im.file, name: str(im.name || 'image', 80), mime: str(im.mime, 20), ...(im.w > 0 && im.h > 0 ? { w: Math.round(im.w), h: Math.round(im.h) } : {}) }));
    if (out.role === 'user') return { ...out, ...(pics.length ? { images: pics } : {}), from: m.from ? str(m.from, 60) : device.name };
    for (const f of ['provider', 'model', 'via', 'note']) if (m[f]) out[f] = str(m[f], 400);
    const notes = (Array.isArray(m.notes) ? m.notes : []).slice(0, 10).map((n) => ({ id: str(n?.id, 40), title: str(n?.title, 140), remindAt: Number(n?.remindAt) || null }));
    return { ...out, ...(notes.length ? { notes } : {}) };
  });
}

/**
 * Part of a conversation that happened on the phone.
 * a: { id, chat: { title, provider, model, createdAt }, messages, after, before, full }
 * `before` is how many messages the phone already had. If the chat is gone here, the phone is asked
 * for all of it ({ need: 'full' }) and the chat comes back, because it was continued after the delete.
 */
function mergeTurn(store, device, a, { autoDistill = true } = {}) {
  if (!CHAT_ID.test(String(a.id || ''))) throw new Error('Bad chat id.');
  const msgs = cleanMessages(a.messages, device);
  if (!msgs.length) throw new Error('Nothing to add.');
  let chat = store.byId.get(a.id);
  if (!chat) {
    if (Number(a.before) > 0 && !a.full) return { need: 'full' };
    const c = a.chat || {};
    chat = store.createChat({ id: a.id, title: str(c.title || 'New chat', 140), source: str(c.source || 'nexus', 40), provider: c.provider ? str(c.provider, 40) : null, model: c.model ? str(c.model, 80) : null, createdAt: Math.min(Date.now(), Number(c.createdAt) || msgs[0].at) });
    chat.autoTitle = c.autoTitle !== false;
  }
  const added = store.insertMessages(chat.id, msgs, a.after ? String(a.after) : null);
  if (added.length) {
    const ai = added.filter((m) => m.role === 'assistant' && AIS.has(m.provider)).pop();
    store.updateChat(chat.id, {
      mergedAt: Date.now(), ...(ai ? { provider: ai.provider, model: ai.model || chat.model } : {}),
      ...(autoDistill ? { distill: 'pending' } : {}),
    });
  }
  return { id: chat.id, added: added.length };
}

/** A question asked on the phone that this PC should answer (main.js works through chat.asks). */
function queueAsk(store, device, a, { autoDistill, busy = false } = {}) {
  const r = mergeTurn(store, device, a, { autoDistill });
  if (r.need) return r;
  const chat = store.byId.get(a.id);
  const msgId = String(a.messages[a.messages.length - 1].id);
  const asks = chat.asks || [];
  if (asks.some((x) => x.msgId === msgId) || answered(store.getMessages(chat.id), msgId)) return { ...r, waiting: false };
  if (busy && !r.added) return { ...r, waiting: false }; // it got here before the connection dropped, and is being answered now
  store.updateChat(chat.id, { asks: [...asks, { msgId, provider: a.provider === 'all' || AIS.has(a.provider) ? a.provider : 'claude' }] });
  return { ...r, waiting: true };
}

/** Memories the phone made from a chat with its own key. */
function applyPhoneMemories(store, a) {
  const chat = store.byId.get(a.id);
  if (chat?.type !== 'chat') return { ids: {} };
  const r = brain.applyDistillation(store, chat, a.out && typeof a.out === 'object' ? a.out : {}, { deviceIds: true });
  if (chat.messageCount > (Number(a.count) || 0)) store.updateChat(chat.id, { distill: 'pending' }); // it went on here too
  return r;
}

const tidy = (s, n) => String(s ?? '').trim().slice(0, n);
/** Did this change here since the phone last saw it? Then a delete from the phone doesn't take it. */
function changedSince(entry, was) {
  if (!was || !entry) return false;
  if (entry.type === 'note') return tidy(entry.title, 140) !== tidy(was.title, 140) || entry.body !== was.body;
  if (entry.type === 'memory') return entry.text !== tidy(was.text, 1e6);
  if (entry.type === 'chat') return entry.messageCount > was.count;
  return false;
}

/**
 * A memory reworded on the phone. If it was also reworded here, the newer wording is used and the
 * other is kept in its history. Returns the changes still to make, or null when none are left.
 */
function memoryPatch(store, a) {
  const m = store.byId.get(a.id);
  const patch = { ...(a.patch || {}) };
  if (m?.type !== 'memory' || typeof patch.text !== 'string' || typeof a.prev?.text !== 'string') return patch;
  const mine = tidy(patch.text, 1e6);
  if (m.text === tidy(a.prev.text, 1e6) || m.text === mine || !(m.updatedAt > a.at)) return patch;
  if (!(m.revisions || []).some((r) => r.text === mine)) m.revisions = [...(m.revisions || []), { text: mine, at: a.at, by: 'you' }].slice(-20);
  delete patch.text;
  return Object.keys(patch).length ? patch : null;
}

module.exports = { mergeTurn, queueAsk, applyPhoneMemories, changedSince, memoryPatch, cleanMessages };
