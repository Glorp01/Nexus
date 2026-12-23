'use strict';
const test = require('node:test');
const assert = require('node:assert');

const fs = require('fs');
const os = require('os');
const path = require('path');
const { BrainStore } = require('../src/store');
const review = require('../src/review');
const boards = require('../src/boards');

const DAY = 864e5;
const NOW = +new Date(2026, 11, 23, 12);
const mem = (id, text, clusterId = 'a', more = {}) => ({ id, type: 'memory', text, clusterId, kind: 'fact', importance: 3, createdAt: NOW - DAY, sources: [], tags: [], ...more });
const load = () => import('../renderer/think.js');

test('graph sums: the middle of a chain bridges it, a path is found, strangers are loose', async () => {
  const T = await load();
  const nodes = ['a', 'b', 'c', 'd', 'e'].map((id, idx) => ({ idx, id, kind: 'memory', item: mem(id, id), group: idx < 2 ? 'x' : 'y' }));
  const links = [[0, 1], [1, 2], [2, 3]].map(([a, b]) => ({ a, b, s: 1, type: 'related', why: [] }));
  const near = nodes.map(() => []);
  for (const l of links) { near[l.a].push({ to: l.b, l }); near[l.b].push({ to: l.a, l }); }
  const g = { nodes, links, near, at: new Map(nodes.map((n) => [n.id, n])) };
  assert.deepStrictEqual([...T.between(g)], [0, 4, 4, 0, 0]);
  assert.ok(Math.abs(T.rank(g).reduce((x, y) => x + y, 0) - 1) < 1e-9);
  assert.deepStrictEqual(T.pathBetween(g, 'a', 'd').map((s) => s.node.id), ['a', 'b', 'c', 'd']);
  assert.strictEqual(T.pathBetween(g, 'a', 'e'), null);
  const r = T.analyse(g, [{ id: 'x', name: 'X' }, { id: 'y', name: 'Y' }]);
  assert.deepStrictEqual(r.loose.map((n) => n.id), ['e']);
  assert.deepStrictEqual(r.bridges.map((b) => b.n.id).sort(), ['b', 'c']);
});

test('Calculate reads plain questions and works them out', async () => {
  const T = await load();
  const clusters = [{ id: 'a', name: 'School' }, { id: 'b', name: 'Reference notes' }];
  const brain = {
    clusters, notes: [], chats: [{ id: 'c1', type: 'chat', title: 'Rover', createdAt: NOW - 3 * DAY, provider: 'claude' }],
    memories: [mem('1', 'Use Rust', 'a', { kind: 'decision', importance: 5 }), mem('2', 'Use Go', 'b', { kind: 'decision', importance: 2, createdAt: +new Date(2026, 9, 5) }), mem('3', 'Rover weighs 9 kg', 'b', { recalls: 7 })],
  };
  const run = (q) => { const p = T.parseQuery(q, clusters, NOW); return { p, r: T.calculate(p, brain, () => 'claude', NOW) }; };
  assert.strictEqual(run('how many decisions').r.value, 2);
  assert.strictEqual(run('decisions in School').r.value, 1);
  assert.strictEqual(run('memories in reference notes').r.value, 2);
  assert.strictEqual(run('average importance of decisions').r.value, 3.5);
  const m = run('decisions by month').r;
  assert.deepStrictEqual(m.rows.map((x) => x.value), [1, 0, 1]); // November is shown as empty
  assert.deepStrictEqual([run('decisions last 7 days').r.value, run('decisions last 7 days').r.before], [1, 0]);
  assert.strictEqual(run('decisions since november').r.value, 1);
  assert.strictEqual(run('entries about rover').r.value, 2);
  assert.strictEqual(run('top 1 most used memories').r.top[0].id, '3');
  assert.deepStrictEqual(run('decisions flurble').p.unknown, ['flurble']);
});

test('topics on the land never sit on top of each other', async () => {
  const T = await load();
  const topics = Array.from({ length: 12 }, (_, i) => ({ id: `t${i}`, n: 5 + i * 9 }));
  const P = T.placeTopics(topics, [{ a: topics[0], b: topics[11], n: 9 }]);
  for (const p of P) for (const q of P) if (p !== q) assert.ok(Math.hypot(p.x - q.x, p.z - q.z) > (p.r + q.r) * 0.75);
});

test('Charts: streaks, focus, pace, trending words, and tiles that fill their space', async () => {
  const T = await load();
  const on = (d, text = 'x', c = 'a') => mem(`${d}${text}${c}`, text, c, { createdAt: NOW - d * DAY });
  const h = T.habits([on(1), on(2), on(3), on(6), on(7), on(8), on(9), on(2, 'y', 'b'), on(3, 'y', 'b'), on(1, 'y', 'b'), on(40)], NOW);
  assert.deepStrictEqual([h.streak, h.best, h.recent, h.before], [3, 4, 10, 1]); // nothing yet today doesn't end a streak
  assert.ok(h.focus > 1.7 && h.focus < 2);
  // Dec 23 2026 is a Wednesday: this week isn't over, so it isn't counted
  const weekly = Array.from({ length: 10 }, (_, w) => Array.from({ length: 10 - w }, (_, i) => mem(`${w}-${i}`, 'x', 'a', { createdAt: NOW - (w * 7 + 5) * DAY }))).flat();
  const p = T.pace(weekly, NOW);
  assert.deepStrictEqual(p.weeks.slice(-3).map((w) => w.n), [8, 9, 10]);
  assert.deepStrictEqual(p.next.map((w) => Math.round(w.n)), [11, 12, 13, 14]);
  assert.strictEqual(p.goal.n, 100);
  const old = [50, 60, 70, 80, 90].map((d) => on(d, `violin lesson ${d}`)), recent = [1, 2, 3, 4, 5].map((d) => on(d, `rover chassis ${d}`));
  const t = T.trends([...old, ...recent], NOW);
  assert.ok(t.enough && t.rising.some((x) => x.w === 'rover') && t.fading.some((x) => x.w === 'violin') && !t.rising.some((x) => x.w === 'violin'));
  const R = T.river([...old, ...recent.map((e) => ({ ...e, clusterId: 'b' }))], [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }], NOW);
  assert.strictEqual(R.layers.flatMap((l) => l.raw).reduce((x, y) => x + y, 0), 8); // the two from this unfinished week are left out
  const box = T.tiles([{ n: 6 }, { n: 3 }, { n: 2 }, { n: 1 }, { n: 0 }], 0, 0, 200, 100);
  assert.strictEqual(box.length, 4);
  assert.ok(Math.abs(box.reduce((s, r) => s + r.w * r.h, 0) - 20000) < 1e-6 && box.every((r) => r.x + r.w < 200.01 && r.y + r.h < 100.01));
});

test('reviews come back later each time, sooner when forgotten; boards keep only what they may hold', () => {
  const store = new BrainStore(fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-think-')));
  const a = store.addMemory({ text: 'The iron is in drawer three', clusterId: store.clusters[0].id });
  a.createdAt = NOW - 5 * DAY;
  assert.deepStrictEqual(review.dueNow(store, NOW), [a.id]);
  assert.deepStrictEqual(['good', 'good', 'easy', 'again'].map((h) => review.grade(store, a.id, h, NOW).days), [2, 4, 13, 0]);
  assert.deepStrictEqual(review.dueNow(store, NOW), []);
  assert.deepStrictEqual(review.dueNow(store, NOW + DAY), [a.id]);
  review.grade(store, a.id, 'never', NOW);
  assert.deepStrictEqual(review.dueNow(store, NOW + 900 * DAY), []);
  assert.ok(!review.grade(store, 'nope', 'good').ok);

  assert.ok(boards.save(store, { id: 'b1', name: ' Plan ', items: [{ id: 'i', x: 'NaN', y: 4, text: 'hi' }, { id: 'j', x: 1, y: 1, ref: a.id }], wires: [['i', 'j'], ['i', 'gone'], ['i', 'i']] }).ok);
  const [b] = store.meta.boards;
  assert.deepStrictEqual([b.name, b.items[0].x, b.items[1].ref, b.wires], ['Plan', 0, a.id, [['i', 'j']]]);
  clearTimeout(store._saveTimer);
});
