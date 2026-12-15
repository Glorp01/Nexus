// Which models each AI offers and which effort levels each model takes. On a subscription the
// lists come live from the signed-in tool (cli.js), so a new model shows up by itself; with an
// API key they come from the company's model list, and the effort levels from the rules below.
// The phone app bundles this file too: no Node-only modules here.
'use strict';

const EFFORTS = ['minimal', 'low', 'medium', 'high', 'xhigh', 'max'];
const known = (list) => EFFORTS.filter((e) => (list || []).includes(e));

/**
 * Effort levels a model takes when it is called with an API key; [] when it has no such setting.
 * From the companies' docs, December 2026: platform.claude.com (Effort), developers.openai.com
 * (each model's page), ai.google.dev (Gemini thinking).
 */
function apiEfforts(provider, model) {
  const id = String(model || '');
  if (provider === 'claude') {
    if (/claude-(opus|sonnet)-4-6/.test(id)) return ['low', 'medium', 'high', 'max'];
    if (/claude-opus-4-5/.test(id)) return ['low', 'medium', 'high'];
    if (/claude-opus-4-[78]|claude-[a-z]+-([5-9]|\d\d)(-|$)/.test(id)) return ['low', 'medium', 'high', 'xhigh', 'max'];
    return [];
  }
  if (provider === 'openai') {
    if (/chat|-pro|codex|cyber/.test(id)) return [];
    const v = id.match(/^gpt-(\d+)(?:\.(\d+))?/);
    const n = v ? +v[1] + (+v[2] || 0) / 10 : 0;
    if (n >= 5.6) return ['low', 'medium', 'high', 'xhigh', 'max'];
    if (n >= 5.2) return ['low', 'medium', 'high', 'xhigh'];
    if (n >= 5 || /^o\d/.test(id)) return ['low', 'medium', 'high'];
    return [];
  }
  if (provider === 'gemini') {
    if (/image|banana/.test(id)) return [];
    if (/gemini-4-(neon|hydrogen)/.test(id)) return ['low', 'medium', 'high', 'xhigh'];
    if (/gemini-3-pro/.test(id)) return ['low', 'high'];
    if (/gemini-3\.(1|5)-flash-lite|gemini-3\.6-flash|gemini-3-flash/.test(id)) return ['minimal', 'low', 'medium', 'high'];
    if (/gemini-([3-9]|\d\d)/.test(id)) return ['low', 'medium', 'high'];
    return []; // 2.5 and older take a token budget instead
  }
  return [];
}

// Every list below has the same shape: { models: [{ id, name, hint, efforts, normal, older }], plain }.
// `normal` is the effort a model uses when none is picked (null when the tool doesn't say), `older`
// folds a model away under "Older models", and `plain` is what answers when no model is picked.

/** Claude Code's answer to an `initialize` request. */
function fromClaudeCode(list) {
  const all = (list || []).map((m) => ({
    id: m.value, name: m.displayName || m.value, hint: m.description || '', to: m.resolvedModel,
    efforts: m.supportsEffort ? known(m.supportedEffortLevels) : [], normal: null, older: !!m.overflow,
  }));
  const models = all.filter((m) => m.id !== 'default');
  const def = all.find((m) => m.id === 'default');
  const same = def && models.find((m) => m.to === def.to);
  const strip = ({ to, ...m }) => m;
  return { models: models.map(strip), plain: def ? { name: same?.name || '', efforts: def.efforts, normal: null } : null };
}

/** Codex's answer to `model/list`. */
function fromCodex(list) {
  const shown = (list || []).filter((m) => !m.hidden);
  const models = shown.map((m) => ({
    id: m.model || m.id, name: String(m.displayName || m.id).replace(/-(?=[A-Z][a-z])/g, ' '), hint: m.description || '',
    efforts: known((m.supportedReasoningEfforts || []).map((e) => e.reasoningEffort)), normal: m.defaultReasoningEffort || null, older: false,
  }));
  const def = models[shown.findIndex((m) => m.isDefault)];
  return { models, plain: def ? { name: def.name, efforts: def.efforts, normal: def.normal } : null };
}

/** "gemini-4-hydrogen-high" -> { base: 'gemini-4-hydrogen', effort: 'high' } */
function splitEffort(id) {
  const m = String(id || '').match(/^(.+)-(minimal|low|medium|high|xhigh|max)$/);
  return m ? { base: m[1], effort: m[2] } : { base: String(id || ''), effort: '' };
}

/** Antigravity lists each model once per effort level ([{ id, name }]); this folds them together. */
function fromAntigravity(list, current) {
  const by = new Map();
  for (const m of list || []) {
    const { base, effort } = splitEffort(m.id);
    if (!by.has(base)) by.set(base, { id: base, name: String(m.name || m.id).replace(/\s*\((minimal|low|medium|x?high|extra|max)\)\s*$/i, ''), hint: '', efforts: [], normal: null, older: false });
    if (effort) by.get(base).efforts.push(effort);
  }
  for (const m of by.values()) m.efforts = known(m.efforts);
  const cur = splitEffort(current);
  const def = by.get(cur.base);
  return { models: [...by.values()], plain: def ? { name: def.name, efforts: def.efforts, normal: cur.effort || null } : null };
}

/**
 * The Antigravity id for a model and effort. A model it no longer offers falls back to its current
 * one, and a missing effort to the current effort, then the nearest level the model has.
 */
function antigravityId(ids, current, model, effort) {
  if (!model && !effort) return current || '';
  const has = (id) => ids.includes(id);
  const want = splitEffort(model);
  const cur = splitEffort(current);
  if (!ids.length) return want.base && effort ? `${want.base}-${effort}` : model || '';
  const base = [want.base, model].find((b) => b && ids.some((id) => id === b || splitEffort(id).base === b)) || cur.base;
  const levels = known(ids.filter((id) => splitEffort(id).base === base).map((id) => splitEffort(id).effort));
  if (!levels.length) return has(base) ? base : current || '';
  const aim = effort || want.effort || cur.effort || 'high';
  const near = levels.slice().sort((a, b) => Math.abs(EFFORTS.indexOf(a) - EFFORTS.indexOf(aim)) - Math.abs(EFFORTS.indexOf(b) - EFFORTS.indexOf(aim)))[0];
  return `${base}-${near}`;
}

/** The effort to really use: the picked one if this model has it, otherwise none (the model's own). */
function usableEffort(listing, model, effort) {
  if (!effort) return '';
  const m = model ? listing?.models?.find((x) => x.id === model) : listing?.plain;
  return !m || m.efforts.includes(effort) ? effort : '';
}

module.exports = { EFFORTS, apiEfforts, fromClaudeCode, fromCodex, fromAntigravity, antigravityId, usableEffort, splitEffort };
