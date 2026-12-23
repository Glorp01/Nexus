// "Adjust this view": what the map shows, how it groups and colours it, how it is drawn, and saved setups.
// It only talks to the map through setOpts, setTune and setFilter.
import { savedView } from './forms.js';
import { DIMS, INKS, MEASURES, PALETTES, css, inks } from './dims.js';

const DAY = 864e5;
const TUNE = { grain: 1, density: 1, glow: 1, links: 1, near: 0, speed: 1, turn: 'gentle', camera: 'level' };
const SORTS = [['', 'Usual'], ['size', 'Biggest'], ['name', 'A to Z']];
const SORTABLE = new Set(['orbits', 'chord', 'branches', 'field', 'spikes', 'heat', 'sparks', 'returns', 'balance', 'changes', 'clusters', 'sphere', 'shells', 'wheel', 'ribbons', 'grid', 'tree', 'timeline', 'columns', 'matrix']);
const RANGES = [['', 'All'], ['30', '30 d'], ['182', '6 mo'], ['365', 'Year']];
const day = (t) => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const noon = (s, end) => (s ? +new Date(`${s}T${end ? '23:59:59' : '00:00:00'}`) : null);

/** `without` leaves out ways to group and measure by that a device has no numbers for. */
export function createTuner({ $, $$, esc, galaxy, state, toast, remember, recallPref, xIcon, toggleLinks, toggleWords, form, setMode, setFormLook, onChange, onToggle, without = [] }) {
  const el = $('#tuner');
  const read = (k, or) => { try { return JSON.parse(recallPref(k)) || or; } catch { return or; } };
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  const kept = read('nexus.tuner', {});
  let opts = kept.opts || {}, tune = { ...TUNE, ...kept.tune }, calm = kept.calm ?? null, names = kept.names !== false; // calm: null follows Windows
  // An upgrade starts with particles. Explicitly saved setups still recall glass.
  if (!kept.tune?.camera) opts = { ...opts, glass: false };
  let show = {}; // which entries are drawn. Not kept between starts, so nothing seems to be missing.
  let setups = read('nexus.setups', []);
  let other = 'shapes';

  // ------------------------------------------------------------ handing it to the map
  const keep = () => remember('nexus.tuner', JSON.stringify({ opts: { ...opts, open: undefined }, tune, calm, names }));
  const mapNames = () => galaxy.spinal ? opts.spinalNames === true : names;
  const drawNames = () => document.body.classList.toggle('names-off', !mapNames());
  const drawn = () => { galaxy.setTune({ ...tune, calm: calm ?? motion.matches }); drawNames(); };
  const filtered = () => Object.values(show).some((v) => (Array.isArray(v) ? v.length : v));
  function sift() {
    const { topics, source, tag, folder, only } = show, from = show.days ? Date.now() - show.days * DAY : noon(show.from), to = noon(show.to, true);
    const ids = only && new Set(only.ids), inFolder = folder && new Set(state.brain.clusters.filter((c) => c.folder === folder).map((c) => c.id));
    galaxy.setFilter(!filtered() ? null : (n) => (!topics?.length || topics.includes(n.clusterId)) && (!source || n.source === source) && (!tag || (n.item.tags || []).includes(tag))
      && (!folder || inFolder.has(n.clusterId) || n.item.cwd === folder) && (from == null || n.t >= from) && (to == null || n.t <= to) && (!ids || ids.has(n.id)));
  }
  const setShow = (o) => { show = { ...show, ...o }; sift(); onChange(); render(); };
  const setOpts = (o) => { opts = { ...opts, ...o }; galaxy.setOpts(o); keep(); onChange(); render(); };
  const setTune = (o) => { tune = { ...tune, ...o }; drawn(); keep(); };

  // ------------------------------------------------------------ the panel
  const seg = (name, list, on) => `<div class="seg" data-seg="${name}">${list.map(([v, t]) => `<button data-v="${v}" class="${String(on) === String(v) ? 'on' : ''}">${t}</button>`).join('')}</div>`;
  const pick = (name, list, on) => `<select class="field" data-pick="${name}">${list.map(([v, t]) => `<option value="${esc(v)}" ${String(on) === String(v) ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select>`;
  const range = (name, min, max, step) => `<input type="range" data-range="${name}" min="${min}" max="${max}" step="${step}" value="${tune[name]}"/>`;
  const row = (label, control, tip = '') => `<label class="tu-row" ${tip ? `title="${tip}"` : ''}><span>${label}</span>${control}</label>`;
  const line = (label, control) => `<div class="tu-row"><span>${label}</span>${control}</div>`;
  const dims = Object.entries(DIMS).filter(([id]) => !without.includes(id)).map(([id, d]) => [id, d.name]), measures = Object.entries(MEASURES).filter(([id]) => !without.includes(id)).map(([id, m]) => [id, m.name]);

  const panels = new Set();
  const section = title => `<details class="tu-section" ${panels.has(title) ? 'open' : ''}><summary>${title}</summary>`;
  const check = (label, attr, on, hint = '') => `<button type="button" ${attr} title="${hint || label}" aria-pressed="${!!on}" class="tu-check"><i></i>${label}</button>`;
  function render() {
    if (galaxy.scrubbing) galaxy.endScrub();
    drawNames();
    if (el.classList.contains('hidden')) return;
    const b = state.brain, f = form(), look = f?.look, at = el.parentElement.scrollTop;
    const topics = b.clusters.slice().sort((p, q) => p.name.localeCompare(q.name)), count = new Map();
    for (const n of galaxy.nodes) for (const t of n.item.tags || []) count.set(t, (count.get(t) || 0) + 1);
    const tags = [...count].sort((p, q) => q[1] - p[1]).slice(0, 60), folders = [...new Set([...b.clusters.map((c) => c.folder), ...b.chats.map((c) => c.cwd)].filter(Boolean))].sort();
    const chosen = (show.topics || []).map((id) => topics.find((t) => t.id === id)).filter(Boolean);
    if (f && f.id !== 'brain') other = f.id;
    const previous = el.querySelectorAll('.tu-section');
    for (const part of previous) {
      const title = part.querySelector('summary').textContent;
      if (part.open) panels.add(title); else panels.delete(title);
    }
    el.innerHTML = `<div class="tu-body">
      ${f ? `<label class="tu-scrub" title="Drag to move entries between layouts. Release to settle on the nearer view."><span>Brain</span><input type="range" min="0" max="100" step="1" data-scrub value="${f.id === 'brain' ? 0 : 100}" aria-label="Transition from Brain to ${other}"/><span>${other === 'data' ? 'Data' : 'Shapes'}</span></label>
        <div class="tu-swatches" aria-label="Colour palette">
        ${['spectrum', ...Object.keys(PALETTES)].map(p => `<button data-palette="${p}" title="${p}" aria-label="${p} palette" aria-pressed="${(opts.palette || 'spectrum') === p}" style="--swatch:${p === 'spectrum' ? '#ff7068,#ffc95a,#53eeb2,#71a3ff,#e18aff' : PALETTES[p].map(css).join(',')}"></button>`).join('')}
        </div><div class="tu-flags">${check('Links','data-toggle-links',galaxy.linksOn,'Neural links (L)')}${check('Words','data-toggle-words',galaxy.words.on,'Words on the map (W)')}${f.id === 'brain' ? (look.paths ? check('Fibres','data-flag="fibres"',opts.fibres !== false) : '') + (look.id === 'neural' ? check('Glass','data-flag="glass"',opts.glass === true,'Translucent brain surface') : '') : check('Counts','data-flag="counts"',opts.counts !== false)}</div>
        ${f.item.options ? line('Style', seg('style', f.item.options, look.id)) : ''}
        ${look.by ? row('Group by', pick('by', dims, opts.by?.[look.id] || look.by)) : ''}
        ${look.also ? row('Against', pick('also', dims, opts.also?.[look.id] || look.also)) : ''}
        ${look.axes ? row('Across', pick('sx', measures, opts.sx || look.axes[0])) + row('Up', pick('sy', measures, opts.sy || look.axes[1])) : ''}
        ${SORTABLE.has(look.id) ? line('Order', seg('sort', SORTS, opts.sort || '')) : ''}
        ${f.id === 'brain' ? '' : line('Depth', seg('dim', [[2, '2D'], [3, '3D']], galaxy.plan?.flat ? 2 : 3))}
        ${line('Colour', seg('colour', galaxy.spinal ? [['flow', 'Flow'], ...INKS] : INKS, galaxy.inkMode))}
        ${look.also ? '<button class="tu-link" data-swap>Swap axes</button>' : ''}` : ''}
      ${section('Filters')}
      ${filtered() ? '<button class="tu-link" data-all>Show everything</button>' : ''}
      ${show.only ? `<div class="tu-chips"><button data-only title="Take this away">${esc(show.only.label)} ×</button></div>` : ''}
      ${row('Topics', pick('topic', [['', chosen.length ? 'Add a topic' : 'All topics'], ...topics.filter((t) => !chosen.includes(t)).map((t) => [t.id, t.name])], ''))}
      ${chosen.length ? `<div class="tu-chips">${chosen.map((t) => `<button data-topic="${esc(t.id)}" title="Take this away">${esc(t.name)} ×</button>`).join('')}</div>` : ''}
      ${row('From', pick('source', [['', 'Every AI'], ['claude', 'Claude'], ['openai', 'ChatGPT'], ['gemini', 'Gemini'], ['you', 'You'], ['apps', 'Other apps']], show.source || ''))}
      ${tags.length ? row('Tag', pick('tag', [['', 'Any tag'], ...tags.map(([t, n]) => [t, `${t} (${n})`])], show.tag || '')) : ''}
      ${folders.length ? row('Folder', pick('folder', [['', 'Any folder'], ...folders.map((p) => [p, p.split(/[\\/]/).filter(Boolean).pop()])], show.folder || '')) : ''}
      ${line('Dates', seg('days', RANGES, show.from || show.to ? 'own' : show.days || ''))}
      <div class="tu-dates"><input type="date" class="field" data-date="from" aria-label="From" value="${show.from || ''}" max="${day(Date.now())}"/><i>to</i><input type="date" class="field" data-date="to" aria-label="To" value="${show.to || ''}"/></div>
      </details>${section('Appearance')}
      ${row('Particle size', range('grain', 0.5, 2, 0.05))}
      ${line('Detail', seg('density', [[0.4, 'Light'], [1, 'Normal'], [2, 'Dense']], tune.density))}
      ${row('Glow', range('glow', 0, 2, 0.05))}
      ${row('Connections', range('links', 0, 2, 0.05), 'How bright the lines between entries are')}
      ${row('Only strong ones', range('near', 0, 0.9, 0.05), 'Hide dotted connections weaker than this')}
      </details>${section('Motion')}
      ${galaxy.spinal ? line('Camera', seg('camera', [['level', 'Level'], ['free', 'Free'], ['spin', 'Spin']], tune.camera)) : line('Turning', seg('turn', [['off', 'Off'], ['gentle', 'Gentle'], ['full', 'Full']], tune.turn))}
      ${row('Speed', range('speed', 0.25, 2, 0.05))}
      <div class="tu-row"><span>Less motion</span><label class="switch"><input type="checkbox" data-calm ${calm ?? motion.matches ? 'checked' : ''} aria-label="Less motion"/><span></span></label></div>
      <div class="tu-row"><span>Names on the map</span><label class="switch"><input type="checkbox" data-names ${mapNames() ? 'checked' : ''} aria-label="Names on the map"/><span></span></label></div>
      </details>${section('Saved views')}
      ${setups.map((s, i) => `<div class="tu-saved"><button data-use="${i}">${esc(s.name)}</button><button class="ghost" data-drop="${i}" title="Delete this setup">${xIcon}</button></div>`).join('')}
      <form class="tu-save"><input class="field" maxlength="40" placeholder="Name this setup" aria-label="Name this setup"/><button class="pill">Save</button></form>
      <button class="tu-link" data-reset>Restore defaults</button></details></div>`;
    el.parentElement.scrollTop = at;
  }

  // ------------------------------------------------------------ using it
  const per = (name, v) => ({ [name]: { ...opts[name], [form().look.id]: v }, open: null });
  el.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    const d = b.dataset, group = b.closest('[data-seg]')?.dataset.seg;
    if (group === 'style') setFormLook(d.v);
    else if (d.palette) setOpts({ palette: d.palette });
    else if (d.flag) setOpts({ [d.flag]: b.getAttribute('aria-pressed') !== 'true' });
    else if ('swap' in d) {
      const { look } = form();
      setOpts({ ...per('by', opts.also?.[look.id] || look.also), ...per('also', opts.by?.[look.id] || look.by) });
    }
    else if (group === 'colour') {
      if (d.v === 'flow') setOpts({ flow: true });
      else setOpts(galaxy.spinal ? { flow: false, colour: d.v } : { colour: d.v });
    }
    else if (group === 'sort') setOpts({ sort: d.v || null });
    else if (group === 'dim') { const { open } = opts; setOpts({ ...per('dim', +d.v), open }); galaxy.home(); }
    else if (group === 'days') setShow({ days: +d.v || null, from: null, to: null });
    else if (group === 'density') { setTune({ density: +d.v }); render(); }
    else if (group === 'camera') { setTune({ camera: d.v }); if (galaxy.levelCamera) galaxy.home(); render(); }
    else if (group === 'turn') { setTune({ turn: d.v }); render(); }
    else if ('all' in d) { show = {}; setShow({}); }
    else if ('only' in d) setShow({ only: null });
    else if (d.topic) setShow({ topics: show.topics.filter((t) => t !== d.topic) });
    else if (d.use) use(setups[+d.use]);
    else if (d.drop) { const [gone] = setups.splice(+d.drop, 1); remember('nexus.setups', JSON.stringify(setups)); render(); toast(`Deleted "${gone.name}".`, { action: { label: 'Undo', run: () => { setups.splice(+d.drop, 0, gone); remember('nexus.setups', JSON.stringify(setups)); render(); } } }); }
    else if ('reset' in d) { opts = {}; tune = { ...TUNE }; calm = null; names = true; show = {}; galaxy.setOpts({ by: null, also: null, sx: null, sy: null, sort: null, dim: null, colour: null, palette: null, counts: true, fibres: true, glass: false, flow: true, spinalNames: false, open: null }); drawn(); keep(); setShow({}); galaxy.home(); }
  });
  el.addEventListener('input', e => {
    if (e.target.hasAttribute('data-scrub')) {
      const t = Number(e.target.value) / 100;
      galaxy.scrub(state.mode === 'brain' ? other : 'brain', state.mode === 'brain' ? 1 - t : t);
    }
    const r = e.target.dataset.range;
    if (r) setTune({ [r]: +e.target.value });
  });
  el.addEventListener('pointercancel', e => {
    if (e.target.hasAttribute('data-scrub')) { galaxy.endScrub(); render(); }
  });
  el.addEventListener('change', (e) => {
    const { pick: p, date } = e.target.dataset, v = e.target.value;
    if (e.target.hasAttribute('data-scrub')) {
      const destination = Number(v) < 50 ? 'brain' : other;
      galaxy.endScrub();
      if (destination !== state.mode) setMode(destination);
      else e.target.value = destination === 'brain' ? '0' : '100';
      return;
    }
    if (p === 'by' || p === 'also') setOpts(per(p, v));
    else if (p === 'sx' || p === 'sy') setOpts({ [p]: v });
    else if (p === 'topic') { if (v) setShow({ topics: [...(show.topics || []), v] }); }
    else if (p) setShow({ [p]: v || null });
    else if (date) setShow({ days: null, [date]: v || null });
    else if ('calm' in e.target.dataset) { calm = e.target.checked; drawn(); keep(); }
    else if ('names' in e.target.dataset) {
      if (galaxy.spinal) opts = { ...opts, spinalNames: e.target.checked };
      else names = e.target.checked;
      drawNames(); keep();
    }
  });
  el.addEventListener('submit', (e) => {
    e.preventDefault();
    const name = e.target.querySelector('input').value.trim();
    if (!name) return;
    const f = form(), one = { name, version: 2, mode: state.mode, look: f?.look.id, opts, tune, calm, names, show, kinds: state.kindMask, links: galaxy.linksOn, words: galaxy.words.on };
    const i = setups.findIndex((s) => s.name.toLowerCase() === name.toLowerCase());
    if (i < 0) setups.push(one); else setups[i] = one;
    remember('nexus.setups', JSON.stringify(setups));
    render();
    toast(`Saved "${name}".`);
  });
  function use(s) {
    // Older saved views showed the shell and names and used the selected data colours.
    opts = s.version === 2 ? { ...s.opts } : { glass: true, flow: false, spinalNames: s.names !== false, ...s.opts };
    tune = { ...TUNE, ...s.tune }; calm = s.calm ?? null; names = s.names !== false; show = { ...s.show };
    galaxy.setOpts({ by: null, also: null, sx: null, sy: null, sort: null, dim: null, colour: null, palette: null, counts: true, fibres: true, glass: false, flow: true, spinalNames: false, open: null, ...opts });
    drawn(); keep(); sift();
    if (s.links != null) toggleLinks(s.links);
    const target = savedView(s.mode, s.look);
    if (target.look) setFormLook(target.look, target.mode); else setMode(target.mode);
    if (s.words != null) toggleWords(s.words);
    onChange(s.kinds); render();
  }
  function open() { el.classList.remove('hidden'); render(); onToggle(true); }
  function close() { if (galaxy.scrubbing) galaxy.endScrub(); if (el.classList.contains('hidden')) return; el.classList.add('hidden'); onToggle(false); }

  motion.addEventListener('change', drawn);
  galaxy.setOpts(opts);
  drawn();
  return {
    render, open, close, isOpen: () => !el.classList.contains('hidden'), toggle: () => (el.classList.contains('hidden') ? open() : close()),
    setups: () => setups, use, setOpts, filtered,
    /** Draw only these entries, until taken away again. */
    only: (ids, label) => setShow({ only: { ids, label } }),
    clear: () => { show = {}; setShow({}); },
    dates: (start, end) => setShow({ days: null, from: start == null ? null : day(start), to: end == null ? null : day(end) }),
    /** Entries came, went or moved: read the filter again. */
    fresh: () => { const has = new Set(state.brain.clusters.map((c) => c.id)), left = show.topics?.filter((t) => has.has(t)); if (left && left.length < show.topics.length) { show.topics = left; sift(); } else if (show.folder) sift(); render(); },
    /** What the colours mean, where they aren't topics or kinds. */
    key: () => {
      if (galaxy.inkMode === 'flow') return '';
      const ink = inks({ opts, domain: { t0: 0, t1: 1 } });
      if (opts.colour === 'source') return [['claude', 'Claude'], ['openai', 'ChatGPT'], ['gemini', 'Gemini'], ['other', 'Other']].map(([source, t]) => `<i style="background:${css(ink({ source }))}"></i>${t}`).join('');
      if (opts.colour === 'age') return `Oldest <i class="ramp" style="background:linear-gradient(90deg,${[0, 0.5, 1].map(t => css(ink({ t }))).join(',')})"></i> Newest`;
      return '';
    },
  };
}
