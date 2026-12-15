// Choosing the model and effort for each AI: the line above the chat box with its menu, and the
// same choices in Settings. What is on offer comes from the signed-in tool (subscription) or the
// company's model list (API key); a model without effort levels simply shows no effort setting.

const EFFORT = { minimal: 'Minimal', low: 'Low', medium: 'Medium', high: 'High', xhigh: 'Extra', max: 'Max' };
const AIS = ['claude', 'openai', 'gemini'];

export function createModelPicker({ api, state, esc, label, loadModels, applied, openSettings }) {
  const bar = document.getElementById('model-bar');
  const menu = document.getElementById('model-menu');
  let open = null; // the AI whose choices the menu shows, or 'all'
  let older = false;

  /** What one AI can use right now, and what is picked. */
  function offer(p) {
    const P = state.settings.providers[p];
    const sub = P.mode === 'subscription';
    const st = P.cli.status;
    const got = sub ? st?.models : state.models[p];
    const models = (Array.isArray(got) ? got : []).map((m) => ({ hint: '', efforts: [], ...m }));
    const model = sub ? P.subModel : P.model;
    const plain = sub ? st?.plain : null;
    let on = models.find((m) => m.id === model);
    if (!on && model) on = { id: model, name: model, efforts: sub ? [] : P.efforts, gone: sub && models.length > 0 };
    const of = model ? on : plain;
    return { sub, models, plain, model, on, efforts: of?.efforts || [], normal: of?.normal || null, effort: sub ? P.subEffort : P.effort, loading: sub ? !st : P.hasKey && !got, error: sub ? null : got?.error };
  }
  const effortName = (e) => EFFORT[e] || e;
  const nameOf = (o) => (o.model ? o.on.name : o.plain?.name || 'Default model');
  const effortOf = (o) => (o.effort && o.efforts.includes(o.effort) ? effortName(o.effort) : '');
  /** "Opus 5.5, High effort" */
  function text(p) {
    const o = offer(p);
    const e = effortOf(o);
    return `${nameOf(o)}${e ? `, ${e} effort` : ''}`;
  }

  async function choose(p, patch) {
    const sub = state.settings.providers[p].mode === 'subscription';
    const out = {};
    if ('model' in patch) out[sub ? 'subModels' : 'models'] = { [p]: patch.model };
    if ('effort' in patch) out[sub ? 'subEfforts' : 'efforts'] = { [p]: patch.effort };
    state.settings = await api.updateSettings(out);
    applied();
  }

  // ---- shared pieces
  const effortRow = (p, o) => (o.efforts.length ? `<div class="mp-eff" role="group" aria-label="Effort">${['', ...o.efforts].map((e) => `<button type="button" data-effort="${e}" data-ai="${p}" class="${(o.effort || '') === e ? 'on' : ''}" aria-pressed="${(o.effort || '') === e}">${e ? effortName(e) : 'Default'}</button>`).join('')}</div>` : '');
  const effortNote = (o) => `${o.normal ? `Default is ${effortName(o.normal)} for this model. ` : ''}Higher effort thinks longer: better on hard questions, but slower and ${o.sub ? 'it uses up your plan faster' : 'it costs more'}.`;

  // ---- the line above the chat box
  function draw() {
    const p = state.provider;
    const ready = p === 'all' ? AIS.some((x) => state.settings.providers[x].ready) : state.settings.providers[p]?.ready;
    bar.classList.toggle('hidden', !ready);
    if (p === 'all') bar.innerHTML = '<b>Each AI uses its own model</b>';
    else if (ready) {
      const o = offer(p);
      const e = effortOf(o);
      bar.innerHTML = `<b>${esc(nameOf(o))}</b>${e ? `<span>${e} effort</span>` : ''}`;
    }
    bar.insertAdjacentHTML('beforeend', '<svg viewBox="0 0 24 24" width="11" height="11" fill="none" stroke="currentColor" stroke-width="2"><path d="M6 9l6 6 6-6"/></svg>');
    bar.title = p === 'all' ? 'See or change the model each AI uses' : `Choose ${label(p)}'s model and effort`;
    if (open) { if (!ready) close(); else { if (open !== 'all' && p !== 'all' && open !== p) open = p; drawMenu(); } }
  }

  const row = (on, attrs, name, hint, extra = '') => `<button type="button" class="mp-row ${on ? 'on' : ''}" ${attrs} aria-pressed="${on}"><i></i><span><b>${esc(name)}</b>${hint ? `<small>${esc(hint)}</small>` : ''}</span>${extra}</button>`;
  function drawMenu() {
    const at = menu.querySelector('.mp-list')?.scrollTop || 0;
    if (open === 'all') {
      menu.innerHTML = `<div class="mp-h"><b>Model for each AI</b></div><div class="mp-list">${AIS.map((p) => {
        const P = state.settings.providers[p];
        return `<button type="button" class="mp-row" data-go="${p}"><span class="dot ${p}"></span><span><b>${label(p)}</b><small>${esc(P.ready ? text(p) : 'Not set up')}</small></span></button>`;
      }).join('')}</div>`;
      return;
    }
    const p = open;
    const o = offer(p);
    const newer = o.models.filter((m) => !m.older);
    const old = o.models.filter((m) => m.older);
    const line = (m) => row(o.model === m.id, `data-model="${esc(m.id)}"`, m.name, m.hint);
    const showOld = older || old.some((m) => m.id === o.model);
    menu.innerHTML = `<div class="mp-h">${state.provider === 'all' ? '<button type="button" class="mp-back" data-go="all" title="All AIs">‹</button>' : ''}<span class="dot ${p}"></span><b>${label(p)}</b><small>${esc(o.sub ? state.settings.providers[p].cli.status?.plan || state.settings.providers[p].cli.tool : 'API key')}</small></div>
      <div class="mp-list">${o.sub ? row(!o.model, 'data-model=""', 'Default', o.plain?.name ? `${o.plain.name}, picked by your plan` : 'Picked by your plan') : ''}
        ${o.on && !o.models.some((m) => m.id === o.model) ? row(true, `data-model="${esc(o.model)}"`, o.on.name, o.on.gone ? 'Not in your plan’s list any more' : '') : ''}
        ${newer.map(line).join('')}${showOld ? old.map(line).join('') : ''}
        ${old.length && !showOld ? `<button type="button" class="mp-more" data-older>Older models (${old.length})</button>` : ''}
        ${o.loading ? '<p>Checking which models you can use…</p>' : o.error ? `<p>${esc(o.error)}</p>` : ''}</div>
      ${o.efforts.length ? `<div class="mp-foot"><div class="mp-lb">Effort</div>${effortRow(p, o)}<p>${esc(effortNote(o))}</p></div>` : ''}`;
    menu.querySelector('.mp-list').scrollTop = at;
  }

  function show(p) {
    open = p;
    older = false;
    menu.classList.remove('hidden');
    bar.setAttribute('aria-expanded', 'true');
    for (const x of p === 'all' ? AIS : [p]) {
      const P = state.settings.providers[x];
      if (P.mode !== 'subscription' && P.hasKey && !Array.isArray(state.models[x])) loadModels(x).then(() => { draw(); });
    }
    drawMenu();
  }
  function close() {
    open = null;
    menu.classList.add('hidden');
    bar.setAttribute('aria-expanded', 'false');
  }

  bar.addEventListener('click', () => { if (open) close(); else show(state.provider); });
  menu.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.go) { if (b.dataset.go !== 'all' && !state.settings.providers[b.dataset.go].ready) { close(); openSettings('providers'); } else show(b.dataset.go); }
    else if ('older' in b.dataset) { older = true; drawMenu(); }
    else if ('model' in b.dataset) choose(open, { model: b.dataset.model });
    else if ('effort' in b.dataset) choose(open, { effort: b.dataset.effort });
  });
  // pressed anywhere else, or Escape: the menu goes away
  document.addEventListener('pointerdown', (e) => { if (open && !menu.contains(e.target) && !bar.contains(e.target)) close(); }, true);
  window.addEventListener('keydown', (e) => { if (open && e.key === 'Escape') { e.stopImmediatePropagation(); e.preventDefault(); close(); bar.focus(); } }, true);

  // ---- Settings: the same choices on each AI's card
  function options(p, current, plainLabel) {
    const o = offer(p);
    const opt = (m) => `<option value="${esc(m.id)}" ${m.id === current ? 'selected' : ''}>${esc(m.name)}</option>`;
    const old = o.models.filter((m) => m.older);
    return `${plainLabel ? `<option value="" ${current ? '' : 'selected'}>${esc(plainLabel)}</option>` : ''}${current && !o.models.some((m) => m.id === current) ? opt({ id: current, name: current }) : ''}${o.models.filter((m) => !m.older).map(opt).join('')}${old.length ? `<optgroup label="Older models">${old.map(opt).join('')}</optgroup>` : ''}`;
  }
  function settingsRows(p) {
    const o = offer(p);
    const field = o.models.length
      ? `<select class="field" data-pick-model="${p}">${options(p, o.model, o.sub ? `Default${o.plain?.name ? ` (${o.plain.name})` : ''}` : '')}</select>`
      : `<input class="field" data-pick-model="${p}" value="${esc(o.model)}" placeholder="${o.sub ? 'Default (or type a model name)' : 'model id'}" />`;
    return `<div class="row"><span class="mp-k">Model</span>${field}</div>
      ${o.efforts.length ? `<div class="row"><span class="mp-k">Effort</span>${effortRow(p, o)}</div><div class="hint">${esc(effortNote(o))}</div>` : ''}`;
  }
  function wireSettings(body) {
    for (const el of body.querySelectorAll('[data-pick-model]')) el.onchange = () => choose(el.dataset.pickModel, { model: el.value.trim() });
    for (const el of body.querySelectorAll('.mp-eff button')) el.onclick = () => choose(el.dataset.ai, { effort: el.dataset.effort });
  }

  return { draw, text, options, settingsRows, wireSettings, close };
}
