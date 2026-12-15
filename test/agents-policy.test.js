'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const P = require('../src/agents/policy');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-policy-'));
const folder = path.join(root, 'proj');
fs.mkdirSync(path.join(folder, 'src'), { recursive: true });
fs.mkdirSync(path.join(root, 'proj-other'));
fs.writeFileSync(path.join(root, 'secret.txt'), 'x');
fs.symlinkSync(root, path.join(folder, 'link'), 'junction');
test.after(() => fs.rmSync(root, { recursive: true, force: true }));
const run = (o = {}) => ({ access: 'commands', folder, rules: [], allowPaths: [], ...o });
const cmd = (command) => ({ kind: 'command', command });

test('paths stay in the folder', () => {
  assert.ok(P.inFolder(folder, 'src/a.js'));
  assert.ok(P.inFolder(folder, path.join(folder, 'new', 'b.js')));
  assert.ok(P.inFolder(folder, `/${folder.replace(/\\/g, '/')}/a.js`));
  for (const p of ['../secret.txt', path.join(root, 'proj-other', 'x'), 'link/secret.txt', '~/x', 'a.txt:stream', '']) assert.ok(!P.inFolder(folder, p), p);
});

test('plain look commands', () => {
  for (const c of ['cat src/a.js', 'Get-Content -Raw -LiteralPath data.txt', 'rg -n foo src', 'ls', 'ls;', 'Get-ChildItem -Force; Get-Content -Raw A.md -ErrorAction SilentlyContinue', `cd "${folder.replace(/\\/g, '/')}" && cat src/a.js`, `cat ${path.join(folder, 'src', 'a.js')}`, 'rg "two words" src', 'cat a.txt | head -20', '"C:\\W\\pwsh.exe" -Command \'Get-Content a.txt\'']) assert.ok(P.isPlainRead(c, folder), c);
  for (const c of ['cat a && rm b', 'cat a & rm b', 'cat a || rm b', 'cd .. && cat secret.txt', 'cd link ; cat secret.txt', 'ls; node x', 'cat ../secret.txt', 'cat link/secret.txt', 'rg --pre evil x', 'rg --pre=evil x', 'cat $(x)', 'cat a > b', 'cat a; rm b', 'node -v', 'git status', 'cat a\nrm b', 'cat C:\\Windows\\win.ini', 'ls Env:', 'cat a | sh', 'cat ~/x', 'cat \\\\host\\share', 'Get-Content -Path:C:\\x', 'Get-Content a,C:\\x', 'cat "C":/x', 'cat .\\./secret.txt', 'rg -f../secret.txt x', 'cat l*k/secret.txt', 'cat l\\ink/secret.txt']) assert.ok(!P.isPlainRead(c, folder), c);
});

test('default access: edits in the folder pass, commands ask', () => {
  assert.equal(P.decide(run(), { kind: 'edit', paths: ['src/a.js'] }), 'allow');
  assert.equal(P.decide(run(), { kind: 'edit', paths: ['src/a.js', '../x'] }), 'ask');
  assert.equal(P.decide(run(), { kind: 'edit', paths: [] }), 'ask');
  assert.equal(P.decide(run(), { kind: 'edit', paths: ['.git/hooks/pre-commit'] }), 'ask');
  assert.equal(P.decide(run(), { kind: 'edit', paths: ['link/proj/src/a.js'] }), 'allow');
  assert.equal(P.decide(run(), cmd('npm install x')), 'ask');
  assert.equal(P.decide(run(), { kind: 'read', paths: ['../secret.txt'] }), 'ask');
  assert.equal(P.decide(run(), { kind: 'other', tool: 'mystery' }), 'ask');
  assert.equal(P.decide(run(), { kind: 'nexus', tool: 'remember' }), 'allow');
});

test('look only changes nothing', () => {
  const r = run({ access: 'look', rules: ['cmd:npm install'] });
  for (const q of [{ kind: 'edit', paths: ['a'] }, cmd('npm install x'), { kind: 'other', tool: 'x' }, { kind: 'nexus', tool: 'remember' }]) assert.equal(P.decide(r, q), 'deny');
  assert.equal(P.decide(r, { kind: 'read', paths: ['a'] }), 'allow');
  assert.equal(P.decide(r, cmd('cat a')), 'allow');
});

test('ask before everything', () => {
  const r = run({ access: 'all' });
  assert.equal(P.decide(r, { kind: 'edit', paths: ['a'] }), 'ask');
  assert.equal(P.decide(r, { kind: 'nexus', tool: 'create_note' }), 'ask');
  assert.equal(P.decide(r, { kind: 'nexus', tool: 'search_memory' }), 'allow');
});

test('Nexus only: no files, no commands, but attached files can be read', () => {
  const f = path.join(root, 'secret.txt');
  const r = run({ nexusOnly: true, allowPaths: [f] });
  assert.equal(P.decide(r, { kind: 'edit', paths: ['a'] }), 'deny');
  assert.equal(P.decide(r, cmd('cat a')), 'deny');
  assert.equal(P.decide(r, { kind: 'read', paths: [f] }), 'allow');
  assert.equal(P.decide(r, { kind: 'nexus', tool: 'remember' }), 'allow');
});

test('"allow for this task" covers the same simple command only', () => {
  const r = run({ rules: [P.commandRule('npm install a').key] });
  assert.equal(P.decide(r, cmd('npm install b')), 'allow');
  for (const c of ['npm install b && rm -rf .', 'npm publish', 'npm install $(x)', 'npm install b\nrm x']) assert.equal(P.decide(r, cmd(c)), 'ask', c);
  for (const c of ['python -c "x"', 'npm run build', 'npm exec x', 'rm a.txt', 'docker run x', 'node a.js']) assert.equal(P.commandRule(c).label, null, c);
});
