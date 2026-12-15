// Nexus brain store — plain JSON files on disk, no native dependencies.
// Shared by the Electron app (read/write) and the MCP server (read + inbox writes).
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { placeMessages } = require('./turns');

function defaultDataDir() {
  if (process.env.NEXUS_DATA_DIR) return process.env.NEXUS_DATA_DIR;
  const base = process.env.APPDATA ||
    (process.platform === 'darwin'
      ? path.join(require('os').homedir(), 'Library', 'Application Support')
      : path.join(require('os').homedir(), '.config'));
  return path.join(base, 'Nexus', 'brain');
}

const uid = (prefix) => `${prefix}_${Date.now().toString(36)}${crypto.randomBytes(4).toString('hex')}`;
// A linked phone makes its own ids (same shape) so things it creates offline keep them.
const ID_RE = /^[a-z]{2,4}_[a-z0-9]{10,24}$/;

function readJSON(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; }
}

function writeJSONAtomic(file, data) {
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data));
  fs.renameSync(tmp, file);
}

// Clusters every new brain starts with. The distiller can add more over time.
const SEED_CLUSTERS = [
  'About me', 'Projects', 'Plans', 'Decisions', 'Ideas', 'Learning', 'Reference notes', 'People',
];

// Windows paths differ in case and slashes; compare them as one form.
const folderKey = (p) => (p ? String(p).replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase() : '');

class BrainStore {
  constructor(dir = defaultDataDir()) {
    this.dir = dir;
    this.chatDir = path.join(dir, 'chats');
    this.inboxDir = path.join(dir, 'inbox');
    for (const d of [dir, this.chatDir, this.inboxDir]) fs.mkdirSync(d, { recursive: true });
    this.file = path.join(dir, 'brain.json');
    this.load();
    this._saveTimer = null;
  }

  load() {
    const data = readJSON(this.file, null) || {};
    this.version = data.version || 1;
    this.clusters = data.clusters || SEED_CLUSTERS.map((name, i) => ({
      id: uid('cl'), name, createdAt: Date.now() + i, summary: '',
    }));
    this.memories = data.memories || [];
    this.chats = data.chats || []; // chat metadata only; messages live in chats/<id>.json
    this.notes = data.notes || [];
    this.seeds = data.seeds || [];
    this.meta = data.meta || { createdAt: Date.now(), lastSeenAt: null, prevSeenAt: null };
    this.byId = new Map();
    for (const m of this.memories) this.byId.set(m.id, m);
    for (const c of this.chats) this.byId.set(c.id, c);
    for (const n of this.notes) this.byId.set(n.id, n);
    for (const s of this.seeds) this.byId.set(s.id, s);
  }

  snapshot() {
    return {
      version: this.version, clusters: this.clusters, memories: this.memories, chats: this.chats,
      notes: this.notes, seeds: this.seeds, meta: this.meta,
    };
  }

  save() {
    clearTimeout(this._saveTimer);
    this._saveTimer = null;
    writeJSONAtomic(this.file, this.snapshot());
  }

  saveSoon() {
    if (this._saveTimer) return;
    this._saveTimer = setTimeout(() => this.save(), 400);
  }

  // ---------- clusters ----------
  clusterByName(name) {
    if (!name) return null;
    const n = name.trim().toLowerCase();
    return this.clusters.find((c) => c.name.toLowerCase() === n) || null;
  }

  ensureCluster(name) {
    const clean = String(name || '').trim().replace(/\s+/g, ' ').slice(0, 40);
    if (!clean) return this.ensureCluster('Reference notes');
    let c = this.clusterByName(clean);
    // a topic you deleted stays deleted: what the distiller would file there goes where you moved it
    const moved = !c && this.meta.topicMoves?.[clean.toLowerCase()];
    if (moved) c = this.clusters.find((x) => x.id === moved) || null;
    if (!c) {
      c = { id: uid('cl'), name: clean, createdAt: Date.now(), summary: '' };
      this.clusters.push(c);
      this.saveSoon();
    }
    return c;
  }

  /** A topic you make yourself. Making one you deleted before brings it back. */
  createCluster(name) {
    const clean = String(name || '').trim().replace(/\s+/g, ' ').slice(0, 40);
    if (!clean) throw new Error('Give the topic a name.');
    if (this.meta.topicMoves) delete this.meta.topicMoves[clean.toLowerCase()];
    const c = this.ensureCluster(clean);
    c.own = true;
    this.saveSoon();
    return c;
  }

  /** The topic linked to the project folder a session ran in, if any (a session in a subfolder counts too). */
  folderTopic(cwd) {
    const k = folderKey(cwd);
    return k ? this.clusters.find((c) => c.folder && (k === folderKey(c.folder) || k.startsWith(`${folderKey(c.folder)}/`))) || null : null;
  }

  /** Link a topic to a project folder: every session from it, and the memories made only from those, move in. */
  linkFolder(id, folder) {
    const c = this.clusters.find((x) => x.id === id);
    if (!c) throw new Error('Topic not found.');
    c.folder = folder ? String(folder) : null;
    let chats = 0, memories = 0;
    if (c.folder) {
      const ids = new Set();
      for (const chat of this.chats) {
        if (this.folderTopic(chat.cwd) !== c) continue;
        ids.add(chat.id);
        if (chat.clusterId !== c.id) { Object.assign(chat, { clusterId: c.id, clusterBy: 'you' }); chats++; }
      }
      for (const m of this.memories) {
        if (m.clusterId === c.id || m.clusterBy === 'you' || !m.sources?.length || !m.sources.every((s) => ids.has(s))) continue;
        m.clusterId = c.id;
        memories++;
      }
    }
    this.saveSoon();
    return { chats, memories };
  }

  /** Delete a topic and move everything in it to another one, so nothing is lost. */
  deleteCluster(id, intoId) {
    const c = this.clusters.find((x) => x.id === id);
    if (!c) throw new Error('Topic not found.');
    if (c.name.toLowerCase() === 'about me') throw new Error('"About me" is shared with every AI, so it can\'t be deleted.');
    const into = (intoId && intoId !== id && this.clusters.find((x) => x.id === intoId))
      || (c.name.toLowerCase() === 'reference notes' ? this.ensureCluster('Projects') : this.ensureCluster('Reference notes'));
    let moved = 0;
    for (const list of [this.memories, this.chats, this.notes]) {
      for (const x of list) if (x.clusterId === id) { x.clusterId = into.id; moved++; }
    }
    this.clusters = this.clusters.filter((x) => x.id !== id);
    this.meta.topicMoves = { ...(this.meta.topicMoves || {}), [c.name.toLowerCase()]: into.id };
    for (const [k, v] of Object.entries(this.meta.topicMoves)) if (v === id) this.meta.topicMoves[k] = into.id;
    this.saveSoon();
    return { into, moved };
  }

  // ---------- chats ----------
  chatPath(id) { return path.join(this.chatDir, `${id}.json`); }

  /** The id a device asked for, if it's well-formed and free; otherwise a new one. */
  freeId(id, prefix) {
    return typeof id === 'string' && ID_RE.test(id) && id.startsWith(`${prefix}_`) && !this.byId.has(id) ? id : uid(prefix);
  }

  createChat({ id, title = 'New chat', source = 'nexus', provider = null, model = null, createdAt, importedFrom = null, externalId = null } = {}) {
    const now = Date.now();
    const chat = {
      id: this.freeId(id, 'ch'), type: 'chat', title, source, provider, model,
      createdAt: createdAt || now, updatedAt: createdAt || now,
      messageCount: 0, summary: '', clusterId: null, tags: [],
      distill: importedFrom ? 'imported' : 'idle', distilledAt: null,
      importedFrom, externalId,
    };
    this.chats.push(chat);
    this.byId.set(chat.id, chat);
    writeJSONAtomic(this.chatPath(chat.id), { id: chat.id, messages: [] });
    this.saveSoon();
    return chat;
  }

  getMessages(chatId) {
    return readJSON(this.chatPath(chatId), { messages: [] }).messages || [];
  }

  setMessages(chatId, messages) {
    writeJSONAtomic(this.chatPath(chatId), { id: chatId, messages });
    const chat = this.byId.get(chatId);
    if (chat) {
      chat.messageCount = messages.length;
      chat.msgRev = (chat.msgRev || 0) + 1; // linked devices re-sync a chat's messages only when this moves
      const last = messages[messages.length - 1];
      chat.updatedAt = Math.max(chat.updatedAt || 0, last?.at || Date.now());
      this.saveSoon();
    }
  }

  appendMessage(chatId, msg) {
    const messages = this.getMessages(chatId);
    const m = { id: uid('m'), at: Date.now(), ...msg };
    messages.push(m);
    this.setMessages(chatId, messages);
    return m;
  }

  /** Put messages from another device (or a late answer) where they belong; returns the new ones. */
  insertMessages(chatId, list, after = null) {
    const { messages, added } = placeMessages(this.getMessages(chatId), list, after);
    if (added.length) this.setMessages(chatId, messages);
    return added;
  }

  updateChat(id, patch) {
    const chat = this.byId.get(id);
    if (!chat || chat.type !== 'chat') return null;
    Object.assign(chat, patch);
    this.saveSoon();
    return chat;
  }

  deleteChat(id) {
    this.chats = this.chats.filter((c) => c.id !== id);
    this.byId.delete(id);
    try { fs.unlinkSync(this.chatPath(id)); } catch {}
    // keep memories but detach them from the deleted chat
    for (const m of this.memories) {
      if (m.sources) m.sources = m.sources.filter((s) => s !== id);
    }
    this.saveSoon();
  }

  findChatByExternal(source, externalId) {
    if (!externalId) return null;
    return this.chats.find((c) => c.source === source && c.externalId === externalId) || null;
  }

  // ---------- memories ----------
  addMemory({ id, text, clusterId, kind = 'fact', importance = 3, tags = [], sources = [], origin = 'nexus', pinned = false }) {
    const now = Date.now();
    const m = {
      id: this.freeId(id, 'mem'), type: 'memory', text: String(text).trim(), clusterId, kind,
      importance: Math.max(1, Math.min(5, Number(importance) || 3)),
      tags: tags.slice(0, 8), sources, origin, pinned,
      createdAt: now, updatedAt: now, recalls: 0, lastRecalledAt: null,
    };
    this.memories.push(m);
    this.byId.set(m.id, m);
    this.saveSoon();
    return m;
  }

  // Nothing silently vanishes: when a memory's text changes, the old wording is kept,
  // dated, as a revision.
  updateMemory(id, patch, { by = null } = {}) {
    const m = this.byId.get(id);
    if (!m || m.type !== 'memory') return null;
    if (typeof patch.text === 'string' && patch.text.trim() && patch.text.trim() !== m.text) {
      m.revisions = [...(m.revisions || []), { text: m.text, at: m.updatedAt || m.createdAt, by: m.lastBy || m.origin || null }].slice(-20);
      m.lastBy = by;
    }
    Object.assign(m, patch, { updatedAt: Date.now() });
    this.saveSoon();
    return m;
  }

  deleteMemory(id) {
    this.memories = this.memories.filter((m) => m.id !== id);
    this.byId.delete(id);
    this.saveSoon();
  }

  // ---------- seeds ----------
  // A seed is an untested direction found in the record. It moves through the loop:
  // untested → testing → held | dead_end, and its outcome is written back as a memory.
  addSeed({ text, why = '', firstStep = '', sources = [], status = 'untested', by = null } = {}) {
    const now = Date.now();
    const s = {
      id: uid('seed'), type: 'seed', text: String(text).trim().slice(0, 300), why: String(why).slice(0, 600),
      firstStep: String(firstStep).slice(0, 400), sources: sources.slice(0, 12), status, by,
      createdAt: now, updatedAt: now, outcome: null, outcomeAt: null, chatId: null, resultId: null,
    };
    this.seeds.push(s);
    this.byId.set(s.id, s);
    this.saveSoon();
    return s;
  }

  updateSeed(id, patch) {
    const s = this.byId.get(id);
    if (!s || s.type !== 'seed') return null;
    Object.assign(s, patch, { updatedAt: Date.now() });
    this.saveSoon();
    return s;
  }

  deleteSeed(id) {
    this.seeds = this.seeds.filter((s) => s.id !== id);
    this.byId.delete(id);
    this.saveSoon();
  }

  // ---------- notes ----------
  // Your own notes. Pinned notes go to every AI in every chat; the rest are recalled
  // when relevant. remindAt (ms) makes Nexus remind you.
  addNote({ id, title = '', body = '', clusterId = null, pinned = false, remindAt = null, source = 'you' } = {}) {
    const now = Date.now();
    const n = {
      id: this.freeId(id, 'note'), type: 'note', title: String(title).trim().slice(0, 140), body: String(body),
      clusterId, pinned: !!pinned, remindAt: remindAt || null, remindedAt: null, source,
      createdAt: now, updatedAt: now,
    };
    this.notes.push(n);
    this.byId.set(n.id, n);
    this.saveSoon();
    return n;
  }

  updateNote(id, patch) {
    const n = this.byId.get(id);
    if (!n || n.type !== 'note') return null;
    Object.assign(n, patch, { updatedAt: Date.now() });
    this.saveSoon();
    return n;
  }

  deleteNote(id) {
    this.notes = this.notes.filter((n) => n.id !== id);
    this.byId.delete(id);
    this.saveSoon();
  }

  // ---------- inbox (writes from the MCP server / other processes) ----------
  writeInbox(item) {
    const file = path.join(this.inboxDir, `${uid('in')}.json`);
    writeJSONAtomic(file, { ...item, at: Date.now() });
    return file;
  }

  drainInbox() {
    let files = [];
    try { files = fs.readdirSync(this.inboxDir).filter((f) => f.endsWith('.json')); } catch { return []; }
    const items = [];
    for (const f of files.sort()) {
      const full = path.join(this.inboxDir, f);
      const item = readJSON(full, null);
      try { fs.unlinkSync(full); } catch {}
      if (item) items.push(item);
    }
    return items;
  }
}

module.exports = { BrainStore, defaultDataDir, uid, readJSON, writeJSONAtomic, SEED_CLUSTERS };
