// Review: brings a memory back just before it would fade. Each good answer waits longer than the last.
'use strict';

const DAY = 864e5;
const STEP = { again: 0, good: 1, easy: 2 };

/** Memories to go over now: those due, then ones never reviewed, the most important first. */
function dueNow(store, now = Date.now(), limit = 20) {
  const log = store.meta.review || {};
  const worth = store.memories.filter((m) => m.text && m.kind !== 'question' && !log[m.id]?.off);
  const due = worth.filter((m) => log[m.id] && log[m.id].due <= now).sort((a, b) => log[a.id].due - log[b.id].due);
  const fresh = worth.filter((m) => !log[m.id] && now - m.createdAt > DAY).sort((a, b) => (b.pinned - a.pinned) || (b.importance - a.importance) || (b.recalls || 0) - (a.recalls || 0) || a.createdAt - b.createdAt);
  // some of each, so new ones still come in when many are due
  const old = due.slice(0, fresh.length ? Math.max(limit - 6, limit - fresh.length) : limit);
  return [...old, ...fresh.slice(0, limit - old.length)].map((m) => m.id);
}

/** Record how it went: again, good, easy, or never (stop asking about this one). */
function grade(store, id, how, now = Date.now()) {
  if (store.byId.get(id)?.type !== 'memory') return { ok: false, error: 'That memory is gone.' };
  if (how !== 'never' && !(how in STEP)) return { ok: false, error: 'Unknown answer.' };
  const log = store.meta.review ||= {};
  for (const k of Object.keys(log)) if (!store.byId.has(k)) delete log[k];
  if (how === 'never') log[id] = { ...log[id], off: true };
  else {
    const was = log[id]?.days || 0;
    const days = how === 'again' ? 0 : Math.min(365, Math.max(STEP[how] * 2, Math.round(was * (how === 'easy' ? 3.2 : 2.2))));
    log[id] = { days, due: now + (days ? days * DAY : 10 * 60000), n: (log[id]?.n || 0) + 1, at: now };
  }
  store.save();
  return { ok: true, days: log[id].days || 0 };
}

module.exports = { dueNow, grade };
