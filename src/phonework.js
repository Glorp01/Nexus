// What the phone app gets to see and change of the things that run on this PC: the Agents screen's
// tasks, and the model and effort of each AI. Plain functions, so they can be tested on their own.
'use strict';

const { EFFORTS } = require('./models');

const EFFORT_NAMES = { minimal: 'Minimal', low: 'Low', medium: 'Medium', high: 'High', xhigh: 'Extra', max: 'Max' };
const MAX_RUNS = 40;
const MAX_STEPS = 160;
const cut = (s, n) => (s && s.length > n ? `${s.slice(0, n)}…` : s);

/** A task as the phone's list shows it. Its instructions and rules stay here. */
const runRow = ({ system, rules, allowPaths, session, task, ...r }) => ({ ...r, task: cut(task, 400), asks: (r.asks || []).map(askForPhone) });
const runList = (runs) => (runs || []).slice(0, MAX_RUNS).map(runRow);

function askForPhone(a) {
  return { ...a, command: cut(a.command, 4000), input: cut(a.input, 1500), ...(a.preview?.lines ? { preview: shortDiff(a.preview, 30) } : {}) };
}
function shortDiff(c, max) {
  if (!c?.lines) return c;
  const lines = c.lines.slice(0, max).map((l) => ({ ...l, t: cut(l.t, 240) }));
  return { ...c, lines, more: (c.more || 0) + Math.max(0, c.lines.length - max) };
}

const hash = (s) => { let h = 2166136261; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619); return (h >>> 0).toString(36); };

/**
 * The newest steps, with long outputs and diffs shortened; `earlier` says how many were left out.
 * `have` is what the phone already holds ({ key: hash }): only steps that differ are sent, and
 * `order` puts them in place, so following a long task stays light on the phone's connection.
 */
function trimSteps(all, have) {
  const first = Math.max(0, all.length - MAX_STEPS);
  const order = [];
  const steps = [];
  all.slice(first).forEach((s, i) => {
    const key = String(s.id || `n${first + i}`);
    const small = { ...s, output: cut(s.output, 1600), command: cut(s.command, 2000), ...(s.changes ? { changes: s.changes.slice(0, 8).map((c) => shortDiff(c, 24)) } : {}) };
    const h = hash(JSON.stringify(small));
    order.push(key);
    if (have?.[key] !== h) steps.push({ ...small, key, h });
  });
  return { earlier: first, order, steps };
}

/** One whole task, small enough to send again each time it moves. */
function runWhole(run, have) {
  if (!run) return null;
  const { system, rules, allowPaths, session, ...r } = run;
  return {
    ...r, ...trimSteps(r.steps, have),
    asks: (r.asks || []).map(askForPhone),
    files: Object.fromEntries(Object.entries(r.files || {}).sort((a, b) => b[1].at - a[1].at).slice(0, 120)),
    used: (r.used || []).slice(0, 60),
  };
}

/** The folders a phone may start a task in: ones the agents on this PC already work in. */
function foldersFor(used, outside, exists) {
  const seen = new Map();
  for (const f of [...used, ...outside.map((o) => o.folder)]) if (f && !seen.has(f.toLowerCase()) && exists(f)) seen.set(f.toLowerCase(), f);
  return [...seen.values()].slice(0, 12);
}

/** What one AI can use now and what is picked. `P` is its entry in publicSettings(), `got` its API model list. */
function offer(P, got, error) {
  const sub = P.mode === 'subscription';
  const st = P.cli?.status;
  const listed = (sub ? st?.models : got) || [];
  const models = listed.map((m) => ({ id: m.id, name: m.name || m.id, hint: m.hint || '', efforts: m.efforts || [], normal: m.normal || null, older: !!m.older }));
  const model = (sub ? P.subModel : P.model) || '';
  const plain = sub ? st?.plain || null : null;
  const on = model ? models.find((m) => m.id === model) || { id: model, name: model, efforts: sub ? [] : P.efforts || [], normal: null } : null;
  const of = on || plain;
  const effort = (sub ? P.subEffort : P.effort) || '';
  const efforts = of?.efforts || [];
  return {
    ready: !!P.ready, sub, plan: sub ? st?.plan || P.cli?.tool || '' : 'API key',
    models: on && !models.some((m) => m.id === on.id) ? [on, ...models] : models,
    plain: plain?.name || '', model, name: on ? on.name : plain?.name || 'Default model',
    efforts, normal: of?.normal || null, effort: efforts.includes(effort) ? effort : '', error: error || null,
  };
}

/** The change to settings for a pick made on the phone; throws when it isn't on offer. */
function pick(provider, o, { model, effort }) {
  const out = {};
  if (model !== undefined) {
    if (model ? !o.models.some((m) => m.id === model) : !o.sub) throw new Error('That model isn’t on offer any more.');
    out[o.sub ? 'subModels' : 'models'] = { [provider]: model };
  }
  if (effort !== undefined) {
    if (effort && !EFFORTS.includes(effort)) throw new Error('That effort isn’t on offer.');
    out[o.sub ? 'subEfforts' : 'efforts'] = { [provider]: effort };
  }
  return out;
}

module.exports = { runList, runWhole, trimSteps, foldersFor, offer, pick, EFFORT_NAMES };
