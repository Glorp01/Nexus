// Fills a throwaway brain with sample data, for previewing the map and its modes.
// Usage: node scripts/seed-demo.js <brainDir>
'use strict';
const fs = require('fs');
const { BrainStore } = require('../src/store');

const dir = process.argv[2];
if (!dir) { console.error('usage: node scripts/seed-demo.js <brainDir>'); process.exit(1); }
fs.rmSync(dir, { recursive: true, force: true });
const store = new BrainStore(dir);

let seed = 7;
const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
const pick = (a) => a[Math.floor(rnd() * a.length)];
const providers = ['claude', 'openai', 'gemini'];
const DAY = 864e5;
const now = Date.now();

// cluster: [kinds to use, facts, active window in days ago (from, to)]
const topics = {
  'About me': [['preference', 'fact'], ['prefers short, direct answers', 'is studying computer science', 'likes dark, minimal UI design', 'codes mostly in JavaScript and Python', 'works best late at night'], [120, 0]],
  Projects: [['project', 'decision', 'dead_end', 'question'], ['Nexus stores memories as plain JSON files', 'the portfolio site moved to Astro', 'the Discord bot tracks study streaks', 'tried WebSockets for sync, too flaky on campus wifi', 'is the rover chassis strong enough for the 3S battery?'], [100, 2]],
  Plans: [['plan', 'question'], ['wants to ship Nexus v1 before winter break', 'plans a trip to Japan next summer', 'aims to run a half marathon in spring', 'when should internship applications go out?'], [70, 0]],
  Decisions: [['decision', 'dead_end'], ['chose Electron over Tauri for faster iteration', 'picked Postgres for the club app', 'dropped the paid course to self-study', 'tried Notion for notes, switched to Obsidian'], [110, 20]],
  Ideas: [['idea', 'question'], ['an app that maps conversations as constellations', 'a habit tracker driven by voice notes', 'a browser extension that summarises tabs nightly', 'could memories decay unless recalled?'], [90, 5]],
  Learning: [['question', 'fact', 'dead_end'], ['how does BM25 ranking weigh rare words?', 'learning Three.js shaders', 'reviewing linear algebra for ML', 'gave up on the Rust book halfway, too slow for now'], [120, 30]],
  'Reference notes': [['reference', 'fact'], ['Gemini Takeout exports activity as JSON', 'ChatGPT exports chats as a node tree', 'Electron safeStorage uses DPAPI on Windows', 'MCP servers speak JSON-RPC over stdio'], [80, 10]],
  People: [['person'], ['Sam leads the robotics club', 'mom\'s birthday is in March', 'Priya is a study partner for algorithms'], [60, 15]],
};

for (const [cluster, [kinds, facts, [from, to]]] of Object.entries(topics)) {
  const c = store.ensureCluster(cluster);
  const when = () => now - (to + rnd() * (from - to)) * DAY;
  const chats = [];
  const nChats = 2 + Math.floor(rnd() * 4);
  for (let i = 0; i < nChats; i++) {
    const p = pick(providers);
    const t = when();
    const chat = store.createChat({ title: `${cluster} chat ${i + 1}`, source: p, provider: p, createdAt: t });
    store.setMessages(chat.id, [
      { id: `m${i}a`, role: 'user', content: `Let's talk about ${cluster.toLowerCase()}.`, at: t },
      { id: `m${i}b`, role: 'assistant', content: `Sure — here's what I know about your ${cluster.toLowerCase()}.`, at: t + 1000, provider: p },
    ]);
    store.updateChat(chat.id, { clusterId: c.id, summary: `A conversation about ${cluster.toLowerCase()}: ${pick(facts)}.`, distill: 'done', updatedAt: t, createdAt: t });
    chats.push(chat);
  }
  const n = 14 + Math.floor(rnd() * 34);
  for (let i = 0; i < n; i++) {
    const src = pick(chats);
    const m = store.addMemory({ text: `Alex ${pick(facts)} (${i})`, clusterId: c.id, kind: pick(kinds), importance: 1 + Math.floor(rnd() * 5), sources: [src.id], origin: src.provider });
    m.createdAt = m.updatedAt = Math.max(src.createdAt, when());
  }
}
const notes = store.ensureCluster('Notes');
const n1 = store.addNote({ title: 'Rover build checklist', body: '## Next\n1. Wire the motor driver\n2. Write the PWM test script\n3. Ask Sam about the chassis CAD', clusterId: store.ensureCluster('Projects').id });
n1.createdAt = now - 12 * DAY;
const n2 = store.addNote({ title: 'How I like answers', body: 'Short and direct. Use bullet points for steps. Skip the pep talk.', clusterId: store.ensureCluster('About me').id, pinned: true });
n2.createdAt = now - 40 * DAY;
const n3 = store.addNote({ title: 'Email Sam about the rover', body: 'Ask for the chassis CAD file and the club meeting time.', clusterId: notes.id, remindAt: now + 26 * 3600e3 });
n3.createdAt = now - 2 * DAY;

if (store.addSeed) {
  const someMems = store.memories.slice(0, 40);
  const ids = (k) => someMems.filter((_, i) => i % k === 0).slice(0, 4).map((m) => m.id);
  store.addSeed({ text: 'Let memories fade unless an AI recalls them', why: 'You keep asking whether memories should decay, and your recall counts already exist.', firstStep: 'Rank memories by recalls and hide the bottom 20% for a week.', sources: ids(3) });
  store.addSeed({ text: 'Sync over plain files instead of sockets', why: 'WebSockets were a dead end on campus wifi; your store is already plain JSON.', firstStep: 'Point Syncthing at the brain folder between two machines.', sources: ids(5), status: 'testing' });
  store.addSeed({ text: 'Voice notes straight into the record', why: 'A voice-driven habit tracker is an idea you return to.', firstStep: 'Transcribe one week of voice memos into notes.', sources: ids(7), status: 'held' });
  store.addSeed({ text: 'Use Postgres for Nexus too', why: 'It worked for the club app.', firstStep: 'Prototype the store on Postgres.', sources: ids(4), status: 'dead_end' });
  store.addSeed({ text: 'A weekly digest written from the strata', why: 'Your greeting already counts new memories; a digest would close the loop.', firstStep: 'Summarise last week\'s layer every Monday.', sources: ids(6) });
}
store.meta.lastSeenAt = now - 3 * DAY;
store.save();
console.log(`seeded ${store.memories.length} memories, ${store.chats.length} chats, ${store.notes.length} notes, ${(store.seeds || []).length} seeds in ${dir}`);
