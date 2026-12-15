// Which model and effort each AI uses, picked from the phone. With the PC in reach it's the same
// choice as in the chat box there (a subscription's live list, or the API key's); when an AI
// answers on this phone with its own key, it's that key's model.
import models from '../../src/models.js';
import { $, $$, esc, ICON, label, openSheet, toast } from './ui.js';
import { replica, OLD_PC } from './replica.js';
import { haptic } from './native.js';
import * as offline from './offline.js';

const EFFORT = { minimal: 'Minimal', low: 'Low', medium: 'Medium', high: 'High', xhigh: 'Extra', max: 'Max' };
const ai = () => replica.view.meta.ai?.providers || {};
let offers = {}; // what the PC last said is on offer
const onPhone = (p) => !!offline.phoneKey(p) && !(replica.online && ai()[p]?.ready);

/** { name, effort } of what answers for this AI right now. */
export function modelOf(p) {
  if (onPhone(p)) return { name: offline.phoneKey(p).model, effort: EFFORT[offline.phoneEffort(p)] || '' };
  const a = ai()[p];
  return a?.using || { name: a?.model || '', effort: '' };
}
/** "Opus 5.5, High effort" */
export const modelText = (p) => { const m = modelOf(p); return [m.name, m.effort && `${m.effort} effort`].filter(Boolean).join(', '); };

/** The button beside the AI chips. */
export function modelButton(p) {
  if (p === 'all') return `<button class="model-btn" data-model aria-label="Models"><span><b>Models</b><small>Each its own</small></span>${ICON.chevron}</button>`;
  const m = modelOf(p);
  if (!m.name) return '';
  return `<button class="model-btn" data-model aria-label="Model and effort: ${esc(modelText(p))}"><span><b>${esc(m.name)}</b><small>${m.effort ? `${esc(m.effort)} effort` : "Model"}</small></span>${ICON.chevron}</button>`;
}

const row = (on, attrs, name, hint) => `<button class="mp-row ${on ? 'on' : ''}" ${attrs} aria-pressed="${!!on}"><span><b>${esc(name)}</b>${hint ? `<small>${esc(hint)}</small>` : ''}</span>${ICON.check}</button>`;

/** Every AI with its model, to pick which one to change. */
function chooseAI() {
  const s = openSheet(`<div class="sheet-head"><b>Models</b><span>What each AI answers with</span></div>
    <div class="mp-list">${offline.available().filter((p) => p !== 'all').map((p) => `<button class="mp-row go" data-p="${p}"><i class="dot ${p}"></i><span><b>${esc(label(p))}</b><small>${esc(modelText(p))}</small></span>${ICON.chevron}</button>`).join('')}</div>`);
  $$('[data-p]', s.body).forEach((b) => b.addEventListener('click', () => { haptic.tap(); s.close(); openModels(b.dataset.p); }));
}

/** The sheet with one AI's models and effort levels. `onDone` runs after each change. */
export function openModels(p, onDone) {
  if (p === 'all') { chooseAI(); return; }
  const here = onPhone(p);
  if (!here && !replica.online) {
    toast(`${replica.kv.pc?.name || 'Your PC'} is away. You can change ${label(p)}’s model when it’s back.`);
    return;
  }
  let older = false;
  let o = here ? phoneOffer(p, null) : offers[p] || null;
  let error = '';
  let busy = false;
  const s = openSheet('<div class="mp"></div>', { cls: 'mp-sheet' });
  const box = $('.mp', s.body);

  function draw() {
    const head = `<div class="sheet-head"><b>${esc(label(p))}</b><span>${here ? 'Answering on this phone with your API key' : `${o?.plan ? `${esc(o.plan)}, through` : 'Through'} ${esc(replica.kv.pc?.name || 'your PC')}`}</span></div>`;
    if (!o) { box.innerHTML = `${head}<div class="empty-hint small"><p>${error ? esc(error) : 'Checking which models you can use…'}</p></div>`; return; }
    const top = s.body.scrollTop;
    const line = (m) => row(o.model === m.id, `data-m="${esc(m.id)}"`, m.name, m.hint);
    const old = o.models.filter((m) => m.older);
    const showOld = older || old.some((m) => m.id === o.model);
    const levels = ['', ...o.efforts].map((e) => `<button data-e="${e}" class="${o.effort === e ? 'on' : ''}">${e ? EFFORT[e] || e : 'Default'}</button>`).join('');
    box.innerHTML = `${head}
      ${o.efforts.length ? `<div class="mp-h">Effort</div><div class="seg mp-eff">${levels}</div>
        <p class="mp-p">${o.normal ? `Default is ${EFFORT[o.normal] || o.normal} for this model. ` : ''}Higher effort thinks longer. It’s better on hard questions, but slower and ${o.sub ? 'uses your plan faster' : 'costs more'}.</p>` : ''}
      <div class="mp-h">Model</div>
      <div class="mp-list">${o.sub ? row(!o.model, 'data-m=""', 'Default', o.plain ? `${o.plain}, picked by your plan` : 'Picked by your plan') : ''}${o.models.filter((m) => !m.older).map(line).join('')}${showOld ? old.map(line).join('') : ''}</div>
      ${old.length && !showOld ? `<button class="btn ghost mp-old" data-old>Older models (${old.length})</button>` : ''}
      ${error || o.error ? `<p class="mp-p">${esc(error || o.error)}</p>` : ''}`;
    s.body.scrollTop = top;
    $$('[data-m]', box).forEach((b) => b.addEventListener('click', () => pick({ model: b.dataset.m })));
    $$('[data-e]', box).forEach((b) => b.addEventListener('click', () => pick({ effort: b.dataset.e })));
    $('[data-old]', box)?.addEventListener('click', () => { older = true; draw(); });
  }

  async function pick(change) {
    if (busy) return;
    haptic.select();
    const was = o;
    const m = 'model' in change ? o.models.find((x) => x.id === change.model) : null;
    o = { ...o, ...change, ...(m ? { efforts: m.efforts, normal: m.normal, effort: m.efforts.includes(o.effort) ? o.effort : '' } : {}) };
    error = '';
    draw();
    busy = true;
    try {
      if (here) {
        if ('model' in change) await offline.setModel(p, change.model);
        await offline.setEffort(p, o.effort);
        replica.emit('phoneAI');
        replica.emit('change');
      } else {
        const r = await replica.rpc('ai:choose', { provider: p, ...change });
        o = offers[p] = r.providers[p];
        const a = ai()[p]; // shown at once; the PC's own copy follows with the next sync
        if (a) a.using = { name: o.name, effort: EFFORT[o.effort] || '' };
        replica.emit('change');
      }
      onDone?.();
    } catch (err) { o = was; error = why(err); haptic.warn(); }
    busy = false;
    draw();
  }

  draw();
  const list = here
    ? offline.modelsFor(p).then((got) => { o = phoneOffer(p, got); })
    : replica.rpc('ai:models').then((r) => { offers = r.providers; o = offers[p]; });
  list.catch((err) => { error = why(err); }).then(() => { if (!busy) draw(); });
}

function why(err) {
  if (OLD_PC.test(err.message)) return 'Restart Nexus on your PC to update it. Then you can change models from here.';
  return err.message === 'offline' ? 'The connection to your PC dropped.' : err.message;
}

/** The same shape as the PC's offer, for a key on this phone. */
function phoneOffer(p, list) {
  const k = offline.phoneKey(p);
  const all = (list || [{ id: k.model }]).map((m) => ({ id: m.id, name: m.name || m.id, hint: '', efforts: models.apiEfforts(p, m.id), normal: null }));
  if (!all.some((m) => m.id === k.model)) all.unshift({ id: k.model, name: k.model, hint: '', efforts: models.apiEfforts(p, k.model), normal: null });
  const on = all.find((m) => m.id === k.model);
  const effort = offline.phoneEffort(p);
  return { sub: false, models: all, model: k.model, efforts: on.efforts, normal: null, effort: on.efforts.includes(effort) ? effort : '' };
}
