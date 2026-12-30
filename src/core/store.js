/**
 * Recordings kept in IndexedDB, on this computer only. Everything arrives already masked.
 * At most MAX_REQUESTS requests are kept, over all recordings. The oldest go first.
 */
export const MAX_REQUESTS = 5000;
const MAX_SAVED_BODY = 200_000; // characters. Larger bodies stay in memory only.
const DB = 'pulseview';

const done = (request) => new Promise((ok, fail) => { request.onsuccess = () => ok(request.result); request.onerror = () => fail(request.error); });
const finished = (tx) => new Promise((ok, fail) => { tx.oncomplete = () => ok(); tx.onerror = tx.onabort = () => fail(tx.error); });

let opening = null;
function open() {
  opening ??= new Promise((ok, fail) => {
    const request = indexedDB.open(DB, 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      db.createObjectStore('recordings', { keyPath: 'id' });
      const requests = db.createObjectStore('requests', { keyPath: ['recording', 'id'] });
      requests.createIndex('at', 'at');
      requests.createIndex('recording', 'recording');
      db.createObjectStore('shapes', { keyPath: 'key' }); // the last known response shape per method, route and status
    };
    request.onsuccess = () => { const db = request.result; db.onversionchange = () => { db.close(); opening = null; }; ok(db); };
    request.onerror = () => { opening = null; fail(request.error); };
  });
  return opening;
}

function slim(r, recording) {
  const copy = { ...r, recording };
  if (r.bodyChars > MAX_SAVED_BODY) { copy.resBody = null; copy.resBodyNote = 'Too large to save with the recording.'; }
  return copy;
}

export async function save(recording, requests, shapes) {
  const db = await open();
  const tx = db.transaction(['recordings', 'requests', 'shapes'], 'readwrite');
  const end = finished(tx);
  tx.objectStore('recordings').put(recording);
  for (const r of requests) tx.objectStore('requests').put(slim(r, recording.id));
  for (const s of shapes) tx.objectStore('shapes').put(s);
  const store = tx.objectStore('requests');
  let extra = await done(store.count()) - MAX_REQUESTS;
  if (extra > 0) {
    let oldest = null;
    await new Promise((ok, fail) => {
      const walk = store.index('at').openCursor();
      walk.onerror = () => fail(walk.error);
      walk.onsuccess = () => {
        const cursor = walk.result;
        if (!cursor || extra-- <= 0) { oldest = cursor?.value.at ?? null; ok(); return; }
        cursor.delete(); cursor.continue();
      };
    });
    for (const old of await done(tx.objectStore('recordings').getAll())) {
      if (oldest !== null && old.id !== recording.id && old.savedAt < oldest) tx.objectStore('recordings').delete(old.id);
    }
  }
  await end;
}

/** Newest first, without their contents. */
export async function listRecordings() {
  const db = await open();
  const all = await done(db.transaction('recordings').objectStore('recordings').getAll());
  return all.map(({ id, title, origin, startedAt, savedAt, count, failed }) => ({ id, title, origin, startedAt, savedAt, count, failed }))
    .sort((a, b) => b.startedAt - a.startedAt);
}

export async function loadRecording(id) {
  const db = await open();
  const tx = db.transaction(['recordings', 'requests']);
  const [recording, requests] = await Promise.all([
    done(tx.objectStore('recordings').get(id)), done(tx.objectStore('requests').index('recording').getAll(id)),
  ]);
  return recording ? { recording, requests: requests.sort((a, b) => a.at - b.at) } : null;
}

export async function loadShapes() {
  const db = await open();
  return new Map((await done(db.transaction('shapes').objectStore('shapes').getAll())).map((s) => [s.key, s.shape]));
}

export async function deleteRecording(id) {
  const db = await open();
  const tx = db.transaction(['recordings', 'requests'], 'readwrite');
  const end = finished(tx);
  tx.objectStore('recordings').delete(id);
  const store = tx.objectStore('requests');
  for (const key of await done(store.index('recording').getAllKeys(id))) store.delete(key);
  await end;
}

export async function deleteEverything() {
  const db = await open();
  const tx = db.transaction(['recordings', 'requests', 'shapes'], 'readwrite');
  const end = finished(tx);
  for (const name of ['recordings', 'requests', 'shapes']) tx.objectStore(name).clear();
  await end;
}
