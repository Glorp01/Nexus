// What changed, and when: the PC numbers every change to your brain so each device can ask for
// "everything after change N" and catch up from wherever it left off.
//
// Every entry is keyed "kind:id" (note:…, mem:…, chat:…, cl:…, seed:…, msgs:<chatId>, meta:…).
// A scan compares each entry with the last one seen (by a hash, or a cheap signature for a chat's
// messages) and gives anything new or changed the next revision number. Entries that disappear
// get a tombstone, so devices learn about deletes too.
'use strict';

const fs = require('fs');
const crypto = require('crypto');

const hash = (s) => crypto.createHash('sha1').update(s).digest('base64').slice(0, 18);

class SyncIndex {
  constructor(file) {
    this.file = file;
    this.items = new Map(); // key -> { r: revision, h: hash | null, d: deleted }
    this.docs = new Map();  // key -> latest doc (not saved; rebuilt by the first scan)
    this.load();
    this.dirty = false;
  }

  load() {
    try {
      const j = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      if (j && j.epoch && Array.isArray(j.items)) {
        this.epoch = j.epoch;
        this.rev = j.rev || 0;
        this.floor = j.floor || 0;
        for (const [k, r, h, d] of j.items) this.items.set(k, { r, h, d: !!d });
        return;
      }
    } catch {}
    this.reset();
  }

  reset() {
    this.epoch = crypto.randomBytes(6).toString('hex');
    this.rev = 0;
    this.floor = 0;
    this.items.clear();
    this.docs.clear();
    this.dirty = true;
  }

  save() {
    if (!this.dirty) return;
    const items = [];
    for (const [k, v] of this.items) items.push(v.d ? [k, v.r, null, 1] : [k, v.r, v.h]);
    const tmp = `${this.file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify({ epoch: this.epoch, rev: this.rev, floor: this.floor || 0, items }));
    fs.renameSync(tmp, this.file);
    this.dirty = false;
  }

  /**
   * entries: iterable of [key, doc] or [key, doc, signature]. Returns the keys that changed.
   * Order matters: a fresh index numbers entries in the order given, so devices get the small,
   * important things (notes, memories, chats) before the long message lists.
   */
  scan(entries) {
    const seen = new Set();
    const changed = [];
    for (const [k, doc, sig] of entries) {
      seen.add(k);
      if (doc !== undefined) this.docs.set(k, doc);
      const h = sig != null ? `s:${sig}` : hash(JSON.stringify(doc));
      const cur = this.items.get(k);
      if (cur && !cur.d && cur.h === h) continue;
      this.items.set(k, { r: ++this.rev, h, d: false });
      changed.push(k);
    }
    for (const [k, v] of this.items) {
      if (v.d || seen.has(k)) continue;
      this.items.set(k, { r: ++this.rev, h: null, d: true });
      this.docs.delete(k);
      changed.push(k);
    }
    // keep tombstones from piling up forever: past 20k, forget the oldest and move the floor up
    if (changed.length) {
      this.dirty = true;
      let dead = 0;
      for (const v of this.items.values()) if (v.d) dead++;
      if (dead > 20000) {
        const old = [...this.items.entries()].filter(([, v]) => v.d).sort((a, b) => a[1].r - b[1].r).slice(0, dead - 15000);
        for (const [k, v] of old) { this.items.delete(k); this.floor = Math.max(this.floor || 0, v.r); }
      }
    }
    return changed;
  }

  /** Entries changed after `rev`, oldest first: [key, { r, d }]. */
  since(rev) {
    const out = [];
    for (const [k, v] of this.items) if (v.r > rev) out.push([k, v]);
    out.sort((a, b) => a[1].r - b[1].r);
    return out;
  }

  /** A device that last synced before the oldest forgotten tombstone has to start over. */
  tooOld(rev) { return !!this.floor && rev < this.floor; }
}

module.exports = { SyncIndex };
