'use strict';
// What a linked phone sees of the agents and the AIs on this PC, and what it may change.
const test = require('node:test');
const assert = require('node:assert');
const W = require('../src/phonework');

const run = (over = {}) => ({ id: 'run_1', title: 'T', task: 'x'.repeat(900), system: 'private briefing', rules: ['npm test'], allowPaths: ['C:/x'], session: 's', status: 'asking', steps: [], files: {}, used: [], saved: [], asks: [], ...over });

test('the instructions, rules and session of a task never leave the PC', () => {
  const r = run({ asks: [{ id: 'a', command: 'c'.repeat(9000) }] });
  for (const out of [W.runList([r])[0], W.runWhole(r)]) {
    for (const k of ['system', 'rules', 'allowPaths', 'session']) assert.ok(!(k in out), k);
    assert.ok(out.asks[0].command.length < 4100);
  }
});

test('a long task is cut to its newest steps, with long outputs shortened', () => {
  const steps = Array.from({ length: 300 }, (_, i) => ({ id: `s${i}`, kind: 'command', output: 'o'.repeat(5000), changes: [{ path: 'a', lines: Array.from({ length: 90 }, () => ({ s: '+', t: 'z' })), more: 5 }] }));
  const out = W.runWhole(run({ steps }));
  assert.equal(out.steps.length, 160);
  assert.equal(out.earlier, 140);
  assert.equal(out.steps.at(-1).id, 's299');
  assert.ok(out.steps[0].output.length < 1700);
  assert.equal(out.steps[0].changes[0].lines.length, 24);
  assert.equal(out.steps[0].changes[0].more, 71);
  assert.ok(JSON.stringify(out).length < 600 * 1024);
  // the phone already has them: only the one that changed is sent again
  const have = Object.fromEntries(out.steps.map((s) => [s.key, s.h]));
  steps[298].status = 'done';
  const next = W.runWhole(run({ steps }), have);
  assert.deepEqual(next.steps.map((s) => s.id), ['s298']);
  assert.equal(next.order.length, 160);
});

test('a phone can only start a task in a folder the agents here already use', () => {
  const list = W.foldersFor(['C:\\a', 'C:\\A', 'C:\\gone'], [{ folder: 'C:\\b' }, { folder: '' }], (f) => f !== 'C:\\gone');
  assert.deepEqual(list, ['C:\\a', 'C:\\b']);
});

const sub = { mode: 'subscription', ready: true, subModel: 'opus', subEffort: 'high', cli: { tool: 'Claude Code', status: { plan: 'Max', models: [{ id: 'opus', name: 'Opus', efforts: ['low', 'high'] }, { id: 'haiku', name: 'Haiku', efforts: [] }], plain: { name: 'Sonnet', efforts: ['low'] } } } };
test('the picker shows what is chosen on a subscription and by key', () => {
  const o = W.offer(sub);
  assert.deepEqual([o.name, o.effort, o.efforts.length, o.plan], ['Opus', 'high', 2, 'Max']);
  assert.deepEqual([W.offer({ ...sub, subModel: '' }).name, W.offer({ ...sub, subModel: '' }).effort], ['Sonnet', '']); // an effort it doesn't have isn't shown
  const key = W.offer({ mode: 'api', ready: true, model: 'm-9', effort: 'low', efforts: ['low'], hasKey: true }, [{ id: 'm-1' }]);
  assert.deepEqual(key.models.map((m) => m.id), ['m-9', 'm-1']); // the one in use stays on the list
  assert.equal(key.effort, 'low');
});

test('a pick from the phone changes only what it names, and only to something on offer', () => {
  const o = W.offer(sub);
  assert.deepEqual(W.pick('claude', o, { model: 'haiku' }), { subModels: { claude: 'haiku' } });
  assert.deepEqual(W.pick('claude', o, { model: '', effort: 'low' }), { subModels: { claude: '' }, subEfforts: { claude: 'low' } });
  assert.throws(() => W.pick('claude', o, { model: 'evil --flag' }));
  assert.throws(() => W.pick('claude', o, { effort: 'ultra' }));
  assert.throws(() => W.pick('openai', { ...o, sub: false }, { model: '' }));
});
