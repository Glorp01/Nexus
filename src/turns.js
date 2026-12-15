// Where messages go in a chat that can be continued on the PC and on a phone that was away.
// Used by the PC (store.js, main.js) and the phone app, so both put them in the same order.
'use strict';

/**
 * Add messages to a list, skipping any it already has. `after` is the id of the message they
 * follow (an answer goes right under its question); without it they go in by time, but never
 * between someone's question and its answer. Returns { messages, added }.
 */
function placeMessages(list, incoming, after = null) {
  const have = new Set(list.map((m) => m.id));
  const added = incoming.filter((m) => m && !have.has(m.id));
  if (!added.length) return { messages: list, added };
  const messages = list.slice();
  let i = after ? messages.findIndex((m) => m.id === after) + 1 : 0;
  if (!i) {
    const at = added[0].at || 0;
    i = messages.length;
    while (i > 0 && (messages[i - 1].at || 0) > at) i--;
    while (i > 0 && i < messages.length && messages[i].role === 'assistant') i++;
  }
  messages.splice(i, 0, ...added);
  return { messages, added };
}

/** Has this question been answered? */
function answered(list, id) {
  const i = list.findIndex((m) => m.id === id);
  return i >= 0 && list[i + 1]?.role === 'assistant';
}

/** Copy of the history with image data loaded for the AIs (the newest `budget` images only). */
function withImageData(history, load, budget = 8) {
  const out = history.map((m) => ({ ...m }));
  for (let i = out.length - 1; i >= 0; i--) {
    const m = out[i];
    if (m.role !== 'user' || !m.images?.length) continue;
    const loaded = [];
    const left = [];
    for (const ref of m.images) {
      const d = budget > 0 ? load(ref.file) : null;
      if (d) { loaded.push({ name: ref.name, ...d }); budget--; } else left.push(ref.name || 'image');
    }
    m.images = loaded;
    if (left.length) m.content = `${m.content || ''}${m.content ? '\n' : ''}[earlier image${left.length > 1 ? 's' : ''} not shown again: ${left.join(', ')}]`;
  }
  return out;
}

/** A new chat's first title: the start of the first message. */
function firstTitle(text) {
  const words = String(text).replace(/\s+/g, ' ').trim().split(' ').slice(0, 7).join(' ');
  return words.length > 48 ? `${words.slice(0, 46)}…` : words;
}

module.exports = { placeMessages, answered, withImageData, firstTitle };
