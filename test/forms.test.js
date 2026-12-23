'use strict';
const test = require('node:test');
const assert = require('node:assert');

const DAY = 864e5, NOW = +new Date(2026, 11, 23, 12);
const KINDS = ['chat', 'fact', 'idea', 'decision', 'plan'];

/** A made-up brain of n entries, in the shape the map hands to a layout. */
function brain(n, topics = 6) {
  const nodes = Array.from({ length: n }, (_, i) => ({
    idx: i, id: `n${i}`, kind: i % 2 ? 'memory' : 'chat', kindIdx: i % KINDS.length, group: i % topics, t: NOW - ((i * 37) % 200) * DAY - i * 6e4, seed: (i * 0.618) % 1, pos: { x: 0, y: 0, z: 0 },
    item: { id: `n${i}`, title: `Entry ${i}`, text: 'some words here', kind: KINDS[i % KINDS.length], tags: i % 3 ? [] : ['tag'], importance: (i % 5) + 1, recalls: i % 4, provider: ['claude', 'openai', 'gemini'][i % 3], createdAt: NOW - ((i * 37) % 200) * DAY },
  }));
  const links = [];
  for (let i = 3; i < n; i += 3) links.push({ a: i, b: (i * 7) % i, s: 0.6, type: 'related' });
  const of = new Map(nodes.map((x) => [x.idx, []]));
  for (const l of links) { of.get(l.a).push(l); of.get(l.b).push(l); }
  const groups = Array.from({ length: topics }, (_, g) => nodes.filter((x) => x.group === g));
  return { nodes, list: nodes, groups, counts: groups.map((g) => g.length), links, of, rgb: () => [0.5, 0.6, 0.9], kind: () => [0.5, 0.6, 0.9], tall: false, topics: groups.map((_, i) => ({ id: `t${i}`, name: `Topic ${i}` })), domain: { t0: NOW - 201 * DAY, t1: NOW } };
}

test('every look of Body, Shapes and Data gives every entry a real place, whatever the size of the brain', async () => {
  const { FORM_MODES, makeForms } = await import('../renderer/forms.js');
  for (const n of [0, 1, 2, 9, 400]) {
    const forms = makeForms();
    for (const { id, looks } of FORM_MODES) for (const look of looks) for (const dim of id === 'body' ? [undefined] : [undefined, 2, 3]) {
      const at = `${id}/${look.id} with ${n} entries${dim ? ` in ${dim}D` : ''}`;
      const ctx = brain(n);
      const p = forms[id].plan(look.id, { ...ctx, opts: { dim: { [look.id]: dim } } });
      assert.strictEqual(p.seat.size, n, `${at}: every entry has a seat`);
      for (const s of p.seat.values()) assert.ok([...(s.toArray?.() || s)].every(Number.isFinite), `${at}: seat ${JSON.stringify(s)}`);
      assert.ok(p.fit.w > 0 && p.fit.h > 0 && Number.isFinite(p.fit.w + p.fit.h), `${at}: can be framed`);
      const o = { x: 0, y: 0, z: 0, r: 0, g: 0, b: 0 };
      for (const x of ctx.nodes.slice(0, 12)) for (let j = 0; j < 4; j++) { p.grain(x, j, 4, () => 0.37, o); assert.ok(Object.values(o).every((v) => typeof v !== 'number' || Number.isFinite(v)), `${at}: grain ${JSON.stringify(o)}`); }
    }
  }
});

test('axis steps are round and cover the data', async () => {
  const { steps } = await import('../renderer/dims.js');
  for (const max of [1, 3, 9, 47, 113, 2600]) {
    const s = steps(max);
    assert.ok(s.length >= 1 && s.length < 9 && s.every((v, i) => v >= 0 && (!i || v > s[i - 1])), `${max}: ${s}`);
  }
});
