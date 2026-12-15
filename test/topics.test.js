'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { BrainStore } = require('../src/store');
const brain = require('../src/brain');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-topics-'));
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));

test('your topics: create, file by hand, delete without losing anything', async () => {
  const store = new BrainStore(dir);
  const mine = store.createCluster('  Anime   Chess Battles ');
  assert.equal(mine.name, 'Anime Chess Battles');
  assert.ok(mine.own);

  const chat = store.createChat({ title: 'Board UI' });
  store.setMessages(chat.id, [{ role: 'user', content: 'hi there' }, { role: 'assistant', content: 'hello' }]);
  store.updateChat(chat.id, { clusterId: mine.id, clusterBy: 'you' });
  const mem = store.addMemory({ text: 'The board is 8 by 8 with anime pieces', clusterId: mine.id });
  mem.clusterBy = 'you';

  // re-distilling keeps what you filed, and the prompt names your topic
  const llm = async ({ prompt }) => {
    assert.match(prompt, /made these clusters themselves; prefer them whenever they fit: Anime Chess Battles/);
    return JSON.stringify({ summary: 's', cluster: 'Projects', memories: [{ text: 'The board is 8 by 8 with anime pieces now', cluster: 'Projects', replaces: mem.id }] });
  };
  await brain.distillChat(store, store.byId.get(chat.id), llm);
  assert.equal(store.byId.get(chat.id).clusterId, mine.id);
  assert.equal(store.byId.get(mem.id).clusterId, mine.id);

  // delete: entries move, the topic stays gone when the distiller names it again
  const ideas = store.clusterByName('Ideas');
  const r = store.deleteCluster(mine.id, ideas.id);
  assert.equal(r.moved, 2);
  assert.equal(store.byId.get(chat.id).clusterId, ideas.id);
  assert.equal(store.clusterByName('Anime Chess Battles'), null);
  assert.equal(store.ensureCluster('anime chess battles').id, ideas.id);

  // making it again brings it back
  assert.notEqual(store.createCluster('Anime Chess Battles').id, ideas.id);
  assert.throws(() => store.deleteCluster(store.clusterByName('About me').id), /About me/);

  store.save();
  const again = new BrainStore(dir);
  assert.ok(again.clusterByName('Anime Chess Battles').own);
});

test('a topic linked to a project folder takes that folder\'s sessions and their memories', async () => {
  const store = new BrainStore(fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-folder-')));
  const topic = store.createCluster('Ashen Crypt');
  const a = store.createChat({ title: 'dungeon' }); a.cwd = 'C:\\Users\\me\\Codes\\Ashen-Crypt';
  const sub = store.createChat({ title: 'ui' }); sub.cwd = 'c:/users/me/codes/ashen-crypt/ui/';
  const other = store.createChat({ title: 'other' }); other.cwd = 'C:\\Users\\me\\Codes\\Ashen-Crypt-old';
  const m1 = store.addMemory({ text: 'Crypt rooms spawn at random', clusterId: store.clusterByName('Projects').id, sources: [a.id] });
  const m2 = store.addMemory({ text: 'Shared fact from two places', clusterId: store.clusterByName('Projects').id, sources: [a.id, other.id] });

  assert.deepEqual(store.linkFolder(topic.id, 'C:/Users/me/Codes/Ashen-Crypt'), { chats: 2, memories: 1 });
  assert.equal(a.clusterId, topic.id);
  assert.equal(sub.clusterId, topic.id);
  assert.notEqual(other.clusterId, topic.id);
  assert.equal(m1.clusterId, topic.id);
  assert.notEqual(m2.clusterId, topic.id);
  assert.equal(store.folderTopic('C:\\USERS\\me\\Codes\\Ashen-Crypt\\src'), topic);

  // new memories from a filed chat go where the chat is, whatever the distiller says
  store.setMessages(a.id, [{ role: 'user', content: 'hi there' }, { role: 'assistant', content: 'hello' }]);
  await brain.distillChat(store, a, async () => JSON.stringify({ summary: 's', cluster: 'Ideas', memories: [{ text: 'Bosses drop crypt keys', cluster: 'Ideas' }] }));
  assert.equal(store.memories.find((m) => m.text === 'Bosses drop crypt keys').clusterId, topic.id);
});
