// Small local BM25 index — no embeddings API needed, works offline.
'use strict';

const STOP = new Set(('a an and are as at be but by for from has have he her his i if in into is it its me my of on or our she so than that the their them then there these they this to was we were what when where which who why will with you your yours im ive id dont can could would should just also about over under more most very really like get got do does did done not no yes ok okay hey hi hello please thanks thank want need make made use using used know think one two').split(' '));

function stem(w) {
  if (w.length > 5 && w.endsWith('ing')) return w.slice(0, -3);
  if (w.length > 4 && w.endsWith('ies')) return w.slice(0, -3) + 'y';
  if (w.length > 4 && w.endsWith('ed')) return w.slice(0, -2);
  if (w.length > 3 && w.endsWith('s') && !w.endsWith('ss')) return w.slice(0, -1);
  return w;
}

function tokenize(text) {
  return String(text || '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^\p{L}\p{N}\s+#.-]/gu, ' ')
    .split(/[\s.-]+/)
    .filter((w) => w.length > 1 && !STOP.has(w))
    .map(stem);
}

class BM25 {
  constructor(docs = [], { k1 = 1.4, b = 0.75 } = {}) {
    this.k1 = k1; this.b = b;
    this.docs = [];
    this.df = new Map();
    this.totalLen = 0;
    for (const d of docs) this.add(d.id, d.text, d.boost);
  }

  add(id, text, boost = 1) {
    const toks = tokenize(text);
    const tf = new Map();
    for (const t of toks) tf.set(t, (tf.get(t) || 0) + 1);
    for (const t of tf.keys()) this.df.set(t, (this.df.get(t) || 0) + 1);
    this.docs.push({ id, tf, len: toks.length, boost });
    this.totalLen += toks.length;
  }

  search(query, limit = 10) {
    const q = [...new Set(tokenize(query))];
    if (!q.length || !this.docs.length) return [];
    const N = this.docs.length;
    const avg = this.totalLen / N || 1;
    const scored = [];
    for (const d of this.docs) {
      let s = 0;
      for (const t of q) {
        const f = d.tf.get(t);
        if (!f) continue;
        const df = this.df.get(t) || 0;
        const idf = Math.log(1 + (N - df + 0.5) / (df + 0.5));
        s += idf * (f * (this.k1 + 1)) / (f + this.k1 * (1 - this.b + this.b * d.len / avg));
      }
      if (s > 0) scored.push({ id: d.id, score: s * d.boost });
    }
    scored.sort((a, b) => b.score - a.score);
    return scored.slice(0, limit);
  }
}

function jaccard(a, b) {
  const A = new Set(tokenize(a));
  const B = new Set(tokenize(b));
  if (!A.size || !B.size) return 0;
  let inter = 0;
  for (const t of A) if (B.has(t)) inter++;
  return inter / (A.size + B.size - inter);
}

module.exports = { BM25, tokenize, jaccard };
