// The short tour after sign-up (and from the search box: "Take the tour"): one lit spot at a time.
const STEPS = [
  ['#stage', 'This is your brain', 'Every memory, chat and note is a dot, grouped by topic. Click one to read it, drag to move around and scroll to zoom. The buttons along the top draw the same entries in other ways.'],
  ['[data-rib="graph"]', 'Open your Brief', 'See decisions, questions and plans from the entries on the map. Select one to read it, or press V to change the view and filter by topic or date.'],
  ['[data-rib="explore"]', 'Explore it as pages', 'An overview, cards you can filter, a day-by-day journal and where each memory came from. Tidy up finds memories that repeat or disagree. Press E to open it.'],
  ['#pages', 'Everything in a list', 'Your notes, memories, chats and topics. Ctrl+K searches all of it from anywhere.', 'pages'],
  ['#assistant', 'Ask any of your AIs', 'Claude, ChatGPT and Gemini all answer from this one brain, and what you tell one, the others know.', 'assist'],
  ['#settings-btn', 'Connect and protect', 'Settings is where you connect your AIs. A copy of your brain is saved on this PC every day, and under Backup you can have it copied to your drive too.'],
];

export function startTour({ prepare, done }) {
  if (document.querySelector('#tour')) return;
  const el = document.createElement('div');
  el.id = 'tour';
  el.setAttribute('role', 'dialog');
  el.setAttribute('aria-modal', 'true');
  el.setAttribute('aria-label', 'Tour of Nexus');
  el.innerHTML = '<div class="hole"></div><div class="say" aria-live="polite"></div>';
  document.body.appendChild(el);
  const [hole, say] = el.children;
  let i = 0;
  const end = () => { window.removeEventListener('keydown', keys, true); window.removeEventListener('resize', place); el.remove(); done?.(); };
  const go = (n) => { if (n >= STEPS.length) return end(); i = Math.max(0, n); show(); };
  function keys(e) {
    e.stopPropagation(); // the app's own shortcuts wait until the tour is over
    if (e.key === 'Escape') { e.preventDefault(); end(); }
    else if (e.key === 'ArrowRight') go(i + 1);
    else if (e.key === 'ArrowLeft') go(i - 1);
    else if (e.key === 'Tab') { e.preventDefault(); const b = [...say.querySelectorAll('button')]; b[(b.indexOf(document.activeElement) + (e.shiftKey ? b.length - 1 : 1)) % b.length].focus(); }
  }
  function place() {
    const r = document.querySelector(STEPS[i][0]).getBoundingClientRect();
    const pad = r.width < 60 ? 5 : -4;
    Object.assign(hole.style, { left: `${r.left - pad}px`, top: `${r.top - pad}px`, width: `${r.width + pad * 2}px`, height: `${r.height + pad * 2}px` });
    const w = 320, h = say.offsetHeight;
    const big = r.width > 700;
    const x = big ? r.left + (r.width - w) / 2 : r.right + 18 + w < innerWidth ? r.right + 18 : r.left - w - 18;
    const y = big ? r.top + (r.height - h) / 2 : r.height > 300 ? r.top + 60 : r.top - 10;
    say.style.left = `${Math.max(12, Math.min(innerWidth - w - 12, x))}px`;
    say.style.top = `${Math.max(12, Math.min(innerHeight - h - 12, y))}px`;
  }
  function show() {
    const [, title, text, need] = STEPS[i];
    if (need) prepare(need);
    const last = i === STEPS.length - 1;
    say.innerHTML = `<h2>${title}</h2><p>${text}</p><div class="ft"><span>${i + 1} of ${STEPS.length}</span>${last ? '' : '<button class="pill" data-end>Skip</button>'}${i ? '<button class="pill" data-back>Back</button>' : ''}<button class="pill primary" data-next>${last ? 'Done' : 'Next'}</button></div>`;
    place();
    say.querySelector('[data-next]').focus();
  }
  say.addEventListener('click', (e) => { const d = e.target.closest('button')?.dataset; if (!d) return; if ('end' in d) end(); else if ('back' in d) go(i - 1); else go(i + 1); });
  window.addEventListener('keydown', keys, true);
  window.addEventListener('resize', place);
  show();
}
