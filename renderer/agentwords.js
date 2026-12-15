// How the Agents screen says things: shared by the desktop window and the phone app, so both
// describe a task, its steps and its map the same way. `label` turns an AI's id into its name.
export const AI = { claude: '#e76624', openai: '#00a888', gemini: '#338ced' };
export const TONE = { memory: '#b48cf2', read: '#6fb1f5', edit: '#7fc79a', command: '#e4e4e1', web: '#e9b949', quiet: '#8f8f8b', bad: '#d48686' };
export const ACCESS = {
  folder: [
    ['commands', 'Ask before commands', 'Edits files in the folder, asks before running anything'],
    ['all', 'Ask before everything', 'Checks with you before each change'],
    ['look', 'Look only', 'Reads and reports, changes nothing'],
  ],
  nexus: [
    ['commands', 'Save by itself', 'Writes notes and memories as it goes'],
    ['all', 'Ask before saving', 'Checks with you before each note or memory'],
    ['look', 'Look only', 'Reads and reports, saves nothing'],
  ],
};
export const NEXUS_DOES = {
  search_memory: ['Searched your memories', 'Searching your memories'], search_notes: ['Searched your notes', 'Searching your notes'],
  read_note: ['Read a note', 'Reading a note'], get_profile: ['Read your profile', 'Reading your profile'],
  recent_conversations: ['Looked at recent chats', 'Looking at recent chats'], get_conversation: ['Read a chat', 'Reading a chat'],
  remember: ['Saved a memory', 'Saving a memory'], create_note: ['Wrote a note', 'Writing a note'],
  append_to_note: ['Added to a note', 'Adding to a note'], save_conversation: ['Saved a summary', 'Saving a summary'],
};
export const OUTSIDE = /^(cc|cx):/; // ids of tasks that were started outside Nexus

export const accessName = (r) => ACCESS[r.nexusOnly ? 'nexus' : 'folder'].find((a) => a[0] === r.access)?.[1] || '';
export const base = (p) => String(p || '').split(/[\\/]/).filter(Boolean).pop() || String(p || '');
export const lastTwo = (p) => String(p || '').split(/[\\/]/).filter(Boolean).slice(-2).join('\\');
export const clock = (ms) => {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor(s / 60) % 60;
  return `${h ? `${h}:${String(m).padStart(2, '0')}` : m}:${String(s % 60).padStart(2, '0')}`;
};
export const plural = (n, one) => `${n} ${one}${n === 1 ? '' : 's'}`;
export const spent = (r) => r.spent + (r.since ? Date.now() - r.since : 0);
export const busy = (r) => r.status === 'working' || r.status === 'asking';
export const entryText = (e) => (e.type === 'note' ? e.title || 'Untitled note' : e.type === 'chat' ? e.title || 'Chat' : e.text);

/** What an agent is doing this second. */
export function nowLine(n) {
  if (!n) return 'Starting';
  const f = base(n.paths?.[0]);
  if (n.kind === 'read') return f && f !== '.' ? `Reading ${f}` : 'Looking through the project';
  if (n.kind === 'edit') return `Editing ${f || 'a file'}`;
  if (n.kind === 'command') return `Running ${n.command || 'a command'}`;
  if (n.kind === 'nexus') return NEXUS_DOES[n.tool]?.[1] || 'Using your brain';
  if (n.kind === 'search-web' || n.kind === 'fetch-web') return 'Looking on the web';
  return n.text || 'Thinking';
}
/** What it asks your OK for. */
export function askLine(a) {
  const outside = a.outside ? ', outside its folder' : '';
  if (a.kind === 'command') return 'wants to run a command';
  if (a.kind === 'edit') return `wants to change ${a.paths.length === 1 ? base(a.paths[0]) : plural(a.paths.length, 'file')}${outside}`;
  if (a.kind === 'read') return `wants to read ${a.paths.length ? base(a.paths[0]) : 'something'}${outside}`;
  if (a.kind === 'nexus') return { remember: 'wants to save a memory', create_note: 'wants to write a note', append_to_note: 'wants to add to a note', save_conversation: 'wants to save a summary' }[a.tool] || 'wants to use your brain';
  if (a.kind === 'fetch-web') return 'wants to open a web page';
  return `wants to use ${a.tool || 'a tool'}`;
}
/** The "for this task" answer to a question, naming what it would cover. */
export const alsoLine = (q) => (q.kind === 'command' ? (q.covers ? `Allow “${q.covers}” for this task` : 'Allow this exact command for this task') : 'Allow for this task');
/** A finished task in a few words. */
export function endedLine(r) {
  if (r.status === 'failed') return r.error || 'Did not finish';
  if (r.status === 'stopped') return 'Stopped';
  return [r.changed && `${plural(r.changed, 'file')} changed`, r.saved && `${r.saved} saved to your brain`].filter(Boolean).join(', ') || 'Done';
}
/** A tool's input, as lines a person can read. */
export function readable(input) {
  try { return Object.entries(JSON.parse(input)).filter(([, v]) => v != null && v !== '').map(([k, v]) => `${k.replace(/_/g, ' ')}: ${typeof v === 'string' ? v : JSON.stringify(v)}`).join('\n'); } catch { return input || ''; }
}

/** Steps as shown: looks at files that follow each other become one line. */
export function grouped(steps) {
  const out = [];
  for (const s of steps) {
    const last = out[out.length - 1];
    if (s.kind !== 'read' || s.refused) out.push(s);
    else if (last?.group) last.group.push(s);
    else out.push({ id: `g-${s.id}`, kind: 'reads', at: s.at, group: [s] });
  }
  return out;
}

/** Everything the map of a task shows (agentmap.js). `entry` finds a memory, note or chat by id. */
export function mapData(run, { entry, entryColor, label }) {
  const live = run.steps.filter((s) => s.status === 'running');
  const hot = new Set(live.flatMap((s) => s.paths || []).map((p) => base(p).toLowerCase()));
  const F = Object.entries(run.files).sort((a, b) => b[1].at - a[1].at);
  const file = (edit) => F.filter(([, f]) => (f.how !== 'read') === edit).map(([p, f]) => ({ key: `f:${p}`, file: p, label: base(p), at: f.at, live: hot.has(base(p).toLowerCase()) }));
  const mems = [
    ...run.saved.map((s) => ({ key: `s:${s.id}`, entry: s.id, label: entry(s.id) ? entryText(entry(s.id)) : s.text, at: s.at, color: TONE.edit })),
    ...run.used.filter(entry).map((id) => ({ key: `m:${id}`, entry: id, label: entryText(entry(id)), at: 0, color: entryColor(entry(id)) })),
  ];
  const cmds = run.steps.filter((s) => s.kind === 'command' && !s.refused).reverse()
    .map((s, i) => ({ key: `c:${s.id || i}`, label: s.command || '', at: s.at, live: s.status === 'running', color: s.status === 'failed' ? TONE.bad : undefined }));
  const on = busy(run) || run.working;
  const now = live[live.length - 1];
  const uses = (...k) => on && live.some((s) => k.includes(s.kind));
  return {
    id: run.id,
    center: {
      label: label(run.provider), color: AI[run.provider],
      sub: run.status === 'asking' ? 'Waiting for you' : on ? (now ? nowLine(now) : 'Thinking') : { done: 'Finished', failed: 'Did not finish', stopped: 'Stopped' }[run.status] || 'Idle',
    },
    hubs: [
      { key: 'mem', label: 'Memories', color: TONE.memory, items: mems, live: uses('nexus') },
      { key: 'read', label: 'Files read', color: TONE.read, items: file(false), live: uses('read') },
      { key: 'edit', label: 'Files changed', color: TONE.edit, items: file(true), live: uses('edit') },
      { key: 'cmd', label: 'Commands', color: TONE.command, items: cmds, live: uses('command') },
    ],
  };
}
