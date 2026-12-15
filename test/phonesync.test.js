'use strict';
// The phone was away; now it's back. What it did there has to land in the brain once, in order,
// without undoing what was done on the PC meanwhile.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { BrainStore } = require('../src/store');
const P = require('../src/phonesync');
const T = require('../src/turns');

const phone = { id: 'dev_1', name: 'S25' };
const fresh = (t) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-phone-')); const s = new BrainStore(d); t.after(() => { clearTimeout(s._saveTimer); fs.rmSync(d, { recursive: true, force: true }); }); return s; };
const CH = 'ch_aaaaaaaaaaaa';
const q = (id, at, content = id) => ({ id, role: 'user', content, at });
const a = (id, at, content = id) => ({ id, role: 'assistant', content, at, provider: 'claude', model: 'm' });
const ids = (s, c = CH) => s.getMessages(c).map((m) => m.id).join(' ');

test('a chat made on the phone arrives once, however often it is sent', (t) => {
  const s = fresh(t);
  const one = { id: CH, chat: { title: 'Trip', createdAt: 1000 }, messages: [q('q1', 1000)], before: 0 };
  P.mergeTurn(s, phone, one);
  P.mergeTurn(s, phone, one);
  const two = { id: CH, chat: {}, messages: [a('a1', 2000)], after: 'q1', before: 1 };
  P.mergeTurn(s, phone, two);
  P.mergeTurn(s, phone, two);
  assert.equal(ids(s), 'q1 a1');
  const c = s.byId.get(CH);
  assert.equal(c.title, 'Trip');
  assert.equal(c.distill, 'pending');
  assert.equal(c.provider, 'claude');
  assert.equal(s.getMessages(CH)[0].from, 'S25');
});

test('the same chat continued on both sides keeps every question with its answer', (t) => {
  const s = fresh(t);
  P.mergeTurn(s, phone, { id: CH, messages: [q('q1', 10), a('a1', 20)] });
  s.appendMessage(CH, q('pcQ', 100));
  s.appendMessage(CH, a('pcA', 200));
  P.mergeTurn(s, phone, { id: CH, messages: [q('phQ', 150)], before: 2 });
  P.mergeTurn(s, phone, { id: CH, messages: [a('phA', 250)], after: 'phQ', before: 3 });
  P.mergeTurn(s, phone, { id: CH, messages: [q('early', 50)], before: 2 });
  assert.equal(ids(s), 'q1 a1 early pcQ pcA phQ phA');
});

test('a chat deleted on the PC but continued on the phone comes back whole', (t) => {
  const s = fresh(t);
  const op = { id: CH, chat: { title: 'Kept' }, messages: [q('q2', 30)], before: 2 };
  assert.deepEqual(P.mergeTurn(s, phone, op), { need: 'full' });
  assert.equal(s.chats.length, 0);
  P.mergeTurn(s, phone, { ...op, full: true, messages: [q('q1', 10), a('a1', 20), q('q2', 30)] });
  assert.equal(ids(s), 'q1 a1 q2');
});

test('waiting questions are queued once, and not if already answered or being answered', (t) => {
  const s = fresh(t);
  const op = { id: CH, messages: [q('q1', 10)], provider: 'gemini', before: 0 };
  assert.equal(P.queueAsk(s, phone, op).waiting, true);
  P.queueAsk(s, phone, op);
  assert.deepEqual(s.byId.get(CH).asks, [{ msgId: 'q1', provider: 'gemini' }]);
  P.queueAsk(s, phone, { id: CH, messages: [q('q2', 20)], provider: 'all', before: 1 });
  s.insertMessages(CH, [a('a1', 999)], 'q1');
  assert.equal(ids(s), 'q1 a1 q2');
  s.updateChat(CH, { asks: [] });
  assert.equal(P.queueAsk(s, phone, op).waiting, false);
  assert.equal(P.queueAsk(s, phone, { id: CH, messages: [q('q2', 20)], provider: 'claude' }, { busy: true }).waiting, false);
  assert.equal(P.queueAsk(s, phone, { id: CH, messages: [q('q2', 20)], provider: 'claude' }).waiting, true);
});

test('a delete from the phone does not take what changed on the PC since', (t) => {
  const s = fresh(t);
  const n = s.addNote({ title: ' List ', body: 'milk' });
  const was = { title: ' List ', body: 'milk' };
  assert.equal(P.changedSince(n, was), false);
  s.updateNote(n.id, { body: 'milk, eggs' });
  assert.equal(P.changedSince(n, was), true);
  assert.equal(P.changedSince(n, undefined), false); // the 1.0 phone app doesn't say what it saw
});

test('a memory reworded on both sides: the newer wording wins, the other stays in its history', (t) => {
  const s = fresh(t);
  const m = s.addMemory({ text: 'likes tea', clusterId: 'x' });
  const at = Date.now();
  s.updateMemory(m.id, { text: 'likes green tea' });
  m.updatedAt = at + 5000;
  assert.equal(P.memoryPatch(s, { id: m.id, at, patch: { text: 'likes coffee' }, prev: { text: 'likes tea' } }), null);
  assert.equal(m.text, 'likes green tea');
  assert.ok(m.revisions.some((r) => r.text === 'likes coffee'));
  assert.deepEqual(P.memoryPatch(s, { id: m.id, at: at + 9000, patch: { text: 'likes coffee' }, prev: { text: 'likes tea' } }), { text: 'likes coffee' });
});

test('memories made on the phone keep their ids, fold into what exists, and arrive once', (t) => {
  const s = fresh(t);
  const old = s.addMemory({ text: 'The rover uses a 3S battery pack today', clusterId: s.clusters[0].id });
  P.mergeTurn(s, phone, { id: CH, messages: [q('q1', 10), a('a1', 20)] });
  const op = { id: CH, count: 2, out: { summary: 'S', cluster: 'Projects', memories: [
    { id: 'mem_bbbbbbbbbbbb', text: 'The rover uses a 3S battery pack', kind: 'fact' },
    { id: 'mem_cccccccccccc', text: 'Wants to visit Kyoto in April with Sam', kind: 'plan' }] } };
  const r = P.applyPhoneMemories(s, op);
  assert.deepEqual(r.ids, { mem_bbbbbbbbbbbb: old.id, mem_cccccccccccc: 'mem_cccccccccccc' });
  P.applyPhoneMemories(s, op);
  assert.equal(s.memories.length, 2);
  assert.equal(s.byId.get(CH).distill, 'done');
});

test('a device cannot put odd things in a message', () => {
  const [m] = P.cleanMessages([{ id: 'q1', role: 'system', content: 5, at: 9e15, evil: 1, images: [{ file: '../../x.png' }] }], phone, 100);
  assert.deepEqual(m, { id: 'q1', role: 'user', content: '5', at: 100, from: 'S25' });
});

test('placing keeps the list untouched when nothing is new', () => {
  const l = [q('q1', 1)];
  assert.equal(T.placeMessages(l, [q('q1', 1)]).messages, l);
});
