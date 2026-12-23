// Fills a throwaway brain with a made-up person's data, for previewing the app and taking screenshots.
// It holds a few planted duplicates, contradictions and out-of-date plans for Tidy up to find.
// Usage: node scripts/seed-demo.js <brainDir> [--big]   (--big: about 1,200 entries)
'use strict';
const fs = require('fs');
const path = require('path');
const { BrainStore } = require('../src/store');

const dir = process.argv[2];
const big = process.argv.includes('--big');
if (!dir) { console.error('usage: node scripts/seed-demo.js <brainDir> [--big]'); process.exit(1); }
if (fs.existsSync(dir) && fs.readdirSync(dir).length && !fs.existsSync(path.join(dir, 'brain.json'))) { console.error(`${dir} isn't a brain folder, so it was left alone.`); process.exit(1); }
fs.rmSync(dir, { recursive: true, force: true });
const store = new BrainStore(dir);

let seed = 7;
const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
const pick = (a) => a[Math.floor(rnd() * a.length)];
const DAY = 864e5;
const now = Date.now();
const K = { f: 'fact', p: 'preference', d: 'decision', l: 'plan', q: 'question', x: 'dead_end', i: 'idea', j: 'project', h: 'person' };

// topic: { days: [oldest, newest], chats: ["title | summary"], mems: ["kind text"] }
const topics = {
  'About me': { days: [150, 1], chats: [
    'How I like to work | Talked through working hours, focus and how answers should read.',
    'Setting up my desk | Compared monitor arms and lights for a small room.',
    'Fixing my sleep schedule | A slow plan to get back to a normal bedtime.'],
  mems: ['p Prefers short, direct answers with the reason after', 'p Likes short, direct answers without a pep talk', 'f Studies computer science, second year', 'p Likes dark, minimal interfaces with one accent colour', 'f Codes mostly in TypeScript and Python', 'p Does deep work between 9 pm and midnight', 'f Lives ten minutes from campus and cycles in', 'f Is allergic to peanuts', 'p Drinks coffee only before noon', 'f Speaks English and some Spanish', 'f Uses a 27 inch monitor and a split keyboard', 'p Wants code samples before theory'] },
  Projects: { days: [130, 0], chats: [
    'Rover motor driver keeps cutting out | Traced the resets to a sagging battery line and added a capacitor.',
    'Portfolio site rebuild | Moved the site to Astro and cut the page weight in half.',
    'Study streak bot | Planned a Discord bot that tracks daily study streaks.',
    'Sync that survives campus wifi | Sockets dropped constantly, so sync now runs over plain files.',
    'Rover camera mount | Sketched a printed bracket that keeps the camera level.',
    'Naming the club app | Listed names and settled on Muster.'],
  mems: ['j Rover uses two geared motors and a 3S battery', 'd Portfolio site moved from Next.js to Astro for speed', 'j Study streak bot runs on a Raspberry Pi in the kitchen', 'x WebSocket sync was dropped because campus wifi kept cutting it', 'q Is the rover chassis strong enough for the bigger battery?', 'j Club app is called Muster and handles sign-ups', 'f Rover motor driver resets when the battery sags below 10 volts', 'd Added a 1000 µF capacitor across the motor supply', 'j Portfolio has six case studies, each under 400 words', 'i A rover that maps the hallway by itself', 'q Should the streak bot post in a thread or the main channel?', 'x Printed gears in PLA stripped within a day', 'f Rover camera streams at 15 frames a second', 'f Muster has 64 weekly users', 'f Muster has 140 weekly users', 'd Muster stores data in Postgres', 'j Rover firmware lives in one repository with the dashboard', 'i Let people vote on meeting times inside Muster'] },
  Plans: { days: [170, 0], chats: [
    'Two weeks in Japan | Drafted a route through Tokyo, Kyoto and Hiroshima with a rail pass.',
    'Half marathon training | Built a twelve week plan around three runs a week.',
    'Summer internship list | Ranked fifteen companies and noted when each opens.',
    'Moving out next year | Compared shared flats near campus.'],
  mems: ['l Wants to visit Japan next summer for two weeks', 'l Plans a two week trip to Japan next summer', 'l Aims to run a half marathon in spring', 'l Will apply for summer internships in October', 'l Finish the rover before the October club demo', 'q When do internship applications open?', 'l Save 2000 for the Japan trip', 'd Kyoto gets four nights, Hiroshima two', 'l Get a driving licence next month', 'q Is a rail pass worth it for three cities?', 'l Move into a shared flat after exams', 'l Run three times a week, long run on Sunday', 'i Cycle around Lake Biwa for a day', 'l Book flights by the end of January'] },
  Learning: { days: [140, 2], chats: [
    'Dynamic programming that finally clicked | Worked from the recursion tree down to a table.',
    'How attention works in transformers | Built the idea up from weighted averages.',
    'Spanish past tenses | Practised when to use each past tense with stories.',
    'Reading research papers faster | A three pass method: skim, figures, then details.',
    'Control theory for the rover | Tuned a PID loop by hand and logged the overshoot.'],
  mems: ['f Learns best by building something small first', 'f Finds graph algorithms easy and dynamic programming hard', 'f Reads papers in three passes: skim, figures, details', 'x Flashcards for algorithms did not stick', 'd Dropped the paid systems course to self-study', 'f Finished the first eight weeks of the machine learning course', 'q Why does the PID loop overshoot only on carpet?', 'f Practises Spanish with short stories', 'i Teach one concept a week to the study group', 'l Finish the operating systems book by March', 'f Attention is a weighted average over values', 'p Prefers worked examples over proofs', 'q What is the simplest useful compiler to write?', 'f Keeps a list of mistakes from every problem set'] },
  Decisions: { days: [160, 6], chats: [
    'Electron or Tauri | Weighed bundle size against how quickly features ship.',
    'Which database for the club app | Chose Postgres because the queries are relational.',
    'Picking a notes app | Tried three and settled on plain Markdown files.'],
  mems: ['d Chose Electron over Tauri to ship faster', 'd Picked Postgres for relational queries', 'd Keeps notes as plain Markdown files', 'x Notion was too slow for daily notes', 'd Uses Notion for daily notes', 'd Never deploys on a Friday', 'd Buys used electronics where possible', 'd Reviews every decision after 30 days', 'x Tried a second monitor, went back to one', 'd Says no to group projects without a written plan', 'q Is it time to drop the old laptop?'] },
  Ideas: { days: [120, 0], chats: [
    'A lamp that shows my focus | Mapped focus sessions to a slow colour change.',
    'App for borrowing tools on campus | Sketched how lending and returns would work.',
    'Turning lecture audio into questions | Outlined a pipeline from recording to quiz.'],
  mems: ['i A desk lamp that shifts colour as focus fades', 'i A campus library for tools instead of books', 'i Turn lecture recordings into quiz questions', 'i A weekly letter to my future self', 'i Voice notes that file themselves by topic', 'q Would students pay to borrow a drill?', 'i A map of every place I have studied', 'x Tried building a browser extension for citations, nobody used it', 'i Plant sensor that texts when the soil is dry', 'i Print the best note of each month as a postcard'] },
  'Reference notes': { days: [150, 3], chats: [
    'Git commands I always forget | Collected the handful worth keeping.',
    'Best settings for printing PETG | Settled on 240 degrees and a slower first layer.',
    'Cooking for one, cheaply | Seven meals from the same ten ingredients.'],
  mems: ['f PETG prints best at 240 degrees with a slow first layer', 'f The makerspace is open until 10 pm on weekdays', 'f The makerspace closes at 8 pm on weekdays', 'f Library study rooms are booked two days ahead', 'f The lab Wi-Fi blocks port 22', 'f Student discount works on the rail site', 'f The good soldering iron is in drawer three', 'f Rice cooker ratio is one to 1.2', 'f Tyre pressure for the bike is 80 psi', 'f The printer needs the bed cleaned after every PLA print'] },
  People: { days: [140, 4], chats: [
    'Birthday ideas for mom | Narrowed it to a cooking class for two.',
    'Asking a professor for a reference | Drafted a short, specific email.',
    'Study group that actually meets | Fixed a time and rotated who teaches.'],
  mems: ['h Sam leads the robotics club', 'h Priya is the study partner for algorithms', 'h Mom has a birthday in March and likes cooking classes', 'h Professor Lindqvist supervises the robotics lab', 'h Theo is the flatmate and works nights', 'h Sam runs the robotics club and has the chassis files', 'h Dad fixes old radios', 'h Priya wants to work in robotics too', 'q Who could write the second reference?', 'l Call grandma on Sundays'] },
};
const provs = ['claude', 'claude', 'openai', 'openai', 'gemini'];

function addChat(title, summary, c, t, distill = 'done') {
  const p = pick(provs);
  const chat = store.createChat({ title, source: p, provider: p, createdAt: t });
  store.setMessages(chat.id, [
    { id: `${chat.id}a`, role: 'user', content: `${title}. Can you help me think this through?`, at: t },
    { id: `${chat.id}b`, role: 'assistant', content: summary, at: t + 60000, provider: p },
  ]);
  store.updateChat(chat.id, { clusterId: c.id, summary, distill, updatedAt: t + 60000, createdAt: t });
  return chat;
}
function addMem(text, kind, c, src, t) {
  const m = store.addMemory({ text, clusterId: c.id, kind, importance: 1 + Math.floor(rnd() * 5), sources: src ? [src.id] : [], origin: src?.provider || 'manual' });
  m.createdAt = m.updatedAt = t;
  if (rnd() < 0.45) { m.recalls = 1 + Math.floor(rnd() * rnd() * 24); m.lastRecalledAt = Math.max(t, now - rnd() * 40 * DAY); }
  return m;
}

const people = [];
for (const [name, { days: [from, to], chats, mems }] of Object.entries(topics)) {
  const c = store.ensureCluster(name);
  const made = chats.map((s, i) => {
    const [title, summary] = s.split(' | ');
    return addChat(title, summary, c, now - (from - ((from - to) * (i + rnd() * 0.8)) / chats.length) * DAY);
  });
  mems.forEach((s, i) => {
    const at = now - (from - ((from - to) * (i + rnd())) / mems.length) * DAY;
    const src = made.filter((x) => x.createdAt <= at).pop() || made[0];
    addMem(s.slice(2), K[s[0]], c, src, Math.max(at, src.createdAt + 120000));
  });
  people.push([c, made, [from, to]]);
}

// everyday entries that fill out the map: a log, so Tidy up should leave them alone
const say = ['Compared', 'Sketched', 'Tested', 'Rewrote', 'Measured', 'Looked into', 'Cleaned up', 'Timed', 'Documented', 'Simplified', 'Priced', 'Repaired', 'Shared', 'Reorganised'];
const what = ['the rover dashboard', 'the sign-up form', 'a sorting visualiser', 'the kitchen timer', 'lecture slides', 'the grant proposal', 'battery cables', 'the race playlist', 'recipe cards', 'the club budget', 'the camera feed', 'the streak chart', 'a packing list', 'exam summaries', 'the wheel mounts', 'the site footer',
  'a bike rack', 'the reading log', 'mock interviews', 'the poster layout', 'a budget sheet', 'the alarm routine', 'desk cabling', 'the logo draft', 'flashcard decks', 'the demo video', 'a pasta sauce', 'the test rig', 'garden sensors', 'the backup script', 'a quiz bank', 'travel insurance', 'the parts order', 'a colour palette', 'the error messages', 'the shelf brackets', 'the sprint route', 'a guitar riff', 'the photo archive', 'the wiring diagram'];
const how = ['with Sam', 'before class', 'in one evening', 'for the demo', 'again', 'on the train', 'with fewer steps', 'for a friend', 'using spare parts', 'and took photos', 'over the weekend', 'at the makerspace', 'to save money', 'from memory'];
const seen = new Set();
const line = () => {
  for (let tries = 0; ; tries++) {
    const [a, b, c] = [pick(say), pick(what), pick(how)];
    const parts = [`${a}|${b}`, `${b}|${c}`]; // two lines share one part at most, until those run out
    if (seen.has(a + b + c) || (tries < 300 && parts.some((p) => seen.has(p)))) continue;
    for (const p of [a + b + c, ...parts]) seen.add(p);
    return `${a} ${b} ${c}`;
  }
};
for (let i = 0; i < (big ? 520 : 90); i++) {
  const [c, made, [from, to]] = pick(people);
  const src = pick(made);
  addMem(line(), pick(['fact', 'fact', 'project', 'idea', 'decision']), c, src, Math.max(src.createdAt + 120000, now - (to + rnd() * (from - to)) * DAY));
}
if (big) for (let i = 0; i < 560; i++) {
  const [c, , [from, to]] = pick(people);
  const s = line();
  addChat(s, `${s}, then listed what to do next.`, c, now - (to + rnd() * (from - to)) * DAY, 'imported');
}

const cl = (n) => store.ensureCluster(n).id;
const note = (n, daysAgo) => { store.addNote(n).createdAt = now - daysAgo * DAY; };
note({ title: 'Rover build checklist', body: '## Next\n1. Wire the motor driver\n2. Write the PWM test script\n3. Ask Sam about the chassis CAD', clusterId: cl('Projects') }, 12);
note({ title: 'How I like answers', body: 'Short and direct. Use bullet points for steps. Skip the pep talk.', clusterId: cl('About me'), pinned: true }, 40);
note({ title: 'Kyoto shortlist', body: 'Fushimi Inari early, Philosopher\'s Path at dusk, one night in a ryokan.', clusterId: cl('Plans') }, 6);
note({ title: 'Email Sam about the rover', body: 'Ask for the chassis CAD file and the club meeting time.', clusterId: cl('Notes'), remindAt: now + 26 * 3600e3 }, 2);

const ids = (re) => store.memories.filter((m) => re.test(m.text)).slice(0, 4).map((m) => m.id);
store.addSeed({ text: 'Let the rover map the hallway with its own camera', why: 'You have a camera feed, a level mount and an open idea about mapping.', firstStep: 'Record one lap and stitch the frames.', sources: ids(/rover/i) });
store.addSeed({ text: 'Quiz the study group from lecture recordings', why: 'Two of your ideas meet here: quiz questions and teaching a concept a week.', firstStep: 'Turn one lecture into ten questions.', sources: ids(/lecture|teach/i), status: 'testing' });
store.addSeed({ text: 'Voice notes straight into the record', why: 'You return to voice notes that file themselves.', firstStep: 'Transcribe one week of voice memos into notes.', sources: ids(/voice|letter/i), status: 'held' });
store.addSeed({ text: 'Run Muster on a laptop at the club', why: 'It would avoid hosting costs.', firstStep: 'Try it at one meeting.', sources: ids(/Muster/), status: 'dead_end' });
store.meta.lastSeenAt = now - 3 * DAY;
store.save();
console.log(`seeded ${store.memories.length} memories, ${store.chats.length} chats, ${store.notes.length} notes, ${store.seeds.length} seeds in ${dir}`);
