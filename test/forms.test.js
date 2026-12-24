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

test('every look of Brain, Shapes and Data gives every entry a real place, whatever the size of the brain', async () => {
  const { FORM_MODES, makeForms } = await import('../renderer/forms.js');
  for (const n of [0, 1, 2, 9, 400]) {
    const forms = makeForms();
    for (const { id, looks } of FORM_MODES) for (const look of looks) for (const dim of id === 'brain' ? [undefined] : [undefined, 2, 3]) {
      const at = `${id}/${look.id} with ${n} entries${dim ? ` in ${dim}D` : ''}`;
      const ctx = brain(n);
      const p = forms[id].plan(look.id, { ...ctx, opts: { dim: { [look.id]: dim } } });
      assert.strictEqual(p.seat.size, n, `${at}: every entry has a seat`);
      for (const s of p.seat.values()) assert.ok([...(s.toArray?.() || s)].every(Number.isFinite), `${at}: seat ${JSON.stringify(s)}`);
      assert.ok(p.fit.w > 0 && p.fit.h > 0 && Number.isFinite(p.fit.w + p.fit.h), `${at}: can be framed`);
      if (!p.grain) {
        assert.ok(p.dots && p.body, at);
        p.body.free();
        continue;
      }
      const o = { x: 0, y: 0, z: 0, r: 0, g: 0, b: 0 };
      for (const x of ctx.nodes.slice(0, 12)) for (let j = 0; j < 4; j++) { p.grain(x, j, 4, () => 0.37, o); assert.ok(Object.values(o).every((v) => typeof v !== 'number' || Number.isFinite(v)), `${at}: grain ${JSON.stringify(o)}`); }
    }
  }
});

test('on a phone the charts grow upwards: names, lines, entries and particles together, and only up and down', async () => {
  const { FORM_MODES, makeForms } = await import('../renderer/forms.js');
  let grown = 0;
  for (const { id, looks } of FORM_MODES.filter((f) => f.id !== 'brain')) for (const { id: look } of looks) {
    const draw = (tall) => makeForms()[id].plan(look, { ...brain(200), tall, opts: {} });
    const wide = draw(false), tall = draw(true), k = tall.fit.h / wide.fit.h;
    if (k > 1) grown++;
    assert.ok(k >= 1 && tall.fit.w === wide.fit.w && tall.fit.h <= Math.max(wide.fit.h, wide.fit.w * 1.36), look);
    const near = (a, b, what) => assert.ok(Math.abs(a - b) < 1e-6, `${look}: ${what} ${a} ${b}`);
    const a = [...wide.seat], b = [...tall.seat];
    a.forEach(([n, at], i) => {
      near(at.x, b[i][1].x, 'across'); near(at.y * k, b[i][1].y, 'up');
      const o = {}, q = {}; wide.grain(n, 1, 4, () => 0.37, o); tall.grain(b[i][0], 1, 4, () => 0.37, q);
      near(o.y * k, q.y, 'particle'); near(o.x, q.x, 'particle across');
    });
    wide.ticks.forEach((t, i) => near(t.at[1] * k, tall.ticks[i].at[1], 'name'));
    wide.guides.forEach((g, i) => { near(g.a[1] * k, tall.guides[i].a[1], 'line'); near(g.b[1] * k, tall.guides[i].b[1], 'line'); });
  }
  assert.ok(grown >= 15, `${grown} charts grew`);
});

test('axis steps are round and cover the data', async () => {
  const { steps } = await import('../renderer/dims.js');
  for (const max of [1, 3, 9, 47, 113, 2600]) {
    const s = steps(max);
    assert.ok(s.length >= 1 && s.length < 9 && s.every((v, i) => v >= 0 && (!i || v > s[i - 1])), `${max}: ${s}`);
  }
});

test('turning off fibres preserves each filtered Neural layout and its particle positions', async () => {
  const { FORM_MODES, makeForms } = await import('../renderer/forms.js');
  const forms = makeForms(), ctx = brain(201);
  ctx.list = ctx.nodes.filter(n => n.group === 1 || n.group === 4);
  ctx.groups = ctx.groups.map(g => g.filter(n => ctx.list.includes(n)));
  ctx.counts = ctx.groups.map(g => g.length);
  const looks = FORM_MODES.find(f => f.id === 'brain').looks;
  for (const { id } of looks.filter(l => l.paths)) {
    const plan = fibres => forms.brain.plan(id, { ...ctx, opts: { fibres, palette: 'ocean' } });
    const a = plan(true), b = plan(false);
    assert.strictEqual(b.lines.length, 0);
    assert.ok(a.lines.length > 0);
    assert.strictEqual(a.seat.size, ctx.list.length);
    for (const n of ctx.list) {
      assert.deepStrictEqual(a.seat.get(n), b.seat.get(n));
      const point = p => {
        const o = {};
        p.grain(n, 1, 9, () => 0.43, o);
        assert.ok([o.x, o.y, o.z, o.r, o.g, o.b].every(Number.isFinite));
        return o;
      };
      assert.deepStrictEqual(point(a), point(b));
    }
  }
});

test('the activity strip retains its full date range while topics and totals follow the filters', async () => {
  const { overview } = await import('../renderer/workspace.js');
  const { nodes, domain } = brain(20);
  nodes[0].off = true;
  nodes[1].t = domain.t1;
  nodes[2].t = domain.t0;
  const { rows, total, bins, active } = overview(nodes, 3, domain);
  const sum = values => values.reduce((a, b) => a + b, 0);
  assert.strictEqual(total, 7);
  assert.strictEqual(sum(bins), nodes.length);
  assert.strictEqual(sum(active), total);
  assert.ok(active.at(-1) > 0 && bins[0] > 0);
  assert.deepStrictEqual(rows.flatMap(r => r.ids).sort(), nodes.filter(n => !n.off && n.kindIdx < 2).map(n => n.id).sort());
  assert.strictEqual(overview(nodes, 0, domain).total, 0);
});

test('folder and calendar dimensions use the local date and support both path separators', async () => {
  const { DIMS } = await import('../renderer/dims.js');
  const ctx = brain(1), n = ctx.nodes[0];
  ctx.topics[0].folder = 'Projects/Ideas';
  assert.strictEqual(DIMS.folder.label(DIMS.folder.key(n, ctx)), 'Ideas');
  n.item.cwd = 'C:\\Users\\Alex\\Nexus\\';
  assert.strictEqual(DIMS.folder.label(DIMS.folder.key(n, ctx)), 'Nexus');
  assert.strictEqual(DIMS.year.key(n), 2026);
  assert.strictEqual(DIMS.day.key(n), +new Date(2026, 11, 23));
});

test('each earlier view reopens inside a single desktop menu', async () => {
  const { FORM_MODES, savedView, activeItem } = await import('../renderer/forms.js');
  const [brain, shapes, data] = FORM_MODES;
  assert.deepStrictEqual(FORM_MODES.map(f => f.id), ['brain', 'shapes', 'data']);
  assert.strictEqual(brain.menu[0].name, 'Neural');
  assert.ok(!brain.menu.some(m => ['Nerves', 'Strands', 'Clusters'].includes(m.name)));
  for (const f of FORM_MODES) {
    const entries = f.menu.flatMap(m => m.options ? m.options.map(([id]) => id) : [m.id]);
    assert.deepStrictEqual(entries.sort(), f.looks.map(l => l.id).sort());
  }
  for (const [mode, id, family, look] of [
    ['body', 'whole', 'brain', 'neural'], ['body', 'nerves', 'brain', 'cascade'],
    ['body', 'skeleton', 'brain', 'bloom'], ['body', 'brain', 'brain', 'cortex'],
    ['brain', 'nerves', 'brain', 'neural'], ['brain', 'strands', 'brain', 'cascade'],
    ['brain', 'clusters', 'shapes', 'clusters'], ['threads', null, 'shapes', 'timeline'],
  ]) assert.deepStrictEqual(savedView(mode, id), { mode: family, look });
  for (const [f, id, name] of [[shapes, 'chord', 'Wheel'], [shapes, 'sphere', 'Spheres'],
    [data, 'matrix', 'Heatmap'], [data, 'rhythm', 'Heatmap'], [data, 'ranking', 'Bars']]) {
    assert.strictEqual(activeItem(f, id).name, name);
  }
});

test('Neural keeps a continuous cord and paired branches from one entry to a large library', async () => {
  const { makeForms } = await import('../renderer/forms.js');
  const { random } = await import('../renderer/brainlooks.js');
  const layout = makeForms().brain;
  for (const [n, groups] of [[1, 1], [20, 15], [3400, 36]]) {
    const ctx = brain(n, groups);
    const a = layout.plan('neural', { ...ctx, opts: { glass: true } });
    const b = layout.plan('neural', { ...ctx, opts: { glass: false, palette: 'ocean' } });
    assert.ok(a.body?.skin && !b.body);
    assert.strictEqual(a.seat.size, n);
    assert.strictEqual(a.label.filter(Boolean).length, groups);
    const cord = new Set(), out = {}, per = Math.min(980, Math.floor(52000 / n));
    let left = 0, right = 0, brainLeft = 0, brainRight = 0;
    for (const node of ctx.nodes) {
      const randA = random(17 + node.idx), randB = random(17 + node.idx);
      for (let j = 0; j < per; j++) {
        a.grain(node, j, per, randA, out);
        const { x, y, z } = out;
        b.grain(node, j, per, randB, out);
        assert.ok(x === out.x && y === out.y && z === out.z, 'appearance changes must not move particles');
        assert.ok(Number.isFinite(x + y + z) && y >= -43 && y < 40);
        if (Math.abs(x) < 1.6 && y < 12 && y >= -36) cord.add(Math.floor((y + 36) / 4));
        if (y < 0 && x < -8) left++;
        if (y < 0 && x > 8) right++;
        if (y > 19 && x < 0) brainLeft++;
        if (y > 19 && x > 0) brainRight++;
      }
    }
    assert.strictEqual(cord.size, 12);
    assert.ok(Math.min(left, right, brainLeft, brainRight) > 15);
  }
});

test('Neural faces forward and every spinal level has connected left and right roots', async () => {
  const { makeForms } = await import('../renderer/forms.js');
  const ctx = { ...brain(401, 9), opts: {} };
  const p = makeForms().brain.plan('neural', ctx);
  assert.deepStrictEqual(p.cam, { theta: Math.PI / 2, phi: Math.PI / 2, target: [0, 0, 0] });
  assert.strictEqual(p.turn, 0);
  assert.strictEqual(p.body, null);
  const roots = new Map();
  for (const { a, b, group } of p.lines) {
    if (group < 0 || a[0] !== 0 || a[1] > 15 || !b[0]) continue;
    const sides = roots.get(a[1]) || new Set();
    sides.add(Math.sign(b[0]));
    roots.set(a[1], sides);
  }
  assert.strictEqual(roots.size, 24);
  for (const sides of roots.values()) assert.deepStrictEqual(sides, new Set([-1, 1]));
  const cord = p.lines.filter(({ group, a, b }) => group < 0 && a[0] === 0 && b[0] === 0);
  assert.ok(cord.some(({ a }) => a[1] >= 27) && cord.some(({ b }) => b[1] <= -38));
  assert.ok(Math.max(...cord.map(l => l.a[2])) - Math.min(...cord.map(l => l.a[2])) > 5, 'the spine bends in profile');
  const pts = p.lines.map(l => l.b);
  const crown = pts.filter(v => v[1] > 27);
  const width = Math.max(...crown.map(v => v[0])) - Math.min(...crown.map(v => v[0]));
  const ratio = width / (Math.max(...pts.map(v => v[1])) - Math.min(...pts.map(v => v[1])));
  assert.ok(ratio > 0.17 && ratio < 0.215, 'compact head');
  for (const side of [-1, 1]) {
    assert.ok(pts.some(([x, y]) => side * x > 20 && y < -15), 'outer arm');
    assert.ok(pts.some(([x, y, z]) => side * x > 6 && y < 0 && z > 8), 'ribs wrap forwards');
  }
});

test('Lights stay on their fibres in Neural and Drift, and the Fibres switch turns them off', async () => {
  const { makeForms } = await import('../renderer/forms.js');
  const layout = makeForms().brain, ctx = { ...brain(43), opts: {} };
  for (const look of ['neural', 'drift']) {
  const p = layout.plan(look, ctx);
  assert.ok(p.decor.length > 0);
  assert.strictEqual(layout.plan(look, { ...ctx, opts: { fibres: false } }).decor.length, 0);
  for (const spark of p.decor) {
    const start = spark.pos.clone(), v = start.clone();
    const glow = spark.move(2.375, v);
    assert.ok(glow >= 0 && glow <= 1 && (glow === 0 || start.distanceTo(v) > 0));
    assert.deepStrictEqual(spark.pos, start, 'sampling does not move the origin');
    assert.ok(p.lines.some(l => l.group === spark.group &&
      Math.abs(v.distanceTo(start.clone().fromArray(l.a)) + v.distanceTo(start.clone().fromArray(l.b))
        - start.clone().fromArray(l.a).distanceTo(start.clone().fromArray(l.b))) < 1e-7), 'each light stays on its fibre');
  }
  }
});

test('Drift runs from the oldest entry to the newest, on a wave the mouse can follow', async () => {
  const { makeForms } = await import('../renderer/forms.js');
  const layout = makeForms().brain;
  for (const tall of [false, true]) {
    const p = layout.plan('drift', { ...brain(60), tall, opts: {} });
    const byDate = [...p.seat].sort((a, b) => a[0].t - b[0].t).map(([, at]) => at);
    assert.ok(byDate.at(-1).x - byDate[0].x > p.fit.w * 0.9);
    byDate.slice(1).forEach((at, i) => assert.ok(at.x > byDate[i].x - 1));
    const at = byDate[30], [far, from, grow] = p.sway;
    const a = layout.swayed(at, { x: far, y: from, z: grow, w: 1 }), b = layout.swayed(at, { x: far, y: from, z: grow, w: 1.7 });
    assert.ok(a.distanceTo(b) > 0.1 && a.distanceTo(at) < far * 2);
  }
});
