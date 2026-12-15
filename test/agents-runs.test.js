'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { BrainStore } = require('../src/store');
const { AgentRuns } = require('../src/agents/runs');
const { lineDiff } = require('../src/agents/diff');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-runs-'));
test.after(() => fs.rmSync(root, { recursive: true, force: true }));
const store = new BrainStore(path.join(root, 'brain'));
store.saveSoon = () => {};
const c = store.ensureCluster('Projects');
const mem = store.addMemory({ text: 'The rover uses a 3S battery', clusterId: c.id });
const proj = path.join(root, 'proj');
fs.mkdirSync(proj);
fs.writeFileSync(path.join(proj, 'a.txt'), 'one\ntwo\n');

const make = (dir = path.join(root, 'profile', 'agents')) => {
  const d = {};
  const fake = (o) => { Object.assign(d, o, { sent: d.sent || [], starts: (d.starts || 0) + 1 }); return { send: (t) => d.sent.push(t), stop: () => { d.stopped = true; }, close() {}, kill() { d.killed = true; } }; };
  const runs = new AgentRuns({ dir, store: () => store, mcp: () => ({ command: 'x', args: [], env: {} }), userName: () => 'Sam', drivers: { claude: fake } });
  return { runs, d };
};
const tick = () => new Promise((r) => setImmediate(r));

test('a run: memories given, edit tracked, command asked, finished, continued', async () => {
  const { runs, d } = make();
  const run = runs.start({ task: 'Change the rover battery file', provider: 'claude', folder: proj });
  assert.deepEqual(run.used, [mem.id]);
  assert.match(d.system, /3S battery/);
  d.on({ t: 'session', id: 'S1' });
  d.on({ t: 'step', id: 'e1', kind: 'edit', paths: [path.join(proj, 'a.txt')], status: 'running' });
  assert.equal(await d.ask({ id: 'e1', kind: 'edit', paths: [path.join(proj, 'a.txt')] }), true);
  fs.writeFileSync(path.join(proj, 'a.txt'), 'one\n2\nthree\n');
  d.on({ t: 'step', id: 'e1', status: 'done' });
  assert.deepEqual({ ...run.files['a.txt'], at: 0 }, { how: 'edited', at: 0, add: 2, del: 1 });
  const p = d.ask({ id: 'c1', kind: 'command', command: 'npm install x' });
  assert.equal(run.status, 'asking');
  assert.equal(run.asks[0].covers, 'npm install');
  runs.answer(run.id, run.asks[0].id, 'task');
  assert.equal(await p, true);
  assert.equal(run.status, 'working');
  assert.equal(await d.ask({ id: 'c2', kind: 'command', command: 'npm install y' }), true);
  fs.writeFileSync(path.join(proj, 'b.txt'), 'b');
  d.on({ t: 'step', id: 'l1', kind: 'command', command: 'Get-Content b.txt; Get-ChildItem -Force;', status: 'running' });
  d.on({ t: 'step', id: 'l1', kind: 'command', command: 'Get-Content b.txt; Get-ChildItem -Force;', status: 'done' });
  assert.equal(run.files['b.txt'].how, 'read');
  assert.equal(run.steps.find((s) => s.id === 'l1').kind, 'read');
  d.on({ t: 'turn', ok: true });
  assert.equal(run.status, 'done');
  runs.say(run.id, 'And now the readme');
  assert.equal(run.status, 'working');
  assert.equal(d.starts, 1);
  d.on({ t: 'exit', error: 'boom' });
  assert.equal(run.status, 'failed');
  runs.say(run.id, 'again');
  assert.equal(d.starts, 2);
  assert.equal(d.resume, 'S1');
  runs.stop(run.id);
});

test('an agent that dies or is stopped while it waits gets no, not silence', async () => {
  const { runs, d } = make();
  const a = runs.start({ task: 'x', provider: 'claude', folder: proj });
  const p = d.ask({ id: 'c', kind: 'command', command: 'npm publish' });
  runs.stop(a.id);
  assert.equal(await p, false);
  assert.equal(a.status, 'stopped');
  assert.equal(a.asks.length, 0);
  assert.equal(await d.ask({ id: 'c', kind: 'edit', paths: [path.join(proj, 'a.txt')] }), false); // late question
});

test('closing Nexus mid-run is remembered', () => {
  const dir = path.join(root, 'profile', 'agents2');
  const { runs } = make(dir);
  const r = runs.start({ task: 'x', provider: 'claude', folder: proj });
  runs.save(r);
  assert.equal(make(dir).runs.get(r.id).status, 'stopped');
});

test('live import leaves agent runs out, even after they are removed', async () => {
  const dir = path.join(root, 'profile', 'agents3');
  const { runs, d } = make(dir);
  const r = runs.start({ task: 'x', provider: 'claude', folder: proj });
  d.on({ t: 'session', id: 'S9' });
  runs.remove(r.id);
  assert.ok(make(dir).runs.sessions().has('S9'));
});

test('bad starts are refused', () => {
  const { runs } = make();
  assert.throws(() => runs.start({ task: '', provider: 'claude', folder: proj }));
  assert.throws(() => runs.start({ task: 'x', provider: 'claude', folder: path.join(root, 'nope') }));
  assert.throws(() => runs.start({ task: 'x', provider: 'claude', folder: path.parse(root).root }));
  assert.throws(() => runs.start({ task: 'x', provider: 'claude', folder: root })); // holds the agents folder
  assert.throws(() => runs.start({ task: 'x', provider: 'zzz', folder: proj }));
});

test('Nexus only works in its own empty folder', async () => {
  const { runs, d } = make();
  const r = runs.start({ task: 'x', provider: 'claude', nexusOnly: true });
  assert.deepEqual(fs.readdirSync(r.folder), []);
  assert.equal(await d.ask({ kind: 'command', command: 'ls' }), false);
  runs.remove(r.id);
  assert.equal(runs.get(r.id), null);
});

test('line diff', () => {
  const d = lineDiff('a\nb\nc\n', 'a\nx\nc\nd\n');
  assert.equal(d.add, 2);
  assert.equal(d.del, 1);
  assert.equal(lineDiff('a\r\nb', 'a\nb').add, 0);
});
