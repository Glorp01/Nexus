// The arithmetic behind Explore's Connections, Calculate and Landscape pages. No drawing here, so it
// can be tested on its own. Everything runs on this computer.
import { relate, wordsOf } from './links.js';

const DAY = 864e5;
const timeOf = (e) => e.createdAt || e.updatedAt || 0;
export const textOf = (e) => (e.type === 'memory' ? e.text : e.title || (e.type === 'note' ? 'Untitled' : 'Untitled chat')) || '';

// ------------------------------------------------------------ the graph
/** Every entry as a node, with what it connects to: { nodes, links, near, at }. */
export function graphOf(brain) {
  const nodes = [], at = new Map();
  for (const [kind, list] of [['memory', brain.memories], ['note', brain.notes], ['chat', brain.chats]]) {
    for (const item of list) { const n = { idx: nodes.length, id: item.id, kind, item, group: item.clusterId || null }; nodes.push(n); at.set(item.id, n); }
  }
  const { links } = relate(nodes, at);
  const near = nodes.map(() => []);
  for (const l of links) { near[l.a].push({ to: l.b, l }); near[l.b].push({ to: l.a, l }); }
  return { nodes, links, near, at };
}

/** How central each node is: a walker that follows links, stronger ones more often, ends up here this much. */
export function rank({ nodes, near }, rounds = 40) {
  const N = nodes.length;
  const out = near.map((l) => l.reduce((s, x) => s + x.l.s, 0));
  let r = new Float64Array(N).fill(1 / (N || 1));
  for (let k = 0; k < rounds; k++) {
    const next = new Float64Array(N);
    let lost = 0;
    for (let i = 0; i < N; i++) { if (!out[i]) { lost += r[i]; continue; } for (const { to, l } of near[i]) next[to] += (r[i] * l.s) / out[i]; }
    for (let i = 0; i < N; i++) next[i] = 0.15 / N + 0.85 * (next[i] + lost / N);
    r = next;
  }
  return r;
}

/** How often each node lies on the shortest way between two others (Brandes). */
export function between({ nodes, near }, limit = 400) {
  const N = nodes.length, score = new Float64Array(N);
  // shortcut: past 400 entries it starts from an even sample of them, exact counts need every start
  const step = Math.max(1, N / limit);
  for (let s = 0; s < N; s += step) {
    const src = Math.floor(s), order = [], from = Array.from({ length: N }, () => null);
    const ways = new Float64Array(N), dist = new Int32Array(N).fill(-1), dep = new Float64Array(N);
    ways[src] = 1; dist[src] = 0;
    const queue = [src];
    for (let q = 0; q < queue.length; q++) {
      const v = queue[q];
      order.push(v);
      for (const { to } of near[v]) {
        if (dist[to] < 0) { dist[to] = dist[v] + 1; queue.push(to); }
        if (dist[to] === dist[v] + 1) { ways[to] += ways[v]; (from[to] ||= []).push(v); }
      }
    }
    for (let i = order.length - 1; i > 0; i--) { const w = order[i]; for (const v of from[w]) dep[v] += (ways[v] / ways[w]) * (1 + dep[w]); score[w] += dep[w]; }
  }
  return score;
}

/** The strongest chain of links between two entries: [{ node, link }], or null when nothing joins them. */
export function pathBetween({ nodes, near, at }, idA, idB) {
  const a = at.get(idA)?.idx, b = at.get(idB)?.idx;
  if (a == null || b == null) return null;
  const cost = new Float64Array(nodes.length).fill(Infinity), via = new Array(nodes.length), done = new Uint8Array(nodes.length);
  cost[a] = 0;
  const open = new Set([a]);
  while (open.size) {
    let v = -1;
    for (const i of open) if (v < 0 || cost[i] < cost[v]) v = i;
    if (v === b) break;
    open.delete(v); done[v] = 1;
    for (const { to, l } of near[v]) {
      const c = cost[v] + 1 + (1 - l.s); // few steps first, then strong ones
      if (!done[to] && c < cost[to]) { cost[to] = c; via[to] = { from: v, l }; open.add(to); }
    }
  }
  if (cost[b] === Infinity) return null;
  const steps = [];
  for (let i = b; ; i = via[i].from) { steps.unshift({ node: nodes[i], link: via[i]?.l || null }); if (i === a) return steps; }
}

/** What stands out: key entries, bridges between topics, loose ends, and how the topics connect. */
export function analyse(g, clusters) {
  const pr = rank(g), bt = between(g);
  const mem = g.nodes.filter((n) => n.kind !== 'chat');
  const reach = (n) => new Set(g.near[n.idx].map((x) => g.nodes[x.to].group).filter((c) => c && c !== n.group));
  const key = mem.filter((n) => g.near[n.idx].length > 1).sort((x, y) => pr[y.idx] - pr[x.idx]).slice(0, 8);
  const bridges = mem.filter((n) => bt[n.idx] > 0 && reach(n).size).sort((x, y) => bt[y.idx] - bt[x.idx]).slice(0, 8).map((n) => ({ n, topics: [n.group, ...reach(n)].filter(Boolean) }));
  const loose = mem.filter((n) => !g.near[n.idx].some((x) => x.l.type === 'related')).sort((x, y) => timeOf(y.item) - timeOf(x.item));
  const size = new Map();
  for (const n of g.nodes) size.set(n.group, (size.get(n.group) || 0) + 1);
  const topics = clusters.map((c, i) => ({ id: c.id, name: c.name, i, n: size.get(c.id) || 0 })).filter((t) => t.n).sort((x, y) => y.n - x.n);
  const cross = new Map();
  const pair = (a, b) => (a < b ? `${a}|${b}` : `${b}|${a}`);
  for (const l of g.links) { const a = g.nodes[l.a].group, b = g.nodes[l.b].group; if (a && b && a !== b) cross.set(pair(a, b), (cross.get(pair(a, b)) || 0) + 1); }
  // a gap is two big topics with far fewer links than their sizes would lead you to expect
  const big = topics.slice(0, 12), pairs = [];
  let links = 0, room = 0;
  big.forEach((a, i) => big.slice(i + 1).forEach((b) => { const n = cross.get(pair(a.id, b.id)) || 0; links += n; room += a.n * b.n; pairs.push({ a, b, n }); }));
  const gaps = pairs.map((p) => ({ ...p, expect: (links * p.a.n * p.b.n) / (room || 1) })).filter((p) => p.expect >= 1.5 && p.n < p.expect * 0.5).sort((x, y) => (y.expect - y.n) - (x.expect - x.n)).slice(0, 5);
  return { key, bridges, loose, topics, gaps, pairs: pairs.filter((p) => p.n).sort((x, y) => y.n - x.n), related: g.links.filter((l) => l.type === 'related').length };
}

// ------------------------------------------------------------ Calculate
const KIND_WORDS = { fact: 'fact', idea: 'idea', question: 'question', decision: 'decision', plan: 'plan', 'dead end': 'dead_end', note: 'note', chat: 'chat', conversation: 'chat', memory: 'memory', memorie: 'memory', entry: 'entry', entrie: 'entry', thing: 'entry', everything: 'entry', preference: 'preference', project: 'project', person: 'person', people: 'person', goal: 'goal' };
const AIS = { claude: 'claude', chatgpt: 'openai', gpt: 'openai', openai: 'openai', codex: 'openai', gemini: 'gemini', me: 'you', you: 'you' };
const DIMS = { day: 'day', date: 'day', week: 'week', month: 'month', year: 'year', weekday: 'weekday', hour: 'hour', topic: 'topic', kind: 'kind', type: 'kind', ai: 'ai', importance: 'importance' };
const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
const UNIT = { day: DAY, week: 7 * DAY, month: 30 * DAY, year: 365 * DAY };
const single = (w) => (w.length > 3 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w);

/**
 * Reads a question such as "average importance of decisions in School by month since June".
 * → { measure, field, kind, topic, ai, words, from, to, by, top, unknown }
 */
export function parseQuery(text, clusters, now = Date.now()) {
  const q = { measure: 'count', field: null, kind: 'entry', topic: null, ai: null, words: [], from: null, to: null, by: null, top: null, span: null, unknown: [] };
  let s = ` ${String(text || '').toLowerCase().replace(/[“”]/g, '"').replace(/[?!,;]/g, ' ').replace(/\s+/g, ' ').trim()} `;
  const take = (re, fn) => { s = s.replace(re, (...m) => { fn(...m); return ' '; }); };
  take(/ (?:about|with|mentioning|containing) "([^"]+)" /g, (_, w) => q.words.push(w));
  take(/"([^"]+)"/g, (_, w) => q.words.push(w));
  // topics are matched by name, longest first, so "Reference notes" isn't read as notes
  for (const c of clusters.slice().sort((a, b) => b.name.length - a.name.length)) {
    const n = c.name.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const hit = s.match(new RegExp(` (?:in|on|from|under|for) (?:the )?${n}(?: topic)? `));
    if (hit && !q.topic) { q.topic = c.id; s = s.replace(hit[0], ' '); }
  }
  take(/ (?:about|mentioning|containing) ([\p{L}\p{N}'-]+) /gu, (_, w) => q.words.push(w));
  take(/ (?:average|avg|mean) (?:of )?(?:the )?(importance|uses?|recalls?) (?:of )?/, (_, f) => { q.measure = 'average'; q.field = f.startsWith('imp') ? 'importance' : 'recalls'; });
  take(/ (?:total|sum of|sum) (?:the )?(uses?|recalls?) (?:of )?/, () => { q.measure = 'sum'; q.field = 'recalls'; });
  take(/ (?:top|first) (\d+) /, (_, n) => { q.top = Math.max(1, Math.min(50, +n)); });
  take(/ most (?:used|recalled) /, () => { q.top ||= 10; q.field = 'recalls'; });
  take(/ most important /, () => { q.top ||= 10; q.field = 'importance'; });
  const start = (unit, back = 0) => {
    const d = new Date(now); d.setHours(0, 0, 0, 0);
    if (unit === 'week') d.setDate(d.getDate() - ((d.getDay() + 6) % 7) - 7 * back);
    else if (unit === 'month') d.setMonth(d.getMonth() - back, 1);
    else if (unit === 'year') d.setFullYear(d.getFullYear() - back, 0, 1);
    else d.setDate(d.getDate() - back);
    return +d;
  };
  take(/ (?:in |over |during )?(?:the )?(?:last|past) (\d+) (day|week|month|year)s? /, (_, n, u) => { q.from = now - n * UNIT[u]; q.span = `the last ${n} ${u}${+n === 1 ? '' : 's'}`; });
  take(/ (?:in |during )?(this|last) (week|month|year) /, (_, w, u) => { q.from = start(u, w === 'last' ? 1 : 0); if (w === 'last') q.to = start(u); q.span = `${w} ${u}`; });
  take(/ (today|yesterday) /, (_, w) => { q.from = start('day', w === 'today' ? 0 : 1); if (w === 'yesterday') q.to = start('day'); q.span = w; });
  const month = `(${MONTHS.map((m) => `${m}|${m.slice(0, 3)}`).join('|')}|sept)`;
  take(new RegExp(` (since|from|before|until|in|during) ${month}(?: (20\\d\\d))? `), (_, w, m, y) => {
    const i = MONTHS.findIndex((x) => x.startsWith(m.slice(0, 3)));
    const d = new Date(now), year = y ? +y : d.getFullYear() - (i > d.getMonth() ? 1 : 0);
    const a = +new Date(year, i, 1), b = +new Date(year, i + 1, 1);
    if (w === 'since' || w === 'from') q.from = a; else if (w === 'before' || w === 'until') q.to = a; else { q.from = a; q.to = b; }
    q.span = `${w} ${MONTHS[i][0].toUpperCase()}${MONTHS[i].slice(1)} ${year}`;
  });
  take(/ (since|before|in) (20\d\d) /, (_, w, y) => { const a = +new Date(+y, 0, 1); if (w !== 'before') q.from = a; if (w !== 'since') q.to = w === 'before' ? a : +new Date(+y + 1, 0, 1); q.span = `${w} ${y}`; });
  take(/ (?:by|per|each|for each) (\p{L}+) /u, (all, w) => { const d = DIMS[w] || DIMS[single(w)]; if (d) q.by = d; else q.unknown.push(`by ${w}`); });
  take(/ (?:from|with|in|via|through|by) (claude|chatgpt|gpt|openai|codex|gemini|me|you) /, (_, w) => { q.ai = AIS[w]; });
  take(/ dead ends? /, () => { q.kind = 'dead_end'; });
  const SKIP = new Set('how many much count number of the a an my all show me list what which were was are is do did i have has there in on for and to by made added make total per give chart graph get'.split(' '));
  for (const w of s.trim().split(' ')) {
    if (!w || SKIP.has(w)) continue;
    const k = KIND_WORDS[w] || KIND_WORDS[single(w)];
    if (k) { q.kind = k; continue; }
    if (AIS[w]) { q.ai = AIS[w]; continue; }
    q.unknown.push(w);
  }
  return q;
}

const pad = (n) => String(n).padStart(2, '0');
const mondayOf = (t) => { const d = new Date(t); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return d; };
const BUCKET = {
  day: { of: (t) => { const d = new Date(t); d.setHours(0, 0, 0, 0); return +d; }, next: (k) => { const d = new Date(k); d.setDate(d.getDate() + 1); return +d; } },
  week: { of: (t) => +mondayOf(t), next: (k) => { const d = new Date(k); d.setDate(d.getDate() + 7); return +d; } },
  month: { of: (t) => { const d = new Date(t); return +new Date(d.getFullYear(), d.getMonth(), 1); }, next: (k) => { const d = new Date(k); return +new Date(d.getFullYear(), d.getMonth() + 1, 1); } },
  year: { of: (t) => +new Date(new Date(t).getFullYear(), 0, 1), next: (k) => +new Date(new Date(k).getFullYear() + 1, 0, 1) },
};

/** Works a parsed question out. `aiOf` says which AI an entry came through. */
export function calculate(q, brain, aiOf, now = Date.now()) {
  const pool = q.kind === 'chat' ? brain.chats : q.kind === 'note' ? brain.notes : q.kind === 'entry' && !q.field ? [...brain.memories, ...brain.notes, ...brain.chats] : brain.memories;
  const has = (e, w) => `${textOf(e)} ${e.summary || ''} ${e.body || ''} ${(e.tags || []).join(' ')}`.toLowerCase().includes(w);
  const match = (from, to) => pool.filter((e) => (['entry', 'memory', 'chat', 'note'].includes(q.kind) || e.kind === q.kind) && (!q.topic || e.clusterId === q.topic) && (!q.ai || aiOf(e) === q.ai)
    && q.words.every((w) => has(e, w)) && (from == null || timeOf(e) >= from) && (to == null || timeOf(e) < to));
  const list = match(q.from, q.to);
  const worth = (l) => {
    if (q.measure === 'count') return l.length;
    const sum = l.reduce((n, e) => n + (e[q.field] || 0), 0);
    return q.measure === 'sum' ? sum : l.length ? sum / l.length : 0;
  };
  const r = { list, value: worth(list), before: null, rows: null, top: null };
  if (q.from != null && q.from < now) { // the same length of time just before, to compare with
    const end = Math.min(q.to ?? now, now), was = match(q.from - (end - q.from), q.from);
    r.before = worth(was);
  }
  if (q.top) r.top = list.slice().sort((a, b) => (q.field ? (b[q.field] || 0) - (a[q.field] || 0) : 0) || timeOf(b) - timeOf(a)).slice(0, q.top);
  if (q.by) {
    const b = BUCKET[q.by];
    const keyOf = b ? (e) => b.of(timeOf(e)) : { weekday: (e) => (new Date(timeOf(e)).getDay() + 6) % 7, hour: (e) => new Date(timeOf(e)).getHours(), topic: (e) => e.clusterId || '', kind: (e) => (e.type === 'memory' ? e.kind || 'fact' : e.type), ai: aiOf, importance: (e) => e.importance || 0 }[q.by];
    const groups = new Map();
    if (q.by === 'weekday') for (let i = 0; i < 7; i++) groups.set(i, []);
    if (q.by === 'hour') for (let i = 0; i < 24; i++) groups.set(i, []);
    for (const e of list) { const k = keyOf(e); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(e); }
    if (b && groups.size) { // quiet days and months count too
      const ks = [...groups.keys()].sort((x, y) => x - y);
      for (let k = ks[0], i = 0; k <= ks.at(-1) && i < 800; k = b.next(k), i++) if (!groups.has(k)) groups.set(k, []);
    }
    r.rows = [...groups].map(([k, l]) => ({ key: k, value: worth(l), ids: l.map((e) => e.id) }));
    r.rows.sort(b || q.by === 'weekday' || q.by === 'hour' || q.by === 'importance' ? (x, y) => x.key - y.key : (x, y) => y.value - x.value);
    r.time = !!b;
  }
  return r;
}
export const hourName = (h) => `${pad(h)}:00`;

// ------------------------------------------------------------ Landscape
/** Where each topic stands on the land: linked topics near each other, none on top of another. */
export function placeTopics(topics, pairs) {
  const P = topics.map((t, i) => ({ ...t, r: 1.5 + Math.sqrt(t.n) * 0.2, x: Math.cos(i * 2.4) * (1.2 + Math.sqrt(i) * 2.4), z: Math.sin(i * 2.4) * (1.2 + Math.sqrt(i) * 2.4) }));
  const at = new Map(P.map((p) => [p.id, p]));
  const max = Math.max(1, ...pairs.map((p) => p.n));
  for (let k = 0; k < 260; k++) {
    const heat = 1 - k / 260;
    for (const { a, b, n } of pairs) {
      const p = at.get(a.id), q = at.get(b.id);
      if (!p || !q) continue;
      const dx = q.x - p.x, dz = q.z - p.z, f = 0.02 * heat * (n / max);
      p.x += dx * f; p.z += dz * f; q.x -= dx * f; q.z -= dz * f;
    }
    for (let i = 0; i < P.length; i++) for (let j = i + 1; j < P.length; j++) {
      const p = P[i], q = P[j];
      const dx = q.x - p.x || 0.01, dz = q.z - p.z || 0.01, d = Math.hypot(dx, dz), want = (p.r + q.r) * 0.92;
      if (d < want) { const f = ((want - d) / d) * 0.5; p.x -= dx * f; p.z -= dz * f; q.x += dx * f; q.z += dz * f; }
    }
    for (const p of P) { p.x *= 0.995; p.z *= 0.995; }
  }
  return P;
}

// ------------------------------------------------------------ Charts
const dayOf = (t) => { const d = new Date(t); d.setHours(0, 0, 0, 0); return +d; };
const dayBefore = (t) => { const d = new Date(t); d.setDate(d.getDate() - 1); return +d; };

/** Habits in numbers: streaks, the pace of the last 30 days against the 30 before, and focus. */
export function habits(entries, now = Date.now()) {
  const days = new Set(entries.map((e) => dayOf(timeOf(e))));
  let streak = 0, best = 0;
  for (let d = days.has(dayOf(now)) ? dayOf(now) : dayBefore(dayOf(now)); days.has(d); d = dayBefore(d)) streak++;
  for (const d of days) { if (days.has(BUCKET.day.next(d))) continue; let n = 0; for (let k = d; days.has(k); k = dayBefore(k)) n++; best = Math.max(best, n); }
  const recent = entries.filter((e) => now - timeOf(e) < 30 * DAY), before = entries.filter((e) => now - timeOf(e) >= 30 * DAY && now - timeOf(e) < 60 * DAY);
  // how many topics your attention is really spread over: 1 when it's all in one, n when shared evenly by n
  const spread = (l) => { const c = new Map(); for (const e of l) c.set(e.clusterId, (c.get(e.clusterId) || 0) + 1); return l.length ? Math.exp(-[...c.values()].reduce((s, n) => s + (n / l.length) * Math.log(n / l.length), 0)) : 0; };
  const peak = (f, n) => { const c = new Array(n).fill(0); for (const e of entries) c[f(new Date(timeOf(e)))]++; return c.indexOf(Math.max(...c)); };
  return { streak, best, active: [...days].filter((d) => now - d < 30 * DAY).length, recent: recent.length, before: before.length, focus: spread(recent), focusBefore: spread(before), hour: peak((d) => d.getHours(), 24), weekday: peak((d) => (d.getDay() + 6) % 7, 7) };
}

/** Entries per full week, their four-week average, and where the last eight weeks are heading. */
export function pace(entries, now = Date.now(), span = 26) {
  const end = BUCKET.week.of(now), weeks = [];
  const first = Math.min(...entries.map(timeOf));
  for (let k = BUCKET.week.of(end - DAY), i = 0; i < span && k >= BUCKET.week.of(first); k = BUCKET.week.of(k - DAY), i++) weeks.unshift({ t: k, n: 0 });
  const at = new Map(weeks.map((w) => [w.t, w]));
  for (const e of entries) { const w = at.get(BUCKET.week.of(timeOf(e))); if (w) w.n++; }
  weeks.forEach((w, i) => { const l = weeks.slice(Math.max(0, i - 3), i + 1); w.avg = l.reduce((s, x) => s + x.n, 0) / l.length; });
  const fit = weeks.slice(-8), N = fit.length;
  if (N < 4) return { weeks, next: [], total: entries.length, goal: null };
  const mx = (N - 1) / 2, my = fit.reduce((s, w) => s + w.n, 0) / N;
  const slope = fit.reduce((s, w, i) => s + (i - mx) * (w.n - my), 0) / fit.reduce((s, _, i) => s + (i - mx) ** 2, 0);
  const off = Math.sqrt(fit.reduce((s, w, i) => s + (w.n - my - slope * (i - mx)) ** 2, 0) / Math.max(1, N - 2));
  const next = Array.from({ length: 4 }, (_, i) => { const n = Math.max(0, my + slope * (N + i - mx)); return { t: +new Date(new Date(end).setDate(new Date(end).getDate() + 7 * i)), n, lo: Math.max(0, n - off), hi: n + off }; });
  // the next round number, at the average pace rather than the slope, which can't be trusted that far out
  const total = entries.length, step = total < 100 ? 50 : total < 1000 ? 100 : total < 5000 ? 500 : 1000, target = (Math.floor(total / step) + 1) * step;
  return { weeks, next, total, slope, goal: my > 0 ? { n: target, at: now + ((target - total) / my) * 7 * DAY } : null };
}

/** Words that turn up more in the last 30 days than in the 90 before, and those that faded. */
export function trends(entries, now = Date.now()) {
  const W = new Map(), size = { new: 0, old: 0 };
  for (const e of entries) {
    const ago = now - timeOf(e);
    if (ago > 120 * DAY || ago < 0) continue;
    const part = ago < 30 * DAY ? 'new' : 'old';
    size[part]++;
    for (const w of wordsOf({ kind: e.type, item: e }).keys()) {
      if (!W.has(w)) W.set(w, { w, new: 0, old: 0, spark: new Array(12).fill(0), ids: [] });
      const x = W.get(w);
      x[part]++; x.ids.push(e.id); x.spark[11 - Math.min(11, Math.floor(ago / (10 * DAY)))]++;
    }
  }
  const all = [...W.values()].filter((x) => x.new + x.old >= 3);
  // one is added to each side so a word seen once isn't called a trend
  for (const x of all) x.score = Math.log2(((x.new + 1) / (size.new + 2)) / ((x.old + 1) / (size.old + 2)));
  const worth = (x) => Math.abs(x.score) * Math.sqrt(x.new + x.old);
  return { rising: all.filter((x) => x.score > 0.5 && x.new >= 2).sort((a, b) => worth(b) - worth(a)).slice(0, 7), fading: all.filter((x) => x.score < -0.5 && x.old >= 3).sort((a, b) => worth(b) - worth(a)).slice(0, 7), enough: size.new >= 5 && size.old >= 5 };
}

/** Each topic's share of attention over time, smoothed, biggest topics first: { times, layers }. */
export function river(entries, clusters, now = Date.now(), keep = 9) {
  const first = Math.min(...entries.map(timeOf)), unit = now - first > 500 * DAY ? 'month' : 'week';
  const times = [];
  for (let k = BUCKET[unit].of(first); k <= now; k = BUCKET[unit].next(k)) times.push(k);
  if (times.length > 3) times.pop(); // the current one isn't over, and would look like a sudden drop
  const at = new Map(times.map((t, i) => [t, i]));
  const size = new Map();
  for (const e of entries) size.set(e.clusterId, (size.get(e.clusterId) || 0) + 1);
  const top = clusters.map((c, i) => ({ id: c.id, name: c.name, i, n: size.get(c.id) || 0 })).filter((c) => c.n).sort((a, b) => b.n - a.n);
  const layers = top.slice(0, keep).map((c) => ({ ...c, raw: new Array(times.length).fill(0) }));
  if (top.length > keep) layers.push({ id: null, name: 'Smaller topics', i: -1, raw: new Array(times.length).fill(0) });
  const of = new Map(layers.map((l) => [l.id, l]));
  for (const e of entries) { const l = of.get(e.clusterId) || of.get(null); const i = at.get(BUCKET[unit].of(timeOf(e))); if (l && i != null) l.raw[i]++; }
  const K = [0.06, 0.24, 0.4, 0.24, 0.06];
  for (const l of layers) l.v = l.raw.map((_, i) => { let s = 0, w = 0; K.forEach((k, j) => { const x = l.raw[i + j - 2]; if (x != null) { s += x * k; w += k; } }); return s / w; });
  return { times, layers, unit };
}

/** Splits a rectangle by size, keeping the pieces close to square: [{ ...item, x, y, w, h }]. */
export function tiles(items, x, y, w, h) {
  const out = [];
  let rest = items.filter((i) => i.n > 0).sort((a, b) => b.n - a.n), left = rest.reduce((s, i) => s + i.n, 0);
  while (rest.length) {
    const side = Math.min(w, h), scale = (w * h) / left;
    let row = [], sum = 0, worst = Infinity;
    for (const it of rest) {
      const s = (sum + it.n) * scale, all = [...row, it], bad = Math.max(...all.map((i) => { const a = i.n * scale; return Math.max((side * side * a) / (s * s), (s * s) / (side * side * a)); }));
      if (bad > worst) break;
      row = all; sum += it.n; worst = bad;
    }
    const deep = (sum * scale) / side;
    let at = 0;
    for (const it of row) { const long = (it.n * scale) / deep; out.push(w < h ? { ...it, x: x + at, y, w: long, h: deep } : { ...it, x, y: y + at, w: deep, h: long }); at += long; }
    if (w < h) { y += deep; h -= deep; } else { x += deep; w -= deep; }
    rest = rest.slice(row.length); left -= sum;
  }
  return out;
}
