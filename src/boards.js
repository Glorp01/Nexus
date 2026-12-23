// Boards: whiteboards of your entries and loose text, kept in brain.json so backups include them.
'use strict';

const num = (v, lo, hi, or) => (Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : or);

/** Keep only what a board may hold; the window's data is checked before it's stored. */
function clean(b = {}) {
  const items = (Array.isArray(b.items) ? b.items : []).slice(0, 600).map((x) => ({
    id: String(x.id).slice(0, 40), x: num(x.x, -1e5, 1e5, 0), y: num(x.y, -1e5, 1e5, 0), w: num(x.w, 120, 900, 220),
    ...(x.ref ? { ref: String(x.ref).slice(0, 80) } : { text: String(x.text || '').slice(0, 4000) }),
  }));
  const ids = new Set(items.map((x) => x.id));
  const wires = (Array.isArray(b.wires) ? b.wires : []).filter((w) => Array.isArray(w) && w[0] !== w[1] && ids.has(w[0]) && ids.has(w[1])).slice(0, 2000).map(([a, c]) => [a, c]);
  return { id: String(b.id || '').slice(0, 40), name: String(b.name || '').trim().slice(0, 60) || 'Board', items, wires, updatedAt: Date.now() };
}

function save(store, board) {
  const b = clean(board);
  if (!b.id) return { ok: false, error: 'That board has no id.' };
  const list = store.meta.boards ||= [];
  const i = list.findIndex((x) => x.id === b.id);
  if (i < 0 && list.length >= 50) return { ok: false, error: 'You can keep up to 50 boards.' };
  if (i < 0) list.push(b); else list[i] = b;
  store.saveSoon();
  return { ok: true };
}

function remove(store, id) {
  store.meta.boards = (store.meta.boards || []).filter((b) => b.id !== id);
  store.save();
  return { ok: true };
}

module.exports = { save, remove, clean };
