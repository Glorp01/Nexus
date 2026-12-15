'use strict';
const test = require('node:test');
const assert = require('node:assert');
const M = require('../src/models');

test('effort levels with an API key follow each model', () => {
  const five = ['low', 'medium', 'high', 'xhigh', 'max'];
  assert.deepEqual(M.apiEfforts('claude', 'claude-opus-5-5'), five);
  assert.deepEqual(M.apiEfforts('claude', 'claude-fable-5-2'), five);
  assert.deepEqual(M.apiEfforts('claude', 'claude-opus-4-8'), five);
  assert.deepEqual(M.apiEfforts('claude', 'claude-sonnet-4-6'), ['low', 'medium', 'high', 'max']);
  assert.deepEqual(M.apiEfforts('claude', 'claude-opus-4-5-20251101'), ['low', 'medium', 'high']);
  assert.deepEqual(M.apiEfforts('claude', 'claude-haiku-4-5-20251001'), []);
  assert.deepEqual(M.apiEfforts('claude', 'claude-opus-4-20250514'), []);
  assert.deepEqual(M.apiEfforts('openai', 'gpt-6.3-astra'), five);
  assert.deepEqual(M.apiEfforts('openai', 'gpt-5.5'), ['low', 'medium', 'high', 'xhigh']);
  assert.deepEqual(M.apiEfforts('openai', 'gpt-4o'), []);
  assert.deepEqual(M.apiEfforts('openai', 'chat-latest'), []);
  assert.deepEqual(M.apiEfforts('gemini', 'gemini-4-hydrogen'), ['low', 'medium', 'high', 'xhigh']);
  assert.deepEqual(M.apiEfforts('gemini', 'gemini-3.8-flash'), ['low', 'medium', 'high']);
  assert.deepEqual(M.apiEfforts('gemini', 'gemini-3.6-flash'), ['minimal', 'low', 'medium', 'high']);
  assert.deepEqual(M.apiEfforts('gemini', 'gemini-2.5-pro'), []);
});

test('Claude Code list: default kept apart, no effort where there is none, older ones folded', () => {
  const r = M.fromClaudeCode([
    { value: 'default', resolvedModel: 'claude-opus-5-5', displayName: 'Default (recommended)', supportsEffort: true, supportedEffortLevels: ['low', 'high'] },
    { value: 'opus', resolvedModel: 'claude-opus-5-5', displayName: 'Opus 5.5', supportsEffort: true, supportedEffortLevels: ['low', 'high'] },
    { value: 'claude-haiku-4-5-20251001', resolvedModel: 'claude-haiku-4-5-20251001', displayName: 'Haiku 4.5', overflow: true },
  ]);
  assert.deepEqual(r.models.map((m) => [m.id, m.efforts, m.older]), [['opus', ['low', 'high'], false], ['claude-haiku-4-5-20251001', [], true]]);
  assert.equal(r.plain.name, 'Opus 5.5');
  assert.equal(M.usableEffort(r, 'claude-haiku-4-5-20251001', 'high'), '');
  assert.equal(M.usableEffort(r, 'opus', 'high'), 'high');
  assert.equal(M.usableEffort(r, '', 'max'), '');
  assert.equal(M.usableEffort(null, 'opus', 'max'), 'max');
});

test('Codex list', () => {
  const r = M.fromCodex([
    { id: 'gpt-6-luna', model: 'gpt-6-luna', displayName: 'GPT-6-Luna', isDefault: true, defaultReasoningEffort: 'medium', supportedReasoningEfforts: [{ reasoningEffort: 'low' }, { reasoningEffort: 'medium' }] },
    { id: 'x', model: 'x', displayName: 'X', hidden: true },
  ]);
  assert.deepEqual(r.models.map((m) => m.id), ['gpt-6-luna']);
  assert.deepEqual(r.plain, { name: 'GPT-6 Luna', efforts: ['low', 'medium'], normal: 'medium' });
});

test('Antigravity lists a model once per effort; they fold together and resolve back', () => {
  const ids = ['high', 'xhigh', 'medium', 'low'].map((e) => `gemini-4-hydrogen-${e}`);
  const cur = 'gemini-4-hydrogen-high';
  const r = M.fromAntigravity(ids.map((id) => ({ id, name: `Gemini 4 Hydrogen (${id.split('-').pop() === 'xhigh' ? 'XHigh' : 'High'})` })), cur);
  assert.deepEqual(r.models.map((m) => [m.id, m.name, m.efforts]), [['gemini-4-hydrogen', 'Gemini 4 Hydrogen', ['low', 'medium', 'high', 'xhigh']]]);
  assert.equal(r.plain.normal, 'high');
  assert.equal(M.antigravityId(ids, cur, '', ''), cur);
  assert.equal(M.antigravityId(ids, cur, '', 'low'), 'gemini-4-hydrogen-low');
  assert.equal(M.antigravityId(ids, cur, 'gemini-4-hydrogen', 'xhigh'), 'gemini-4-hydrogen-xhigh');
  assert.equal(M.antigravityId(ids, cur, 'gemini-4-hydrogen', 'max'), 'gemini-4-hydrogen-xhigh');
  assert.equal(M.antigravityId(ids, cur, 'gemini-3.8-flash-low', ''), 'gemini-4-hydrogen-low', 'a retired model falls back');
  assert.equal(M.antigravityId(['plain-model'], 'plain-model', 'plain-model', 'high'), 'plain-model');
});
