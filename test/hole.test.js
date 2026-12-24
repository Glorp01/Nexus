'use strict';
const test = require('node:test');
const assert = require('node:assert');

test('the black hole grows with every entry, starts small and always fits', async () => {
  const { holeOf, HOLE_STAGES } = await import('../renderer/hole.js');
  let last = holeOf(0);
  assert.strictEqual(last.level, 0);
  assert.strictEqual(last.stage, 1);
  for (let n = 1; n < 2e6; n = Math.ceil(n * 1.3)) {
    const h = holeOf(n);
    assert.ok(h.rs > last.rs && h.out > last.out && h.level > last.level, `${n} entries: bigger than before`);
    assert.ok(h.stage >= last.stage && h.room >= last.room, `${n} entries: never goes back`);
    // topics stand 34 out from the middle and are up to 11 deep; the disk may not grow over them
    assert.ok(h.level < 1 && 34 * h.room - h.rs * h.out > 5, `${n} entries: leaves the topics room`);
    last = h;
  }
  assert.deepStrictEqual([last.stage, last.next], [HOLE_STAGES.length, null]);
  for (const [from, name] of HOLE_STAGES) assert.strictEqual(holeOf(from).name, name);
  for (const odd of [undefined, null, NaN, -5]) assert.strictEqual(holeOf(odd).level, 0);
});
