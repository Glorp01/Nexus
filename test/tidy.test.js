'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { BrainStore } = require('../src/store');
const { undo } = require('../src/actions');
const tidy = require('../src/tidy');

const DAY = 864e5;
function setup(list) {
  const store = new BrainStore(fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-tidy-')));
  const cl = store.clusters[0].id;
  const mems = list.map(([text, kind = 'fact', days = 1, more = {}]) => {
    const m = store.addMemory({ text, kind, clusterId: cl, ...more });
    m.createdAt = m.updatedAt = Date.now() - days * DAY;
    return m;
  });
  return { store, mems, at: (g) => g.map((x) => x.ids.map((id) => mems.findIndex((m) => m.id === id)).sort()) };
}

test('finds repeats, disagreements and passed plans, and leaves logs and different things alone', () => {
  const { store, at } = setup([
    ['Prefers short, direct answers with the reason after', 'preference'],
    ['Likes answers that are short and direct, reason after', 'preference'],
    ['The makerspace is open until 10 pm on weekdays'],
    ['The makerspace is open until 8 pm on weekdays'],
    ['Uses Notion for daily notes', 'decision'],
    ['No longer uses Notion for daily notes', 'decision'],
    ['Get a driving licence next month', 'plan', 100],
    ['Ran 8 km along the river'], ['Ran 6 km along the river'], ['Ran 11 km along the river'],
    ['Sam leads the robotics club', 'person'],
    ['Is the rover chassis strong enough?', 'question'],
    ['Dad fixes old radios', 'person'],
  ]);
  const r = tidy.findIssues(store);
  assert.deepStrictEqual(at(r.same), [[0, 1]]);
  assert.deepStrictEqual(at(r.differ).sort(), [[2, 3], [4, 5]]);
  assert.deepStrictEqual(at(r.old), [[6]]);
});

test('different things about the same named project are not repeats; the same thing said twice is', () => {
  const { store, at } = setup([
    ['Looked into the sign-up form for the demo'], ['Measured the sign-up form on the train'], ['Simplified the sign-up form again'],
    ['Repaired the sign-up form with Priya'], ['Documented the sign-up form to save money'], ['Cleaned up the sign-up form at the makerspace'],
    ['Wants to visit Japan next summer for two weeks'], ['Plans a two week trip to Japan next summer'],
    ['Sam leads the robotics club', 'person'], ['Sam runs the robotics club and has the chassis files', 'person'],
    ...Array.from({ length: 80 }, (_, i) => [`filler${i} other${i} words${i}`]), // word weights need a brain of some size
  ]);
  assert.deepStrictEqual(at(tidy.findIssues(store).same).sort(), [[6, 7], [8, 9]]);
});

test('merging keeps every wording and source, moves citations, and can be undone', () => {
  const { store, mems: [a, b] } = setup([['Sam leads the robotics club', 'person', 9, { sources: ['c1'] }], ['Sam runs the robotics club', 'person', 3, { sources: ['c2'], pinned: true }]]);
  const seed = store.addSeed({ text: 'Ask Sam', sources: [a.id, b.id] });
  const before = JSON.stringify([a, b, seed.sources]);
  const r = tidy.merge(store, a.id, [a.id, b.id]);
  assert.ok(r.ok && !store.byId.has(b.id));
  assert.deepStrictEqual([a.sources, a.pinned, a.revisions[0].text, seed.sources], [['c1', 'c2'], true, 'Sam runs the robotics club', [a.id]]);
  assert.ok(undo(store, r.undoId).ok);
  assert.strictEqual(JSON.stringify([store.byId.get(a.id), store.byId.get(b.id), seed.sources]), before);
  assert.strictEqual(tidy.merge(store, a.id, [a.id, 'gone']).ok, false);
});

test('a dismissed suggestion stays away until the wording changes', () => {
  const { store, mems } = setup([['The makerspace is open until 10 pm on weekdays'], ['The makerspace is open until 8 pm on weekdays']]);
  const [d] = tidy.findIssues(store).differ;
  tidy.dismiss(store, d.key);
  assert.strictEqual(tidy.findIssues(store).differ.length, 0);
  store.updateMemory(mems[0].id, { text: 'The makerspace is open until 9 pm on weekdays' });
  assert.strictEqual(tidy.findIssues(store).differ.length, 1);
});

test('dates in plans', () => {
  const from = +new Date(2026, 10, 10);
  const day = (t) => { const d = tidy.dueDate(t, from); return d && new Date(d).toLocaleDateString('en-CA'); };
  assert.strictEqual(day('Book flights by the end of January'), '2027-02-01');
  assert.strictEqual(day('Apply in December 2026'), '2027-01-01');
  assert.strictEqual(day('Run a half marathon in spring'), null);
  assert.strictEqual(day('We may march on'), '2027-04-01'); // a known miss: "march" the verb
});

test('an AI check adds pairs wording alone misses, and ignores bad replies', async () => {
  const { store, mems } = setup([['Takes notes in Notion'], ['Moved everything to Obsidian']]);
  assert.strictEqual(tidy.findIssues(store).differ.length, 0);
  await tidy.aiCheck(store, async () => '{"pairs":[{"a":1,"b":2,"why":"Different apps."},{"a":9,"b":1},{"a":1,"b":1}]}');
  const [d] = tidy.findIssues(store).differ;
  assert.strictEqual(d.why, 'Different apps.');
  assert.deepStrictEqual([...d.ids].sort(), mems.map((m) => m.id).sort());
  await assert.rejects(tidy.aiCheck(store, async () => 'sorry'));
});
