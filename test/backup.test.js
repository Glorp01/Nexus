'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { BrainStore } = require('../src/store');
const { saveImage, imageDir } = require('../src/images');
const { SyncIndex } = require('../src/syncindex');
const { Backups, applyPending, setAsideDamaged, toPrune } = require('../src/backup');

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10]), Buffer.alloc(20)]);

function setup() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-backup-'));
  const drive = path.join(root, 'drive');
  fs.mkdirSync(drive);
  const store = new BrainStore(path.join(root, 'brain'));
  const pic = saveImage(store.dir, { name: 'a.png', data: PNG });
  const chat = store.createChat({ title: 'Trip' });
  store.setMessages(chat.id, [{ id: 'm1', role: 'user', content: 'Kyoto?', at: 1 }]);
  const mem = store.addMemory({ text: 'Going to Japan in June', clusterId: store.clusters[0].id });
  store.addNote({ title: 'Pic', body: `![a](nexus-img://i/${pic.file})` });
  store.save();
  const cfg = { auto: true, drive: false, folder: null };
  return { root, drive, store, pic, chat, mem, cfg, b: new Backups({ store, dir: path.join(root, 'backups'), settings: () => cfg }) };
}

test('a restore brings back changed, deleted and added things exactly, and keeps a way back', async () => {
  const { b, store, chat, mem, pic } = setup();
  const s = await b.run();
  assert.strictEqual(s.pc.length, 1);
  store.updateMemory(mem.id, { text: 'wrong' });
  store.deleteChat(chat.id);
  fs.unlinkSync(path.join(imageDir(store.dir), pic.file));
  const extra = store.createChat({ title: 'Later' });
  store.save();

  await b.stage(b.pathOf(s.pc[0]));
  store.save(); // the app saves once more as it quits
  assert.ok(applyPending(store.dir));
  const after = new BrainStore(store.dir);
  assert.strictEqual(after.byId.get(mem.id).text, 'Going to Japan in June');
  assert.strictEqual(after.getMessages(chat.id)[0].content, 'Kyoto?');
  assert.ok(!after.byId.has(extra.id) && !fs.existsSync(after.chatPath(extra.id)));
  assert.ok(fs.existsSync(path.join(imageDir(store.dir), pic.file)));
  assert.ok(!fs.existsSync(path.join(store.dir, 'restore')));
  assert.strictEqual((await b.list('pc')).filter((x) => x.safety).length, 1);
  assert.strictEqual(applyPending(store.dir), null);
});

test('a linked phone gets the restored brain: what was deleted returns, and what came later goes', async () => {
  const { b, root, store, chat, mem } = setup();
  const file = path.join(root, 'sync-index.json');
  const scan = (s) => { // as main.js lists the brain for the phone
    const ix = new SyncIndex(file);
    ix.scan([...s.memories.map((m) => [`mem:${m.id}`, m]), ...s.chats.map((c) => [`msgs:${c.id}`, undefined, `${c.messageCount}|${c.msgRev || 0}`])]);
    ix.save();
    return ix;
  };
  scan(store);
  const { pc } = await b.run();
  store.deleteMemory(mem.id);
  store.setMessages(chat.id, [{ id: 'm9', role: 'user', content: 'Osaka?', at: 9 }]);
  const later = store.addMemory({ text: 'Added after the backup', clusterId: store.clusters[0].id });
  const seen = scan(store).rev; // the phone is up to date with the deletion
  await b.stage(b.pathOf(pc[0]));
  applyPending(store.dir);
  const news = new Map(scan(new BrainStore(store.dir)).since(seen));
  assert.strictEqual(news.get(`mem:${mem.id}`).d, false);
  assert.strictEqual(news.get(`mem:${later.id}`).d, true);
  assert.ok(news.has(`msgs:${chat.id}`));
});

test('a restore stopped halfway finishes at the next start; a half-made one is ignored', async () => {
  const { b, store, chat } = setup();
  const s = await b.run();
  await b.stage(b.pathOf(s.pc[0]));
  const dir = path.join(store.dir, 'restore');
  fs.renameSync(path.join(store.dir, 'chats'), path.join(dir, 'chats-old')); // power cut right here
  assert.ok(applyPending(store.dir));
  assert.strictEqual(new BrainStore(store.dir).getMessages(chat.id).length, 1);
  await b.stage(b.pathOf(s.pc[0]));
  fs.unlinkSync(path.join(dir, 'ready'));
  assert.strictEqual(applyPending(store.dir), null);
  assert.strictEqual(new BrainStore(store.dir).memories.length, 1);
});

test('nothing new means no new file; drive copies follow the switch and a missing drive is reported', async () => {
  const { b, cfg, drive, store } = setup();
  await b.run();
  assert.strictEqual((await b.run()).pc.length, 1);
  assert.deepStrictEqual(fs.readdirSync(drive), []);
  Object.assign(cfg, { drive: true, folder: drive });
  let s = await b.run();
  assert.strictEqual(s.onDrive.length, 1);
  assert.strictEqual(fs.readdirSync(path.join(drive, 'Nexus backups', 'images')).length, 1);
  cfg.folder = path.join(drive, 'unplugged');
  store.addMemory({ text: 'new', clusterId: store.clusters[0].id });
  b.state.at = 0;
  s = await b.runIfDue();
  assert.match(s.driveError, /can't be found/);
  assert.ok(!fs.existsSync(cfg.folder));
  cfg.folder = drive;
  s = await b.runIfDue(); // not due yet, but the drive is behind
  assert.strictEqual(s.driveError, null);
  assert.ok(s.onDrive.some((x) => x.name === b.state.file));
});

test('damaged files are refused or set aside, and names from outside are checked', async () => {
  const { b, root, store } = setup();
  const bad = path.join(root, 'bad.json.gz');
  fs.writeFileSync(bad, 'nope');
  await assert.rejects(b.stage(bad), /can't be read/);
  fs.writeFileSync(bad, JSON.stringify({ nexusBackup: 1, messages: {}, brain: { clusters: [], memories: [], notes: [], seeds: [], chats: [{ id: '../../x' }] } }));
  await assert.rejects(b.stage(bad), /nothing was changed/);
  assert.strictEqual(b.pathOf({ where: 'pc', name: '../settings.json' }), null);
  assert.strictEqual(setAsideDamaged(store.dir), null);
  fs.writeFileSync(store.file, '{"mem');
  assert.ok(fs.existsSync(setAsideDamaged(store.dir)));
});

test('pruning keeps the newest ten and one a month', () => {
  const names = [];
  for (let m = 1; m <= 12; m++) for (const d of ['05', '20']) names.push(`nexus-abc123-2026-${String(m).padStart(2, '0')}-${d}-120000.json.gz`);
  const gone = toPrune([...names, 'holiday.jpg']);
  assert.ok(!gone.includes('holiday.jpg'));
  assert.strictEqual(names.length - gone.length, 10 + 7);
  assert.ok(!gone.includes('nexus-abc123-2026-01-20-120000.json.gz') && gone.includes('nexus-abc123-2026-01-05-120000.json.gz'));
});
