// Views that light the map: "When" (activity charts, kind lanes, the days you wrote) and the
// table builder (any two properties on the axes, drawn as dots, heat or waves). Both read the
// map's own entries, so whatever you pick in a chart lights the same stars.
import { KINDS, SOURCES, topicHex } from './galaxy.js';

const DAY = 864e5;
const NS = 'http://www.w3.org/2000/svg';
const KIND_COLOR = Object.fromEntries(KINDS.map((k) => [k.id, k.color]));
const KIND_LABEL = Object.fromEntries(KINDS.map((k) => [k.id, k.label]));
const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const fmtDay = (t) => new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
const fmtShort = (t) => new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
const dayStart = (t) => { const d = new Date(t); d.setHours(0, 0, 0, 0); return +d; };
const weekStart = (t) => { const d = new Date(dayStart(t)); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return +d; };
const monthStart = (t) => { const d = new Date(t); return +new Date(d.getFullYear(), d.getMonth(), 1); };
const BIN = {
  day: { floor: dayStart, next: (t) => { const d = new Date(t); d.setDate(d.getDate() + 1); return +d; }, fmt: fmtShort },
  week: { floor: weekStart, next: (t) => { const d = new Date(t); d.setDate(d.getDate() + 7); return +d; }, fmt: fmtShort },
  month: { floor: monthStart, next: (t) => { const d = new Date(t); return +new Date(d.getFullYear(), d.getMonth() + 1, 1); }, fmt: (t) => new Date(t).toLocaleDateString(undefined, { month: 'short', year: '2-digit' }) },
};
const pickBin = (span) => (span <= 50 * DAY ? 'day' : span <= 550 * DAY ? 'week' : 'month');

export function createViews(ctx) {
  const { $, $$, esc, galaxy, light, clearLight, state } = ctx;
  const W = { range: 'all', topic: null };            // the When panel's own state
  const T = { rows: 'topic', cols: 'month', form: 'dots' }; // the table builder's

  // ------------------------------------------------------------------ data
  const nodes = () => galaxy.nodes.filter((n) => n.kind !== 'seed');
  const topicName = (g) => galaxy.clusterInfo[g]?.name || 'Unsorted';
  const domain = () => {
    const list = nodes();
    const t1 = Date.now();
    const first = list.length ? Math.min(...list.map((n) => n.t)) : t1 - 30 * DAY;
    const t0 = W.range === '30d' ? t1 - 30 * DAY : W.range === '6m' ? t1 - 182 * DAY : W.range === '1y' ? t1 - 365 * DAY : first;
    return { t0: Math.min(t0, t1 - DAY), t1 };
  };

  function bins(t0, t1, unit) {
    const u = BIN[unit];
    const out = [];
    for (let t = u.floor(t0); t <= t1 && out.length < 400; t = u.next(t)) out.push({ t, end: u.next(t), byTopic: new Map(), n: 0 });
    return out;
  }

  // ------------------------------------------------------------------ svg helpers
  const el = (name, attrs = {}, parent) => {
    const e = document.createElementNS(NS, name);
    for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
    if (parent) parent.appendChild(e);
    return e;
  };

  // ------------------------------------------------------------------ the When panel
  function renderWhen(root) {
    const { t0, t1 } = domain();
    const span = t1 - t0;
    const unit = pickBin(span);
    const list = nodes().filter((n) => n.t >= t0 && n.t <= t1);
    const topics = [...new Set(list.map((n) => n.group))].sort((a, b) => a - b);
    const all = nodes();
    const sel = state.lit;

    root.innerHTML = `
      <div class="panel-head"><div class="d-kicker"><span class="dot" style="background:var(--gold)"></span>Activity</div><button class="ghost" data-x>${ctx.xIcon}</button></div>
      <div class="d-body when">
        <div class="d-title">Activity</div>
        <div class="d-sub">What you saved and when, by topic and by kind. Choose a mark or drag across a chart to highlight it on the map.</div>
        <div class="seg when-range">${[['all', 'All'], ['1y', '1 year'], ['6m', '6 months'], ['30d', '30 days']].map(([k, l]) => `<button data-r="${k}" class="${W.range === k ? 'on' : ''}">${l}</button>`).join('')}</div>
        <div class="when-span">${fmtDay(t0)} — ${fmtDay(t1)} · ${list.length} of ${all.length} entries</div>
        ${sel ? `<div class="when-sel"><span class="pulse"></span><span>${esc(sel.label)} · <b>${sel.count}</b> highlighted</span><button class="pill" data-clear>Clear</button></div>` : ''}
        <div class="d-section">Activity, by topic</div>
        <div class="chart" id="w-activity"></div>
        <div class="when-topics">${topics.map((g) => `<button data-topic="${g}" class="${W.topic === g ? 'on' : ''}"><i style="background:${topicHex(g)}"></i>${esc(topicName(g))}</button>`).join('')}</div>
        <div class="d-section">Decisions, questions, plans and dead ends</div>
        <div class="chart" id="w-lanes"></div>
        <div class="d-section">Days you wrote</div>
        <div class="chart" id="w-days"></div>
        <div class="when-foot" id="w-foot"></div>
        <div class="d-actions"><button class="pill" data-table>Build a table</button></div>
      </div>`;
    const width = Math.max(300, root.clientWidth - 34);

    // --- activity: stacked bars per bin, coloured by topic, with a brush
    const B = bins(t0, t1, unit);
    const idx = (t) => { let lo = 0, hi = B.length - 1; while (lo < hi) { const m = (lo + hi + 1) >> 1; if (B[m].t <= t) lo = m; else hi = m - 1; } return lo; };
    for (const n of list) { const b = B[idx(n.t)]; b.n++; b.byTopic.set(n.group, (b.byTopic.get(n.group) || 0) + 1); }
    const H = 124, PAD_B = 18;
    const max = Math.max(1, ...B.map((b) => b.n));
    const svg = el('svg', { width, height: H, viewBox: `0 0 ${width} ${H}`, class: 'act' });
    const bw = width / B.length;
    const xOf = (t) => ((t - B[0].t) / ((B[B.length - 1].end) - B[0].t)) * width;
    for (let i = 0; i <= 3; i++) {                                      // quiet gridlines
      const y = (H - PAD_B) * (1 - i / 3);
      el('line', { x1: 0, x2: width, y1: y + 0.5, y2: y + 0.5, class: 'grid' }, svg);
    }
    B.forEach((b, i) => {
      let y = H - PAD_B;
      for (const g of topics) {
        const c = b.byTopic.get(g);
        if (!c) continue;
        const h = ((H - PAD_B - 6) * c) / max;
        el('rect', { x: (i * bw + Math.min(1, bw * 0.12)).toFixed(2), y: (y - h).toFixed(2), width: Math.max(0.8, bw - Math.min(2, bw * 0.24)).toFixed(2), height: Math.max(0.5, h - 0.6).toFixed(2), fill: topicHex(g), opacity: W.topic == null || W.topic === g ? 0.92 : 0.18, rx: Math.min(1.5, bw / 4) }, svg);
        y -= h;
      }
    });
    // axis labels: a handful, evenly
    const every = Math.max(1, Math.ceil(B.length / 6));
    B.forEach((b, i) => { if (i % every === 0) el('text', { x: i * bw + 1, y: H - 4, class: 'ax' }, svg).textContent = BIN[unit].fmt(b.t); });
    // brush
    const brush = el('rect', { x: 0, y: 0, width: 0, height: H - PAD_B, class: 'brush' }, svg);
    if (sel?.from != null && sel?.to != null && sel.source === 'when') {
      const a = Math.max(0, xOf(sel.from)), z = Math.min(width, xOf(sel.to));
      if (z > a) { brush.setAttribute('x', a); brush.setAttribute('width', z - a); brush.classList.add('set'); }
    }
    let drag = null;
    const tOf = (x) => B[0].t + (Math.min(Math.max(x, 0), width) / width) * (B[B.length - 1].end - B[0].t);
    svg.addEventListener('pointerdown', (e) => {
      const r = svg.getBoundingClientRect();
      drag = { x0: e.clientX - r.left };
      svg.setPointerCapture(e.pointerId);
      brush.classList.remove('set');
    });
    svg.addEventListener('pointermove', (e) => {
      if (!drag) return;
      const x = e.clientX - svg.getBoundingClientRect().left;
      brush.setAttribute('x', Math.min(drag.x0, x));
      brush.setAttribute('width', Math.abs(x - drag.x0));
    });
    svg.addEventListener('pointerup', (e) => {
      if (!drag) return;
      const x = e.clientX - svg.getBoundingClientRect().left;
      let a = Math.min(drag.x0, x), z = Math.max(drag.x0, x);
      drag = null;
      let from, to;
      if (z - a < 4) { const b = B[Math.min(B.length - 1, Math.floor(a / bw))]; from = b.t; to = b.end - 1; }      // a click picks one bar
      else { from = tOf(a); to = tOf(z); }
      selectRange(from, to);
    });
    $('#w-activity', root).appendChild(svg);

    // --- kind lanes: decisions, open questions, plans and results, dead ends
    const LANES = [['decision', 'Decisions'], ['question', 'Open questions'], ['plan', 'Plans & results'], ['dead_end', 'Dead ends']];
    const LH = 22, LW = width, labelW = 0;
    const lanes = el('svg', { width: LW, height: LANES.length * LH + 4, viewBox: `0 0 ${LW} ${LANES.length * LH + 4}`, class: 'lanes' });
    LANES.forEach(([k, name], i) => {
      const y = i * LH + LH / 2 + 2;
      el('line', { x1: labelW, x2: LW, y1: y, y2: y, class: 'lane-line' }, lanes);
      const items = list.filter((n) => n.kindKey === k);
      for (const n of items.slice(-600)) {
        const x = labelW + ((n.t - t0) / span) * (LW - labelW);
        el('circle', { cx: x.toFixed(1), cy: y, r: 2.4, fill: KIND_COLOR[k], opacity: 0.9 }, lanes);
      }
      const g = el('g', { class: 'lane-hit', 'data-kind': k }, lanes);
      el('rect', { x: 0, y: y - LH / 2, width: LW, height: LH, fill: 'transparent' }, g);
      const tx = el('text', { x: 2, y: y - 5, class: 'lane-name' }, g);
      tx.textContent = `${name} · ${items.length}`;
      g.addEventListener('click', () => {
        const ids = items.map((n) => n.id);
        if (!ids.length) { ctx.toast(`No ${name.toLowerCase()} in this period.`); return; }
        light(ids, `${name}, ${W.range === 'all' ? 'all time' : `last ${rangeWord()}`}`, { source: 'when' });
      });
    });
    $('#w-lanes', root).appendChild(lanes);

    // --- days you wrote: a calendar of the last 26 weeks (or the period, if shorter)
    const end = dayStart(t1);
    const weeks = Math.min(26, Math.max(6, Math.ceil(span / (7 * DAY)) + 1));
    const startWeek = weekStart(end - (weeks - 1) * 7 * DAY);
    const perDay = new Map();
    for (const n of all) { const d = dayStart(n.t); if (d >= startWeek) perDay.set(d, (perDay.get(d) || 0) + 1); }
    const maxDay = Math.max(1, ...perDay.values());
    const cell = Math.min(13, Math.floor((width - 26) / weeks) - 2);
    const gapC = 2;
    const CH = 7 * (cell + gapC) + 16;
    const cal = el('svg', { width, height: CH, viewBox: `0 0 ${width} ${CH}`, class: 'cal' });
    let lastMonth = -1, lastX = -99;
    for (let w = 0; w < weeks; w++) {
      const ws = startWeek + w * 7 * DAY;
      const x = 26 + w * (cell + gapC);
      const m = new Date(ws + 3 * DAY).getMonth();
      if (m !== lastMonth && x - lastX >= 26) { el('text', { x, y: 9, class: 'ax' }, cal).textContent = new Date(ws + 3 * DAY).toLocaleDateString(undefined, { month: 'short' }); lastMonth = m; lastX = x; }
      for (let d = 0; d < 7; d++) {
        const day = dayStart(ws + d * DAY + 3600e3 * 3);
        if (day > end) continue;
        const c = perDay.get(day) || 0;
        const k = c ? 0.25 + 0.75 * Math.sqrt(c / maxDay) : 0;
        const r = el('rect', { x, y: 14 + d * (cell + gapC), width: cell, height: cell, rx: 2.5, class: c ? 'day on' : 'day', style: c ? `fill: rgba(243, 211, 160, ${k.toFixed(3)})` : '' }, cal);
        el('title', {}, r).textContent = `${fmtDay(day)} · ${c} ${c === 1 ? 'entry' : 'entries'}`;
        if (c) r.addEventListener('click', () => selectRange(day, day + DAY - 1, `${fmtDay(day)}`));
      }
    }
    for (const [i, wd] of [[0, 'Mon'], [2, 'Wed'], [4, 'Fri']]) el('text', { x: 0, y: 14 + i * (cell + gapC) + cell - 2, class: 'ax' }, cal).textContent = wd;
    $('#w-days', root).appendChild(cal);
    const days = [...perDay.values()].filter(Boolean).length;
    const busiest = [...perDay.entries()].sort((a, b) => b[1] - a[1])[0];
    $('#w-foot', root).textContent = days ? `${days} ${days === 1 ? 'day' : 'days'} with at least one entry in these weeks${busiest ? ` · busiest: ${new Date(busiest[0]).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' })} (${busiest[1]})` : ''}` : 'Nothing saved in these weeks yet.';

    // --- wiring
    $$('[data-r]', root).forEach((b) => { b.onclick = () => { W.range = b.dataset.r; renderWhen(root); }; });
    $$('[data-topic]', root).forEach((b) => {
      b.onclick = () => {
        const g = Number(b.dataset.topic);
        W.topic = W.topic === g ? null : g;
        if (W.topic == null) { clearLight(); renderWhen(root); return; }
        const ids = list.filter((n) => n.group === g).map((n) => n.id);
        light(ids, `${topicName(g)}${W.range === 'all' ? '' : `, last ${rangeWord()}`}`, { source: 'when' });
      };
    });
    $('[data-clear]', root)?.addEventListener('click', () => { W.topic = null; clearLight(); });
    $('[data-table]', root).onclick = () => ctx.showDetail('table', 'table');
    $('[data-x]', root).onclick = ctx.closeDetail;

    function selectRange(from, to, label) {
      const ids = nodes().filter((n) => n.t >= from && n.t <= to && (W.topic == null || n.group === W.topic)).map((n) => n.id);
      if (!ids.length) { ctx.toast('Nothing saved in that stretch.'); return; }
      const lab = label || (to - from < 1.5 * DAY ? fmtDay(from) : `${fmtShort(from)} – ${fmtDay(to)}`);
      light(ids, `${W.topic != null ? `${topicName(W.topic)}, ` : ''}${lab}`, { source: 'when', from, to });
    }
  }
  const rangeWord = () => ({ '1y': 'year', '6m': '6 months', '30d': '30 days' }[W.range] || '');

  // ------------------------------------------------------------------ the table builder
  const AXES = {
    topic: { label: 'Topic', keyOf: (n) => n.group, name: (k) => topicName(k), color: (k) => topicHex(k), order: (ks) => ks.sort((a, b) => a - b) },
    kind: { label: 'Kind', keyOf: (n) => n.kindKey, name: (k) => KIND_LABEL[k] || k, color: (k) => KIND_COLOR[k] || '#ccc', order: (ks) => KINDS.map((k) => k.id).filter((k) => ks.includes(k)) },
    ai: { label: 'AI', keyOf: (n) => n.source, name: (k) => SOURCES[k]?.label || k, color: (k) => SOURCES[k]?.color || '#ccc', order: (ks) => ['you', 'claude', 'openai', 'gemini', 'apps'].filter((k) => ks.includes(k)) },
    month: { label: 'Month', time: true, keyOf: (n) => monthStart(n.t), name: (k) => new Date(k).toLocaleDateString(undefined, { month: 'short', year: '2-digit' }), order: (ks) => ks.sort((a, b) => a - b) },
    week: { label: 'Week', time: true, keyOf: (n) => weekStart(n.t), name: (k) => fmtShort(k), order: (ks) => ks.sort((a, b) => a - b) },
    weekday: { label: 'Weekday', keyOf: (n) => (new Date(n.t).getDay() + 6) % 7, name: (k) => WEEKDAYS[k], order: () => [0, 1, 2, 3, 4, 5, 6] },
    hour: { label: 'Hour', keyOf: (n) => Math.floor(new Date(n.t).getHours() / 3) * 3, name: (k) => `${String(k).padStart(2, '0')}h`, order: () => [0, 3, 6, 9, 12, 15, 18, 21] },
  };
  const ROW_AXES = ['topic', 'kind', 'ai'];
  const COL_AXES = ['month', 'week', 'weekday', 'hour', 'kind', 'ai', 'topic'];

  function fillTimeKeys(axis, keys) {
    if (!AXES[axis].time || !keys.length) return keys;
    const step = axis === 'month' ? BIN.month : BIN.week;
    const out = [];
    for (let t = keys[0]; t <= keys[keys.length - 1] && out.length < 120; t = step.next(t)) out.push(t);
    return out;
  }

  function renderTable(root, spec) {
    if (spec) Object.assign(T, spec);
    if (T.rows === T.cols) T.cols = T.rows === 'topic' ? 'month' : 'topic';
    if (T.form === 'waves' && !AXES[T.cols].time) T.form = 'dots';
    const R = AXES[T.rows], C = AXES[T.cols];
    const list = nodes();
    const rowKeys = R.order([...new Set(list.map(R.keyOf))]);
    let colKeys = C.order([...new Set(list.map(C.keyOf))]);
    colKeys = fillTimeKeys(T.cols, colKeys).slice(-36);
    const cells = new Map();
    for (const n of list) {
      const k = `${R.keyOf(n)}|${C.keyOf(n)}`;
      if (!cells.has(k)) cells.set(k, []);
      cells.get(k).push(n);
    }
    const title = `${R.label === 'AI' ? 'AIs' : `${R.label}s`} by ${C.label.toLowerCase()}`;
    const opt = (axes, cur, key) => axes.map((a) => `<button data-${key}="${a}" class="${cur === a ? 'on' : ''}">${AXES[a].label}</button>`).join('');
    root.innerHTML = `
      <div class="panel-head"><div class="d-kicker"><span class="dot" style="background:var(--gold)"></span>Table</div><button class="ghost" data-x>${ctx.xIcon}</button></div>
      <div class="d-body tbl">
        <div class="d-title">${esc(title)}</div>
        <div class="tbl-ctl">
          <span class="lab">Rows</span><div class="seg">${opt(ROW_AXES, T.rows, 'rows')}</div>
          <span class="lab">Across</span><div class="seg">${opt(COL_AXES.filter((a) => a !== T.rows), T.cols, 'cols')}</div>
          <span class="lab">Form</span><div class="seg">${['dots', 'heat', ...(C.time ? ['waves'] : [])].map((f) => `<button data-form="${f}" class="${T.form === f ? 'on' : ''}">${f[0].toUpperCase() + f.slice(1)}</button>`).join('')}</div>
        </div>
        <div class="d-sub">${T.form === 'waves' ? 'Each topic is a wave through time; thicker means more was saved.' : `${R.label === 'AI' ? 'AIs' : `${R.label}s`} run down the side and ${C.label.toLowerCase()}${C.time ? 's' : ''} across.${T.form === 'dots' ? ' Each dot is one entry.' : ''}`} Choose a cell to highlight it on the map.</div>
        <div class="tbl-wrap" id="tbl-wrap"></div>
      </div>`;
    const wrap = $('#tbl-wrap', root);
    if (!list.length) { wrap.innerHTML = '<div class="d-sub"><i>Nothing in your brain yet.</i></div>'; }
    else if (T.form === 'waves') wrap.appendChild(waves(rowKeys, colKeys, cells, R, C, wrap.clientWidth || root.clientWidth - 34));
    else wrap.appendChild(grid(rowKeys, colKeys, cells, R, C));
    $$('[data-rows]', root).forEach((b) => { b.onclick = () => renderTable(root, { rows: b.dataset.rows }); });
    $$('[data-cols]', root).forEach((b) => { b.onclick = () => renderTable(root, { cols: b.dataset.cols }); });
    $$('[data-form]', root).forEach((b) => { b.onclick = () => renderTable(root, { form: b.dataset.form }); });
    $('[data-x]', root).onclick = ctx.closeDetail;
  }

  function grid(rowKeys, colKeys, cells, R, C) {
    const table = document.createElement('div');
    table.className = `tgrid ${T.form}`;
    table.style.gridTemplateColumns = `minmax(92px, max-content) repeat(${colKeys.length}, minmax(0, 1fr))`;
    const maxCell = Math.max(1, ...[...cells.values()].map((v) => v.length));
    table.innerHTML = `<div class="th corner"></div>${colKeys.map((k) => `<div class="th">${esc(C.name(k))}</div>`).join('')}`;
    for (const r of rowKeys) {
      const color = R.color(r);
      let row = `<div class="rh"><i style="background:${color}"></i>${esc(R.name(r))}</div>`;
      for (const c of colKeys) {
        const items = cells.get(`${r}|${c}`) || [];
        if (T.form === 'heat') {
          const k = items.length ? 0.12 + 0.88 * Math.sqrt(items.length / maxCell) : 0;
          row += `<button class="td heat ${items.length ? '' : 'empty'}" data-cell="${r}|${c}" style="--k:${k.toFixed(3)};--c:${color}" title="${items.length}">${items.length || ''}</button>`;
        } else {
          const shown = Math.min(items.length, 48);
          const dots = '<b></b>'.repeat(shown);
          row += `<button class="td dots ${items.length ? '' : 'empty'}" data-cell="${r}|${c}" style="--c:${color}" title="${items.length} ${items.length === 1 ? 'entry' : 'entries'}">${dots}${items.length > shown ? `<em>+${items.length - shown}</em>` : ''}</button>`;
        }
      }
      table.insertAdjacentHTML('beforeend', row);
    }
    table.addEventListener('click', (e) => {
      const td = e.target.closest('[data-cell]');
      if (!td || td.classList.contains('empty')) return;
      const items = cells.get(td.dataset.cell) || [];
      const [r, c] = td.dataset.cell.split('|');
      const rk = Number.isNaN(Number(r)) ? r : Number(r);
      const ck = Number.isNaN(Number(c)) ? c : Number(c);
      $$('.td.sel', table).forEach((x) => x.classList.remove('sel'));
      td.classList.add('sel');
      light(items.map((n) => n.id), `${R.name(rk)} · ${C.name(ck)}`, { source: 'table' });
    });
    return table;
  }

  // a streamgraph: each row is a layer through time, centred on a gently wiggling baseline
  function waves(rowKeys, colKeys, cells, R, C, width) {
    const H = 260, PAD = 22;
    const svg = el('svg', { width, height: H, viewBox: `0 0 ${width} ${H}`, class: 'waves' });
    const n = colKeys.length;
    const vals = rowKeys.map((r) => colKeys.map((c) => (cells.get(`${r}|${c}`) || []).length));
    const totals = colKeys.map((_, j) => vals.reduce((s, v) => s + v[j], 0));
    const maxT = Math.max(1, ...totals);
    const x = (j) => (n === 1 ? width / 2 : (j / (n - 1)) * (width - 8) + 4);
    const sy = (H - PAD - 10) / maxT;
    const base = totals.map((t) => (H - PAD) / 2 - (t * sy) / 2);
    const smooth = (pts) => {
      if (pts.length < 2) return `M${pts[0][0]},${pts[0][1]}`;
      let d = `M${pts[0][0].toFixed(1)},${pts[0][1].toFixed(1)}`;
      for (let i = 1; i < pts.length; i++) {
        const [x0, y0] = pts[i - 1], [x1, y1] = pts[i];
        const mx = (x0 + x1) / 2;
        d += ` C${mx.toFixed(1)},${y0.toFixed(1)} ${mx.toFixed(1)},${y1.toFixed(1)} ${x1.toFixed(1)},${y1.toFixed(1)}`;
      }
      return d;
    };
    let acc = base.slice();
    rowKeys.forEach((r, i) => {
      const top = acc.map((y, j) => [x(j), y]);
      const bottom = acc.map((y, j) => [x(j), y + vals[i][j] * sy]);
      const d = `${smooth(top)} L${bottom[bottom.length - 1][0].toFixed(1)},${bottom[bottom.length - 1][1].toFixed(1)} ${smooth(bottom.slice().reverse()).replace(/^M/, 'L')} Z`;
      const p = el('path', { d, fill: R.color(r), class: 'wave' }, svg);
      el('title', {}, p).textContent = `${R.name(r)} · ${vals[i].reduce((s, v) => s + v, 0)} entries`;
      p.addEventListener('click', () => {
        const ids = colKeys.flatMap((c) => (cells.get(`${r}|${c}`) || []).map((nn) => nn.id));
        light(ids, R.name(r), { source: 'table' });
      });
      // label the layer where it is thickest
      let best = 0;
      vals[i].forEach((v, j) => { if (v > vals[i][best]) best = j; });
      if (vals[i][best] * sy > 13) {
        const tx = el('text', { x: Math.min(width - 4, Math.max(4, x(best))), y: acc[best] + (vals[i][best] * sy) / 2 + 3.5, class: 'wave-label', 'text-anchor': best === 0 ? 'start' : best === n - 1 ? 'end' : 'middle' }, svg);
        tx.textContent = R.name(r);
      }
      acc = bottom.map((p2) => p2[1]);
    });
    const every = Math.max(1, Math.ceil(n / 7));
    colKeys.forEach((k, j) => { if (j % every === 0) el('text', { x: x(j), y: H - 4, class: 'ax', 'text-anchor': j === 0 ? 'start' : j === n - 1 ? 'end' : 'middle' }, svg).textContent = C.name(k); });
    return svg;
  }

  // ------------------------------------------------------------------ one named part of a view: what is in it
  function renderPart(root, { name, ids }) {
    const want = new Set(ids), list = nodes().filter((n) => want.has(n.id)).sort((a, b) => b.t - a.t);
    if (!list.length) return ctx.closeDetail();
    const tally = (f) => [...list.reduce((m, n) => m.set(f(n), (m.get(f(n)) || 0) + 1), new Map())].sort((a, b) => b[1] - a[1]);
    const bars = (rows, color) => `<div class="pt-bars">${rows.slice(0, 6).map(([k, v]) => `<span>${esc(color ? KIND_LABEL[k] : topicName(k))}</span><i><b style="width:${(v / rows[0][1]) * 100}%;background:${color ? KIND_COLOR[k] : topicHex(k)}"></b></i><em>${v}</em>`).join('')}</div>`;
    const out = new Map(); let inside = 0;
    for (const n of list) { const c = galaxy.connectionsOf(n.id); for (const m of [...c.linked, ...c.related.map((r) => r.node)]) if (want.has(m.id)) inside++; else out.set(m.group, (out.get(m.group) || 0) + 1); }
    const recalls = list.reduce((s, n) => s + (n.item.recalls || 0), 0), text = (n) => n.item.title || n.item.text || 'Untitled';
    root.innerHTML = `<div class="panel-head"><div class="d-kicker">Part of this view · ${list.length.toLocaleString()} ${list.length === 1 ? 'entry' : 'entries'}</div><button class="ghost" data-x>${ctx.xIcon}</button></div>
      <div class="d-body"><div class="d-title">${esc(name)}</div>
      <dl class="d-grid"><dt>Saved</dt><dd>${esc(list.length > 1 ? `${fmtDay(list[list.length - 1].t)} to ${fmtDay(list[0].t)}` : fmtDay(list[0].t))}</dd><dt>Recalled</dt><dd>${recalls.toLocaleString()} times</dd><dt>Connections</dt><dd>${(inside / 2).toLocaleString()} inside, ${[...out.values()].reduce((s, v) => s + v, 0).toLocaleString()} to the rest</dd></dl>
      <div class="d-actions"><button class="pill primary" data-only>Show only these</button></div>
      <div class="d-section">Kinds</div>${bars(tally((n) => n.kindKey), true)}
      <div class="d-section">Topics</div>${bars(tally((n) => n.group))}
      ${out.size ? `<div class="d-section">Connected to</div>${bars([...out].sort((a, b) => b[1] - a[1]))}` : ''}
      <div class="d-section">Entries${list.length > 80 ? ', newest 80' : ''}</div><div class="d-list">${list.slice(0, 80).map((n, i) => `<div class="item" data-i="${i}"><div class="t">${esc(text(n).slice(0, 160))}</div><div class="m"><span class="dot" style="background:${KIND_COLOR[n.kindKey]}"></span>${esc(fmtDay(n.t))}</div></div>`).join('')}</div></div>`;
    $('[data-x]', root).onclick = () => { ctx.closeDetail(); clearLight(); };
    $('[data-only]', root).onclick = () => ctx.only(ids, name);
    $$('[data-i]', root).forEach((b) => { b.onclick = () => ctx.open(list[+b.dataset.i]); });
  }

  return {
    renderWhen,
    renderPart,
    renderTable,
    tableSpec: () => ({ ...T }),
  };
}
