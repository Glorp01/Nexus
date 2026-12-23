// Automatic backups of the brain, and putting one back.
// Each backup is one gzipped JSON file with every memory, note, topic, idea and chat in it. Pictures
// never change once saved, so they sit beside the backups in one shared images/ folder.
// Left out on purpose: settings.json (API keys, sign-in) and sync-index.json (an old one would make
// linked phones miss changes).
'use strict';

const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const crypto = require('crypto');
const zlib = require('zlib');
const { promisify } = require('util');
const { readJSON, writeJSONAtomic } = require('./store');
const { imageDir, FILE_RE } = require('./images');

const gzip = promisify(zlib.gzip), gunzip = promisify(zlib.gunzip);
const NAME_RE = /^nexus-([a-z0-9]{6})-(\d{4}-\d{2}-\d{2}-\d{6})(-before-restore)?\.json\.gz$/;
const CHAT_ID_RE = /^[\w-]{1,60}$/; // these become file names
const DRIVE_FOLDER = 'Nexus backups';
const DAY = 864e5;
const KEEP_RECENT = 10, KEEP_MONTHS = 12;

const sha = (s) => crypto.createHash('sha1').update(s).digest('hex');
const exists = (p) => fsp.access(p).then(() => true, () => false);
const pad = (n) => String(n).padStart(2, '0');
const stamp = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
const madeAt = (name) => { const [y, m, d, t] = NAME_RE.exec(name)[2].split('-'); return +new Date(+y, m - 1, +d, +t.slice(0, 2), +t.slice(2, 4), +t.slice(4, 6)); };

/** Which of one brain's backups to remove: all but the newest ten and the last one of each month for a year. */
function toPrune(names) {
  const newest = names.filter((n) => NAME_RE.test(n)).sort((a, b) => madeAt(b) - madeAt(a));
  const keep = new Set(newest.slice(0, KEEP_RECENT));
  const months = new Set();
  for (const n of newest) {
    const month = NAME_RE.exec(n)[2].slice(0, 7);
    if (months.has(month) || months.size >= KEEP_MONTHS) continue;
    months.add(month);
    keep.add(n);
  }
  return newest.filter((n) => !keep.has(n));
}

async function copyInto(from, to) {
  await fsp.copyFile(from, `${to}.tmp`);
  await fsp.rename(`${to}.tmp`, to);
}

/** Copy pictures that aren't there yet; `only` limits it to those names. */
async function copyImages(from, to, only = null) {
  const names = (await fsp.readdir(from).catch(() => [])).filter((f) => FILE_RE.test(f) && (!only || only.has(f)));
  if (!names.length) return 0;
  await fsp.mkdir(to, { recursive: true });
  const have = new Set(await fsp.readdir(to));
  let n = 0;
  for (const f of names) if (!have.has(f)) { await copyInto(path.join(from, f), path.join(to, f)); n++; }
  return n;
}

/** Read a backup and check it's whole. Throws a sentence the person can act on. */
async function readBackup(file) {
  let text, data;
  try {
    const raw = await fsp.readFile(file);
    text = (raw[0] === 0x1f && raw[1] === 0x8b ? await gunzip(raw) : raw).toString('utf8');
    data = JSON.parse(text);
  } catch { throw new Error("That file can't be read. It may be damaged, or not fully downloaded from your drive yet."); }
  const b = data?.brain;
  const lists = ['clusters', 'memories', 'chats', 'notes', 'seeds'];
  if (data?.nexusBackup !== 1 || !b || !lists.every((k) => Array.isArray(b[k])) || !data.messages) throw new Error("That file isn't a Nexus backup.");
  if (!b.chats.every((c) => CHAT_ID_RE.test(String(c?.id)))) throw new Error("That backup has a chat Nexus can't read, so nothing was changed.");
  return { data, text, info: { madeAt: data.madeAt, memories: b.memories.length, chats: b.chats.length, notes: b.notes.length } };
}

class Backups {
  /** dir: where this PC's backups live. settings(): { auto, drive, folder }. */
  constructor({ store, dir, settings }) {
    Object.assign(this, { store, dir, settings });
    this.stateFile = path.join(dir, 'state.json');
    this.state = readJSON(this.stateFile, {}) || {};
    this.queue = Promise.resolve();
  }

  get driveDir() { const s = this.settings(); return s.drive && s.folder ? path.join(s.folder, DRIVE_FOLDER) : null; }
  get brainId() { return sha(String(this.store.meta.createdAt)).slice(0, 6); }

  remember(patch) {
    Object.assign(this.state, patch);
    fs.mkdirSync(this.dir, { recursive: true });
    writeJSONAtomic(this.stateFile, this.state);
  }

  /** Back up if anything changed (or `force`), then bring the drive copy up to date. One at a time. */
  run(opts) {
    const job = this.queue.then(() => this._run(opts));
    this.queue = job.catch(() => {});
    return job;
  }

  /** The automatic one: at most daily, though a drive that was missing is retried every time. */
  runIfDue() {
    const s = this.settings();
    if (!s.auto) return Promise.resolve(null);
    const due = Date.now() - (this.state.at || 0) > DAY * 0.9;
    return due || (s.drive && this.state.driveSig !== this.state.sig) ? this.run({ onlyDrive: !due }) : Promise.resolve(null);
  }

  async _run({ force = false, onlyDrive = false, tag = '' } = {}) {
    const { store } = this;
    if (!(store.memories.length + store.chats.length + store.notes.length)) throw new Error('There is nothing in your brain to back up yet.');
    const haveLast = !!this.state.file && await exists(path.join(this.dir, this.state.file));
    if (!onlyDrive || !haveLast) {
      const { lastSeenAt, prevSeenAt, recordLive, ...meta } = store.meta; // these move even when nothing was added
      const brain = JSON.stringify(store.snapshot());
      const sig = sha(JSON.stringify({ ...store.snapshot(), meta }));
      if (force || !haveLast || sig !== this.state.sig) await this.write(brain, sig, tag);
      else this.remember({ at: Date.now() });
    }
    if (this.driveDir) {
      try { await this.toDrive(); this.remember({ driveSig: this.state.sig, driveAt: Date.now(), driveError: null }); }
      catch (err) { this.remember({ driveError: err.friendly || `Couldn't copy to the drive folder (${err.code || err.message}).` }); }
    }
    return this.status();
  }

  async write(brain, sig, tag) {
    const { store } = this;
    const at = new Date();
    const messages = {};
    for (const { id } of JSON.parse(brain).chats) {
      try { messages[id] = JSON.parse(await fsp.readFile(store.chatPath(id), 'utf8')).messages || []; }
      catch (err) { if (err.code !== 'ENOENT') throw new Error(`A chat couldn't be read, so the backup was stopped (${id}).`); }
    }
    await fsp.mkdir(this.dir, { recursive: true });
    await copyImages(imageDir(store.dir), path.join(this.dir, 'images'));
    const file = `nexus-${this.brainId}-${stamp(at)}${tag}.json.gz`;
    const full = path.join(this.dir, file);
    await fsp.writeFile(`${full}.tmp`, await gzip(`{"nexusBackup":1,"madeAt":${+at},"brain":${brain},"messages":${JSON.stringify(messages)}}`));
    await fsp.rename(`${full}.tmp`, full);
    this.remember({ file, sig, at: +at });
    await this.prune(this.dir);
  }

  async toDrive() {
    const { folder } = this.settings();
    // a missing folder usually means the disk is unplugged, so it's reported and never made again somewhere else
    if (!await exists(folder)) throw Object.assign(new Error(), { friendly: `${folder} can't be found. Is the drive plugged in and signed in?` });
    await fsp.mkdir(this.driveDir, { recursive: true });
    await copyImages(path.join(this.dir, 'images'), path.join(this.driveDir, 'images'));
    await copyInto(path.join(this.dir, this.state.file), path.join(this.driveDir, this.state.file));
    await this.prune(this.driveDir);
  }

  /** Only this brain's own backups: two PCs may share one drive folder. */
  async prune(dir) {
    const mine = (await fsp.readdir(dir)).filter((n) => NAME_RE.exec(n)?.[1] === this.brainId);
    for (const n of toPrune(mine)) await fsp.unlink(path.join(dir, n)).catch(() => {});
  }

  async list(where) {
    const dir = where === 'drive' ? this.driveDir : this.dir;
    if (!dir) return [];
    const names = (await fsp.readdir(dir).catch(() => [])).filter((n) => NAME_RE.test(n));
    const out = await Promise.all(names.map(async (name) => ({
      name, where, at: madeAt(name), size: (await fsp.stat(path.join(dir, name)).catch(() => ({ size: 0 }))).size, safety: name.includes('-before-restore'),
    })));
    return out.sort((a, b) => b.at - a.at);
  }

  /** Full path of a listed backup, or null for a name that isn't one. */
  pathOf({ name, where }) {
    const dir = where === 'drive' ? this.driveDir : this.dir;
    return dir && NAME_RE.test(String(name)) ? path.join(dir, name) : null;
  }

  async status() {
    const { auto, drive, folder } = this.settings();
    const { at, driveAt, driveError } = this.state;
    return { auto, drive, folder, at: at || null, driveAt: driveAt || null, driveError: drive ? driveError || null : null, pc: await this.list('pc'), onDrive: await this.list('drive') };
  }

  /**
   * Get a restore ready: check the file, back up what's here now, and lay the old brain out in
   * brain/restore. applyPending() swaps it in at the next start, because a running app would save
   * its own copy over it.
   */
  async stage(file) {
    const { data, text, info } = await readBackup(file);
    const { store } = this;
    if (store.memories.length + store.chats.length + store.notes.length) await this.run({ force: true, tag: '-before-restore' });
    const dir = path.join(store.dir, 'restore');
    await fsp.rm(dir, { recursive: true, force: true });
    await fsp.mkdir(path.join(dir, 'chats'), { recursive: true });
    await copyImages(path.join(path.dirname(file), 'images'), imageDir(store.dir), new Set(text.match(/img_[a-z0-9]+\.(?:png|jpg|gif|webp)/g) || []));
    for (const c of data.brain.chats) {
      c.msgRev = (c.msgRev || 0) + (store.byId.get(c.id)?.msgRev || 0) + 1; // always new to a linked phone
      await fsp.writeFile(path.join(dir, 'chats', `${c.id}.json`), JSON.stringify({ id: c.id, messages: data.messages[c.id] || [] }));
    }
    await fsp.writeFile(path.join(dir, 'brain.json'), JSON.stringify(data.brain));
    await fsp.writeFile(path.join(dir, 'ready'), String(info.madeAt)); // last, so a half-made one is never used
    return info;
  }
}

/** Finish a restore before the brain is opened. Every step can be repeated if the PC stops halfway. */
function applyPending(brainDir) {
  const dir = path.join(brainDir, 'restore');
  if (!fs.existsSync(path.join(dir, 'ready'))) { fs.rmSync(dir, { recursive: true, force: true }); return null; }
  const at = Number(fs.readFileSync(path.join(dir, 'ready'), 'utf8')) || null;
  const live = path.join(brainDir, 'chats'), next = path.join(dir, 'chats'), old = path.join(dir, 'chats-old');
  if (fs.existsSync(next)) {
    if (fs.existsSync(live)) { fs.rmSync(old, { recursive: true, force: true }); fs.renameSync(live, old); }
    fs.renameSync(next, live);
  }
  if (fs.existsSync(path.join(dir, 'brain.json'))) fs.renameSync(path.join(dir, 'brain.json'), path.join(brainDir, 'brain.json'));
  fs.unlinkSync(path.join(dir, 'ready'));
  fs.rmSync(dir, { recursive: true, force: true });
  return at;
}

/** A brain.json that can't be read is set aside, so starting empty doesn't write over it. */
function setAsideDamaged(brainDir) {
  const file = path.join(brainDir, 'brain.json');
  if (!fs.existsSync(file)) return null;
  try { JSON.parse(fs.readFileSync(file, 'utf8')); return null; } catch {}
  const aside = path.join(brainDir, `brain.damaged-${stamp(new Date())}.json`);
  fs.copyFileSync(file, aside);
  return aside;
}

module.exports = { Backups, readBackup, applyPending, setAsideDamaged, toPrune };
