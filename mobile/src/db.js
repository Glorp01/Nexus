// The phone's own copy of your brain, in IndexedDB (private to the app).
//   docs    "kind:id" -> the entry as the PC last sent it
//   msgs    chatId -> { chatId, messages }
//   images  file name -> { blob, mime, at }
//   outbox  changes made here that the PC hasn't confirmed yet, in order
//   kv      small settings: the PC link, this device's sign-in, sync position
const NAME = 'nexus';
const VERSION = 1;
let dbp = null;

export function openDB() {
  if (dbp) return dbp;
  dbp = new Promise((resolve, reject) => {
    const req = indexedDB.open(NAME, VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      for (const s of ['docs', 'msgs', 'images', 'kv']) if (!db.objectStoreNames.contains(s)) db.createObjectStore(s);
      if (!db.objectStoreNames.contains('outbox')) db.createObjectStore('outbox', { keyPath: 'seq', autoIncrement: true });
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onversionchange = () => db.close();
      resolve(db);
    };
    req.onerror = () => reject(req.error);
    req.onblocked = () => reject(new Error('storage is busy'));
  });
  return dbp;
}

const done = (tx) => new Promise((resolve, reject) => {
  tx.oncomplete = () => resolve();
  tx.onerror = () => reject(tx.error);
  tx.onabort = () => reject(tx.error || new Error('aborted'));
});
const result = (r) => new Promise((resolve, reject) => { r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });

export async function get(store, key) {
  const db = await openDB();
  return result(db.transaction(store).objectStore(store).get(key));
}

export async function put(store, key, value) {
  const db = await openDB();
  const tx = db.transaction(store, 'readwrite');
  const os = tx.objectStore(store);
  const r = os.keyPath ? os.put(value) : os.put(value, key);
  const k = await result(r);
  await done(tx);
  return k;
}

export async function del(store, key) {
  const db = await openDB();
  const tx = db.transaction(store, 'readwrite');
  tx.objectStore(store).delete(key);
  await done(tx);
}

/** [[key, value], …] for a whole store. */
export async function all(store) {
  const db = await openDB();
  const tx = db.transaction(store);
  const os = tx.objectStore(store);
  const [keys, values] = await Promise.all([result(os.getAllKeys()), result(os.getAll())]);
  return keys.map((k, i) => [k, values[i]]);
}

/** Many writes in one transaction: [{ k, v } | { k, del: true }]. */
export async function batch(store, ops) {
  if (!ops.length) return;
  const db = await openDB();
  const tx = db.transaction(store, 'readwrite');
  const os = tx.objectStore(store);
  for (const o of ops) { if (o.del) os.delete(o.k); else os.put(o.v, o.k); }
  await done(tx);
}

export async function clear(...stores) {
  const db = await openDB();
  const tx = db.transaction(stores, 'readwrite');
  for (const s of stores) tx.objectStore(s).clear();
  await done(tx);
}

/** Rough size of what's stored, for Settings. */
export async function usage() {
  try { const e = await navigator.storage?.estimate?.(); return e?.usage || 0; } catch { return 0; }
}
