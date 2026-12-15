// A small line diff for showing what an agent changed in a file.
'use strict';

const split = (s) => { const l = String(s ?? '').replace(/\r\n/g, '\n').split('\n'); if (l[l.length - 1] === '') l.pop(); return l; };

/** { add, del, lines: [{ s: '+' | '-' | ' ', t }] }; lines holds only the changed parts with a little around them. */
function lineDiff(before, after, { max = 60, around = 1 } = {}) {
  const a = split(before);
  const b = split(after);
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  let j = 0;
  while (j < a.length - i && j < b.length - i && a[a.length - 1 - j] === b[b.length - 1 - j]) j++;
  const A = a.slice(i, a.length - j);
  const B = b.slice(i, b.length - j);
  let ops = [];
  if (A.length * B.length <= 400000) {
    const w = B.length + 1;
    const t = new Uint32Array((A.length + 1) * w);
    for (let x = A.length - 1; x >= 0; x--) for (let y = B.length - 1; y >= 0; y--) t[x * w + y] = A[x] === B[y] ? t[(x + 1) * w + y + 1] + 1 : Math.max(t[(x + 1) * w + y], t[x * w + y + 1]);
    let x = 0;
    let y = 0;
    while (x < A.length || y < B.length) {
      if (x < A.length && y < B.length && A[x] === B[y]) { ops.push({ s: ' ', t: A[x] }); x++; y++; }
      else if (x < A.length && (y >= B.length || t[(x + 1) * w + y] >= t[x * w + y + 1])) ops.push({ s: '-', t: A[x++] });
      else ops.push({ s: '+', t: B[y++] });
    }
  } else ops = [...A.map((t) => ({ s: '-', t })), ...B.map((t) => ({ s: '+', t }))];
  const add = ops.filter((o) => o.s === '+').length;
  const del = ops.filter((o) => o.s === '-').length;
  const near = new Uint8Array(ops.length);
  ops.forEach((o, k) => { if (o.s !== ' ') for (let n = Math.max(0, k - around); n <= Math.min(ops.length - 1, k + around); n++) near[n] = 1; });
  const lines = ops.filter((_, k) => near[k]).map((o) => ({ s: o.s, t: o.t.slice(0, 300) }));
  return { add, del, lines: lines.slice(0, max), more: Math.max(0, lines.length - max) };
}

module.exports = { lineDiff };
