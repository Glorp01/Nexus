// The phone's copy of your brain, kept in step with your PC.
//
// What the PC last sent is the base. Changes made on the phone go into an outbox and show at once
// (on top of the base), then go to the PC as soon as it can be reached: right away on the same
// Wi-Fi, or later if you were offline. The PC applies them, and its copy of the change comes back
// to every device, this one included. Changes made on the PC (or another device) arrive live.
// Whole conversations work the same way: with the PC off, questions and answers wait in the outbox.
import { Link, probe } from './link.js';
import * as db from './db.js';
import { deviceInfo, scheduleReminders, discover, secrets } from './native.js';
import { placeMessages } from '../../src/turns.js';

const KINDS = { cl: 'clusters', note: 'notes', mem: 'memories', chat: 'chats', seed: 'seeds' };
const hex = (n) => Array.from(crypto.getRandomValues(new Uint8Array(n)), (b) => b.toString(16).padStart(2, '0')).join('');
export const newId = (prefix) => `${prefix}_${Date.now().toString(36)}${hex(4)}`;
const OFFLINE = /offline|timeout|closed|unreachable/i;
export const OLD_PC = /isn't available from a linked device/; // Nexus on the PC is older than this app
/** Changes that carry part of a conversation. They are never given up on. */
const TURNS = new Set(['chat:append', 'chat:ask', 'chat:distilled', 'chat:queueDistill']);
const SAYS = new Set(['chat:append', 'chat:ask']);

function clusterIdByName(v, name) {
  const n = String(name || '').trim().replace(/\s+/g, ' ').slice(0, 40) || 'Reference notes';
  for (const c of v.clusters.values()) if (c.name.toLowerCase() === n.toLowerCase()) return c.id;
  const id = `tmp_${n.toLowerCase()}`;
  v.clusters.set(id, { id, name: n, createdAt: Date.now(), summary: '', pending: true });
  return id;
}

/** How a change made on this phone looks before the PC has confirmed it. */
function applyLocal(v, op) {
  const a = op.a || {};
  const at = op.at;
  switch (op.m) {
    case 'note:add':
      v.notes.set(a.id, {
        id: a.id, type: 'note', title: a.title || '', body: a.body || '', pinned: !!a.pinned, remindAt: a.remindAt || null,
        remindedAt: null, clusterId: clusterIdByName(v, a.cluster || 'Notes'), source: 'you', createdAt: at, updatedAt: at, pending: true,
      });
      break;
    case 'note:update': {
      let n = v.notes.get(a.id);
      if (!n && a.full) n = { id: a.id, type: 'note', ...a.full, clusterId: clusterIdByName(v, a.full.cluster || 'Notes'), source: 'you', createdAt: at };
      if (!n) break;
      const p = { ...a.patch };
      if ('cluster' in p) { p.clusterId = clusterIdByName(v, p.cluster); delete p.cluster; }
      if ('remindAt' in p) p.remindedAt = null;
      v.notes.set(a.id, { ...n, ...p, updatedAt: at, pending: true });
      break;
    }
    case 'note:delete': v.notes.delete(a.id); break;
    case 'memory:add':
      v.memories.set(a.id, {
        id: a.id, type: 'memory', text: a.text, clusterId: clusterIdByName(v, a.cluster || 'Reference notes'), kind: 'fact',
        importance: a.importance || 3, tags: [], sources: [], origin: 'manual', pinned: false, createdAt: at, updatedAt: at, pending: true,
      });
      break;
    case 'memory:update': {
      const m = v.memories.get(a.id);
      if (!m) break;
      const p = { ...a.patch };
      if (p.cluster) { p.clusterId = clusterIdByName(v, p.cluster); delete p.cluster; }
      v.memories.set(a.id, { ...m, ...p, updatedAt: at, pending: true });
      break;
    }
    case 'memory:delete': v.memories.delete(a.id); break;
    case 'chat:rename': { const c = v.chats.get(a.id); if (c) v.chats.set(a.id, { ...c, title: a.title, autoTitle: false }); break; }
    case 'chat:delete': v.chats.delete(a.id); break;
    case 'chat:append':
    case 'chat:ask': {
      const c = v.chats.get(a.id) || { id: a.id, type: 'chat', source: 'nexus', title: 'New chat', summary: '', clusterId: null, tags: [], messageCount: 0, createdAt: at, ...a.chat };
      const last = a.messages[a.messages.length - 1];
      v.chats.set(a.id, {
        ...c, messageCount: (c.messageCount || 0) + a.messages.length, updatedAt: Math.max(c.updatedAt || 0, last.at), pending: true,
        ...(last.role === 'assistant' ? { provider: last.provider, model: last.model } : {}),
      });
      break;
    }
    case 'chat:distilled': {
      const c = v.chats.get(a.id);
      const o = a.out;
      if (c) v.chats.set(a.id, { ...c, summary: o.summary || c.summary, tags: o.tags || [], clusterId: clusterIdByName(v, o.cluster), ...(o.title && c.autoTitle !== false ? { title: o.title, autoTitle: false } : {}) });
      for (const m of o.memories) {
        if (m.same) continue; // repeats a memory that's already here
        const old = m.replaces && v.memories.get(m.replaces);
        const base = old || { id: m.id, type: 'memory', tags: [], sources: [a.id], origin: c?.provider || 'nexus', pinned: false, createdAt: at };
        v.memories.set(base.id, { ...base, text: m.text, kind: m.kind, importance: m.importance, clusterId: clusterIdByName(v, m.cluster || o.cluster), updatedAt: at, pending: true });
      }
      break;
    }
    case 'seeds:update': { const s = v.seeds.get(a.id); if (s) v.seeds.set(a.id, { ...s, ...a.patch, pending: true }); break; }
    case 'seeds:delete': v.seeds.delete(a.id); break;
    case 'seeds:writeBack': { const s = v.seeds.get(a.id); if (s) v.seeds.set(a.id, { ...s, status: a.held ? 'held' : 'dead_end', outcome: a.outcome, outcomeAt: at, pending: true }); break; }
    default: break;
  }
}

export class Replica {
  constructor() {
    this.base = new Map();
    this.outbox = [];
    this.kv = {};
    this.view = { clusters: new Map(), notes: new Map(), memories: new Map(), chats: new Map(), seeds: new Map(), meta: {} };
    this.handlers = {};
    this.link = null;
    this.chain = Promise.resolve();
    this.imgUrls = new Map();
    this.imgLoads = new Map();
    this.state = 'offline';
    this.syncing = false;
    this.progress = null;
  }

  on(type, fn) { (this.handlers[type] ||= new Set()).add(fn); return () => this.handlers[type].delete(fn); }
  emit(type, data) { for (const fn of this.handlers[type] || []) { try { fn(data); } catch (err) { console.error(err); } } }

  async load() {
    const [docs, outbox, kv] = await Promise.all([db.all('docs'), db.all('outbox'), db.all('kv')]);
    for (const [k, v] of docs) this.base.set(k, v);
    this.outbox = outbox.map(([, v]) => ({ ...v, sending: false, done: false })).sort((a, b) => a.seq - b.seq);
    for (const [k, v] of kv) this.kv[k] = v;
    this.rebuild(true);
  }

  get linked() { return !!(this.kv.hub && this.kv.creds); }
  get pendingCount() { return this.outbox.filter((o) => !o.done).length; }
  get online() { return !!this.link?.online; }

  setKV(k, v) { this.kv[k] = v; return db.put('kv', k, v).catch(() => {}); }

  // ---------------------------------------------------------------- the view the screens draw from
  rebuild(now = false) {
    if (!now) {
      if (this.rebuildTimer) return;
      this.rebuildTimer = requestAnimationFrame(() => { this.rebuildTimer = null; this.rebuild(true); });
      return;
    }
    const v = { clusters: new Map(), notes: new Map(), memories: new Map(), chats: new Map(), seeds: new Map(), meta: {} };
    for (const [k, d] of this.base) {
      const i = k.indexOf(':');
      const kind = k.slice(0, i);
      if (kind === 'meta') v.meta[k.slice(i + 1)] = d;
      else if (KINDS[kind]) v[KINDS[kind]].set(k.slice(i + 1), d);
    }
    for (const op of this.outbox) applyLocal(v, op);
    this.view = v;
    this.emit('change');
  }

  /** Arrays in the shape the galaxy and the PC's screens use. */
  brain() {
    const v = this.view;
    return {
      clusters: [...v.clusters.values()], memories: [...v.memories.values()], chats: [...v.chats.values()],
      notes: [...v.notes.values()], seeds: [...v.seeds.values()], meta: {}, twin: v.meta.twin || null,
    };
  }
  clusterName(id) { return this.view.clusters.get(id)?.name || 'Unsorted'; }

  // ---------------------------------------------------------------- changes made on this phone
  async op(m, a, { hold = 0 } = {}) {
    const o = { opId: hex(8), m, a, at: Date.now(), ...(hold ? { holdUntil: Date.now() + hold } : {}) };
    this.outbox.push(o);
    this.rebuild(true); // drawn straight away; saved and sent in the background
    try { o.seq = await db.put('outbox', null, o); } catch (err) { console.error('outbox:', err); }
    if (SAYS.has(m)) this.emit('msgs', [a.id]);
    this.emit('outbox');
    this.flush();
    return o;
  }
  async _saveOp(o) { if (o.seq != null) await db.put('outbox', null, o).catch(() => {}); }
  async _dropOp(o) {
    o.done = true;
    if (o.seq != null) await db.del('outbox', o.seq).catch(() => {});
  }
  /** The newest change to `id` not yet sent, to fold quick successive edits into one. */
  _unsent(m, id) {
    for (let i = this.outbox.length - 1; i >= 0; i--) {
      const o = this.outbox[i];
      if (o.a?.id !== id) continue;
      return !o.sending && !o.done && o.m === m ? o : null;
    }
    return null;
  }

  addNote({ title = '', body = '', pinned = false, cluster = 'Notes', remindAt = null } = {}) {
    const id = newId('note');
    this.op('note:add', { id, title, body, pinned, cluster, remindAt });
    return id;
  }
  updateNote(id, patch) {
    const cur = this.view.notes.get(id);
    if (!cur) return;
    const add = this._unsent('note:add', id);
    if (add) { Object.assign(add.a, patch); add.at = Date.now(); this._saveOp(add); this.rebuild(true); this.flushSoon(); return; }
    const was = (f) => (f === 'cluster' ? this.clusterName(cur.clusterId) : cur[f] ?? null);
    const full = { title: cur.title, body: cur.body, pinned: !!cur.pinned, remindAt: cur.remindAt || null, cluster: this.clusterName(cur.clusterId), ...patch };
    const upd = this._unsent('note:update', id);
    if (upd) {
      for (const f of Object.keys(patch)) if (!(f in upd.a.prev)) upd.a.prev[f] = was(f);
      Object.assign(upd.a.patch, patch);
      upd.a.full = full;
      upd.at = Date.now();
      this._saveOp(upd);
      this.rebuild(true);
      this.flushSoon();
      return;
    }
    const prev = {};
    for (const f of Object.keys(patch)) prev[f] = was(f);
    this.op('note:update', { id, patch: { ...patch }, prev, full });
  }
  // deletes wait a few seconds before going to the PC, so Undo can take them back
  // and say what was here, so nothing newer written on the PC goes with them
  deleteNote(id) {
    const n = this.view.notes.get(id);
    return this.op('note:delete', { id, was: n ? { title: n.title, body: n.body } : null }, { hold: 4500 });
  }

  addMemory({ text, cluster = 'Reference notes', importance = 3 }) {
    const id = newId('mem');
    this.op('memory:add', { id, text, cluster, importance });
    return id;
  }
  updateMemory(id, patch) {
    const upd = this._unsent('memory:update', id);
    if (upd) { Object.assign(upd.a.patch, patch); upd.at = upd.a.at = Date.now(); this._saveOp(upd); this.rebuild(true); this.flushSoon(); return; }
    this.op('memory:update', { id, patch: { ...patch }, prev: { text: this.view.memories.get(id)?.text }, at: Date.now() });
  }
  deleteMemory(id) {
    const m = this.view.memories.get(id);
    return this.op('memory:delete', { id, was: m ? { text: m.text } : null }, { hold: 4500 });
  }
  renameChat(id, title) { this.op('chat:rename', { id, title }); }
  deleteChat(id) { return this.op('chat:delete', { id, was: { count: this.base.get(`chat:${id}`)?.messageCount || 0 } }, { hold: 4500 }); }

  // ---------------------------------------------------------------- conversations while the PC is away
  /** Add a message to a chat. `after`: the question an answer belongs to. `ask`: the PC should answer it. */
  say(chatId, message, { chat = null, after = null, ask = null } = {}) {
    const c = this.view.chats.get(chatId);
    const about = chat || (c ? { title: c.title, source: c.source, provider: c.provider || null, model: c.model || null, createdAt: c.createdAt, autoTitle: c.autoTitle !== false } : {});
    return this.op(ask ? 'chat:ask' : 'chat:append', { id: chatId, chat: about, messages: [message], after, before: c?.messageCount || 0, ...(ask ? { provider: ask } : {}) });
  }

  /** Leave a question that is already in the chat for the PC to answer. */
  async askPC(chatId, message, provider) {
    const o = this.outbox.find((x) => x.m === 'chat:append' && !x.done && !x.sending && x.a.id === chatId && x.a.messages[0].id === message.id);
    if (!o) return this.say(chatId, message, { ask: provider });
    o.m = 'chat:ask';
    o.a.provider = provider;
    await this._saveOp(o);
    this.emit('msgs', [chatId]);
    this.flush();
    return o;
  }

  /** Chats holding something said on this phone that the PC hasn't got yet. */
  _unsentChats() {
    const gone = new Set(this.outbox.filter((o) => o.m === 'chat:delete').map((o) => o.a.id));
    return new Set(this.outbox.filter((o) => !o.done && TURNS.has(o.m) && !gone.has(o.a.id)).map((o) => o.a.id));
  }

  /** Take back a change that hasn't gone to the PC yet (Undo). */
  async cancel(o) {
    if (!o || o.sending || o.done) return false;
    const i = this.outbox.indexOf(o);
    if (i < 0) return false;
    this.outbox.splice(i, 1);
    if (o.seq != null) await db.del('outbox', o.seq).catch(() => {});
    this.rebuild(true);
    this.emit('outbox');
    return true;
  }
  updateSeed(id, patch) { this.op('seeds:update', { id, patch }); }
  deleteSeed(id) { this.op('seeds:delete', { id }); }
  writeBackSeed(id, outcome, held) { this.op('seeds:writeBack', { id, outcome, held: !!held }); }

  /** An image added on this phone: kept here, and sent to the PC with the rest of the outbox. */
  async addImage(blob, mime) {
    const ext = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp' }[mime] || 'jpg';
    const file = `img_${Date.now().toString(36)}${hex(5)}.${ext}`;
    await db.put('images', file, { blob, mime, at: Date.now() });
    this.imgUrls.set(file, URL.createObjectURL(blob));
    this.op('image:put', { file });
    return file;
  }

  flushSoon() { clearTimeout(this.flushTimer); this.flushTimer = setTimeout(() => this.flush(), 700); }

  /** The next change to send. One the PC wouldn't take is left until the next connection, with any later ones to the same thing. */
  _nextOp() {
    const held = new Set();
    for (const o of this.outbox) {
      if (o.done || held.has(o.a?.id)) continue;
      if (o.stuckOn && o.stuckOn === this.connectedAt) { held.add(o.a.id); continue; }
      // said in a chat that is about to be deleted: no need to send it first
      if (TURNS.has(o.m) && this.outbox.some((x) => x.m === 'chat:delete' && x.a.id === o.a.id && !x.done)) continue;
      return o;
    }
    return null;
  }

  async flush() {
    if (this.flushing || !this.online) return;
    this.flushing = true;
    try {
      for (;;) {
        const o = this._nextOp();
        if (!o || !this.online) break;
        if (o.holdUntil > Date.now()) { clearTimeout(this.holdTimer); this.holdTimer = setTimeout(() => this.flush(), o.holdUntil - Date.now() + 40); break; }
        // a note being typed: give the typing a moment to settle before sending
        if (o.m === 'note:update' && Date.now() - o.at < 600) { this.flushSoon(); break; }
        o.sending = true;
        let rev = 0;
        let r = null;
        const timeout = o.m === 'image:put' || SAYS.has(o.m) ? 120000 : 45000;
        try {
          let args = o.a;
          if (o.m === 'image:put') {
            const rec = await db.get('images', o.a.file);
            if (!rec) throw new Error('image missing');
            args = { file: o.a.file, b64: await blobToB64(rec.blob) };
          }
          ({ r, rev } = await this.link.call(o.m, args, { timeout }));
          // the chat was deleted on the PC in the meantime: it comes back, whole, because it went on here
          if (r?.need === 'full') ({ r, rev } = await this.link.call(o.m, await this._wholeChat(o), { timeout }));
        } catch (err) {
          o.sending = false;
          if (OFFLINE.test(err.message)) break; // back in the queue; tried again when the PC is reachable
          if (TURNS.has(o.m) || OLD_PC.test(err.message)) {
            o.stuckOn = this.connectedAt;
            this.emit('opWaiting', { op: o, error: err.message, oldPC: OLD_PC.test(err.message) });
            continue;
          }
          this.emit('opFailed', { op: o, error: err.message });
        }
        o.doneRev = rev || 0;
        await this._dropOp(o);
        if (o.m === 'chat:delete' && !r?.kept) for (const x of this.outbox) if (!x.done && TURNS.has(x.m) && x.a.id === o.a.id) await this._dropOp(x);
        if (r?.kept) this.emit('kept', { op: o });
        if (r?.ids) await this._renamed(r.ids);
        this.settle();
        this.emit('outbox');
      }
    } finally {
      this.flushing = false;
    }
  }

  /** Everything said in a chat up to this change, for a PC that no longer has it. */
  async _wholeChat(o) {
    const rec = await db.get('msgs', o.a.id).catch(() => null);
    const mine = new Set(o.a.messages.map((m) => m.id));
    return { ...o.a, full: true, after: null, messages: [...(rec?.messages || []).filter((m) => !mine.has(m.id)), ...o.a.messages] };
  }

  /** The PC filed some of this phone's new memories under ones it already had: later changes follow them there. */
  async _renamed(ids) {
    for (const o of this.outbox) {
      const to = !o.done && ids[o.a?.id];
      if (to && to !== o.a.id) { o.a.id = to; await this._saveOp(o); }
    }
  }

  /** Done changes stay drawn until the PC's copy of them has arrived; then they're dropped. */
  settle() {
    const rev = this.kv.rev || 0;
    const keep = this.outbox.filter((o) => !o.done || o.doneRev > rev);
    if (keep.length === this.outbox.length) return;
    this.outbox = keep;
    this.rebuild();
  }

  // ---------------------------------------------------------------- talking to the PC
  _wire(link) {
    link.on('state', (s) => {
      this.state = s.state;
      if (s.state !== 'online') this.syncing = false;
      if (s.state === 'offline' && s.reason === 'unreachable') this._rediscover();
      this.emit('state', s);
    });
    link.on('welcome', (m) => { this.setKV('creds', { deviceId: m.deviceId, token: m.token }); });
    link.on('ready', (m) => {
      this.setKV('hub', { ...link.hub, lastGood: link.lastGood });
      this.setKV('account', m.account);
      this.setKV('device', m.device);
      this.setKV('pc', { name: m.hub?.name, id: m.hub?.id });
      this.app = m.app || null;
      this.emit('app', this.app);
      this.syncing = true;
      this.connectedAt = Date.now();
      this.emit('state', { state: 'online', syncing: true });
      link.sync(this.kv.rev || 0, this.kv.epoch || null);
      this.flush();
    });
    link.on('changes', (m) => { this.chain = this.chain.then(() => this._changes(m)).catch((err) => console.error('sync:', err)); });
    link.on('ev', (m) => this.emit('ev', m));
    link.on('denied', (m) => { if (m.why === 'signed-out' || m.why === 'bad-token') this.emit('signedOut', m.why); });
  }

  async _changes(m) {
    const docs = [];
    const msgs = [];
    // a chat that went on here stays until the PC has been told, even if it was deleted there
    const mine = this._unsentChats();
    if (m.reset) {
      const keep = [];
      for (const id of mine) {
        const c = this.base.get(`chat:${id}`);
        const rec = await db.get('msgs', id).catch(() => null);
        if (c && rec) { keep.push([`chat:${id}`, c]); msgs.push({ k: id, v: rec }); }
      }
      await db.clear('docs', 'msgs');
      this.base.clear();
      for (const [k, v] of keep) { this.base.set(k, v); docs.push({ k, v }); }
    }
    for (const it of m.items) {
      if (it.del && mine.has(it.k.slice(it.k.indexOf(':') + 1))) continue;
      if (it.k.startsWith('msgs:')) { msgs.push(it.del ? { k: it.k.slice(5), del: true } : { k: it.k.slice(5), v: it.d }); continue; }
      if (it.del) { this.base.delete(it.k); docs.push({ k: it.k, del: true }); } else { this.base.set(it.k, it.d); docs.push({ k: it.k, v: it.d }); }
    }
    await db.batch('docs', docs);
    if (msgs.length) await db.batch('msgs', msgs);
    this.kv.rev = m.rev;
    this.kv.epoch = m.epoch;
    await db.batch('kv', [{ k: 'rev', v: m.rev }, { k: 'epoch', v: m.epoch }]);
    this.settle();
    this.rebuild();
    if (msgs.length) this.emit('msgs', msgs.map((x) => x.k));
    if (m.more) {
      this.progress = { left: m.left || 0, got: (this.progress?.got || 0) + m.items.length };
      this.emit('progress', this.progress);
      this.link?.sync(m.rev, m.epoch);
    } else {
      const first = !this.kv.syncedAt;
      this.progress = null;
      this.syncing = false;
      this.setKV('syncedAt', Date.now());
      this.emit('progress', null);
      this.emit('synced', { first, live: !!m.live });
      this.emit('state', { state: this.state });
      clearTimeout(this.remindTimer);
      this.remindTimer = setTimeout(() => scheduleReminders([...this.view.notes.values()]), 1500);
      if (first) this.prefetchNoteImages();
    }
  }

  /** Start (or restart) the connection to the PC this phone is linked to. */
  async start() {
    if (!this.linked) return;
    if (this.link) { this.link.kick(); return; }
    this.info ||= await deviceInfo();
    if (this.link) return;
    this.link = new Link({ hub: this.kv.hub, creds: () => this.kv.creds, info: () => this.info, log: (...a) => console.log('[link]', ...a) });
    this._wire(this.link);
    this.link.connect().catch(() => {});
  }
  kick() { if (this.link) this.link.kick(); else this.start(); }

  /** Link this phone for the first time: with the code from the QR, or with email + password. */
  async linkTo(hub, how) {
    this.info = await deviceInfo();
    if (this.link) { this.link.close(); this.link = null; }
    const link = new Link({ hub, creds: () => this.kv.creds, info: () => this.info, log: (...a) => console.log('[link]', ...a) });
    if (this.kv.hub?.pub && this.kv.hub.pub !== hub.pub) await this.forget(true); // a different PC: start clean
    this._wire(link);
    this.link = link;
    try {
      await link.connect(how);
    } catch (err) {
      link.close();
      this.link = null;
      throw err;
    }
    await this.setKV('hub', { ...link.hub, lastGood: link.lastGood });
    return true;
  }

  /**
   * None of the PC's known addresses answer: maybe it got a new one (routers hand them out afresh).
   * Ask the Wi-Fi where Nexus is, and use the answer only if it's the same PC (same key).
   */
  async _rediscover() {
    if (this.discovering || Date.now() - (this.discoveredAt || 0) < 45000 || !this.link) return;
    this.discovering = true;
    this.discoveredAt = Date.now();
    try {
      const me = (await discover(1500)).find((f) => f.k === this.kv.hub?.pub);
      if (me && this.link && !this.link.online) {
        this.link.hub.addrs = [me.addr, ...this.link.hub.addrs.filter((a) => a !== me.addr)].slice(0, 8);
        if (me.p) this.link.hub.port = me.p;
        this.link.lastGood = me.addr;
        this.setKV('hub', { ...this.link.hub, lastGood: me.addr });
        this.link.kick();
      }
    } catch {} finally { this.discovering = false; }
  }

  /** Find a PC by its address (when signing in without the QR code). */
  probe(addr, port) { return probe(addr, port); }

  async rpc(method, args, opts) {
    if (!this.online) throw new Error('offline');
    return this.link.rpc(method, args, opts);
  }

  /** Forget the link and everything synced (signing this phone out). */
  async forget(keepOutbox = false) {
    try { this.link?.close(); } catch {}
    this.link = null;
    const ai = keepOutbox ? this.kv.phoneAI : null; // moving to another PC: your API keys stay on this phone
    if (!keepOutbox) await Promise.all(['claude', 'openai', 'gemini'].map((p) => secrets.remove(p)));
    await db.clear('docs', 'msgs', 'images', 'kv', ...(keepOutbox ? [] : ['outbox']));
    this.base.clear();
    if (!keepOutbox) this.outbox = [];
    this.kv = {};
    if (ai) await this.setKV('phoneAI', ai);
    for (const u of this.imgUrls.values()) URL.revokeObjectURL(u);
    this.imgUrls.clear();
    this.rebuild(true);
  }

  // ---------------------------------------------------------------- messages and images
  /** A chat's messages, with what was said here and hasn't reached the PC. Questions still to be answered are marked `waiting`. */
  async messages(chatId) {
    const ops = () => this.outbox.filter((o) => SAYS.has(o.m) && o.a.id === chatId);
    const rec = await db.get('msgs', chatId).catch(() => null);
    let list = rec?.messages || null;
    if (!list && this.online && this.base.has(`chat:${chatId}`)) {
      list = await this.rpc('chat:messages', { id: chatId });
      if (Array.isArray(list)) await db.put('msgs', chatId, { chatId, messages: list }).catch(() => {});
    }
    if (!list && !ops().length) return this.base.has(`chat:${chatId}`) ? null : [];
    list ||= [];
    const waiting = new Map((this.base.get(`chat:${chatId}`)?.asks || []).map((x) => [x.msgId, x.provider]));
    for (const o of ops()) {
      list = placeMessages(list, o.a.messages, o.a.after).messages;
      if (o.m === 'chat:ask') waiting.set(o.a.messages[o.a.messages.length - 1].id, o.a.provider);
    }
    return waiting.size ? list.map((m, i) => (waiting.has(m.id) && list[i + 1]?.role !== 'assistant' ? { ...m, waiting: waiting.get(m.id) } : m)) : list;
  }

  /** A displayable URL for a stored image (from this phone's cache, or fetched from the PC). */
  async imageUrl(file) {
    if (this.imgUrls.has(file)) return this.imgUrls.get(file);
    if (this.imgLoads.has(file)) return this.imgLoads.get(file);
    const p = (async () => {
      let rec = await db.get('images', file).catch(() => null);
      if (!rec && this.online) {
        try {
          const r = await this.rpc('image:get', { file }, { timeout: 60000 });
          const blob = b64ToBlob(r.b64, r.mime);
          rec = { blob, mime: r.mime, at: Date.now() };
          await db.put('images', file, rec).catch(() => {});
        } catch { rec = null; }
      }
      if (!rec) return null;
      const url = URL.createObjectURL(rec.blob);
      this.imgUrls.set(file, url);
      return url;
    })().finally(() => this.imgLoads.delete(file));
    this.imgLoads.set(file, p);
    return p;
  }

  async prefetchNoteImages() {
    const files = new Set();
    for (const n of this.view.notes.values()) for (const m of String(n.body || '').matchAll(/nexus-img:\/\/i\/(img_[a-z0-9]+\.(?:png|jpg|gif|webp))/g)) files.add(m[1]);
    for (const f of files) { if (!this.online) break; await this.imageUrl(f); }
  }

  /** Send a chat message for the PC to answer now. Keeps the message's id, so it is never in the chat twice. */
  async send({ chatId, isNew, message, provider, images = [] }) {
    if (!this.online) throw new Error('offline');
    const imgs = [];
    for (const im of images) imgs.push({ name: im.name, w: im.w, h: im.h, b64: await blobToB64(im.blob) });
    return this.link.rpc('chat:send', { chatId: isNew ? null : chatId, newChatId: isNew ? chatId : undefined, msgId: message.id, text: message.content, provider, images: imgs }, { timeout: 30 * 60 * 1000 });
  }
}

// ---------------------------------------------------------------- bytes
export async function blobToB64(blob) {
  const buf = new Uint8Array(await blob.arrayBuffer());
  let s = '';
  for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode.apply(null, buf.subarray(i, i + 0x8000));
  return btoa(s);
}
export function b64ToBlob(b64, mime) {
  const bin = atob(b64);
  const u8 = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
  return new Blob([u8], { type: mime || 'application/octet-stream' });
}

export const replica = new Replica();
