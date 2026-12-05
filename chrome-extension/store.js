// store.js: saved and recent conversations, in the extension's own IndexedDB (on this computer only).
// Used by the background worker (saves and recents from the content script, by message) and by the
// popup (list, search, delete). Both run on the extension's origin, so they share the database.
//
// IndexedDB on the extension origin gets Chrome's normal per-origin quota (a share of free disk,
// ~10 GB checked 2026-12-05), so no unlimitedStorage permission is needed.
//
// Two object stores, both keyed by `key` = `<from_site>:<conversation id>`:
//   items   the list: { key, conversation_id, title, from_site, source_url, turns, chars, created_at,
//           updated_at, saved_at (null = not saved), recent_at (null = not in Recent) }
//   bodies  the content: { key, messages: [{ role, text }], text (the formatted handoff) }
// The popup lists `items` alone, so it opens fast however long the chats are; it reads `bodies` only
// to search, copy or continue. One record serves both lists: a saved chat that is also recent is
// stored once.

export const RECENT_MAX = 50;
export const KEEP_RECENT_KEY = 'retryKeepRecent'; // chrome.storage.local; missing = on

const DB_NAME = 'retry-in-another-ai';
const DB_VERSION = 1;

let dbPromise = null;
function openDb() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains('items')) db.createObjectStore('items', { keyPath: 'key' });
        if (!db.objectStoreNames.contains('bodies')) db.createObjectStore('bodies', { keyPath: 'key' });
      };
      request.onsuccess = () => {
        const db = request.result;
        db.onversionchange = () => { db.close(); dbPromise = null; };
        resolve(db);
      };
      request.onerror = () => { dbPromise = null; reject(request.error); };
    });
  }
  return dbPromise;
}

const req = (request) => new Promise((resolve, reject) => {
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});
const done = (tx) => new Promise((resolve, reject) => {
  tx.oncomplete = () => resolve();
  tx.onerror = () => reject(tx.error);
  tx.onabort = () => reject(tx.error || new Error('aborted'));
});

export async function keepRecentOn() {
  try {
    const value = (await chrome.storage.local.get([KEEP_RECENT_KEY]))[KEEP_RECENT_KEY];
    return value !== false;
  } catch {
    return true;
  }
}

// conversation: { conversation_id, title, from_site, source_url, messages, text }
// kind: 'saved' (▾ Save conversation: replaces the content) or 'recent' (a Continue or Copy).
// A recent of a chat that is already saved only moves it to the top of Recent; the saved content
// stays as the person saved it. Returns { key, is_update, was_saved }.
export async function putConversation(conversation, kind) {
  const db = await openDb();
  const now = Date.now();
  const key = `${conversation.from_site}:${conversation.conversation_id}`;
  const tx = db.transaction(['items', 'bodies'], 'readwrite');
  const items = tx.objectStore('items');
  const bodies = tx.objectStore('bodies');
  const existing = await req(items.get(key));
  const messages = conversation.messages || [];
  const fresh = {
    key,
    conversation_id: conversation.conversation_id,
    title: conversation.title,
    from_site: conversation.from_site,
    source_url: conversation.source_url,
    turns: messages.filter((m) => m.role === 'user').length,
    chars: (conversation.text || '').length
  };
  let item;
  let writeBody = true;
  if (kind === 'saved') {
    item = { ...(existing || {}), ...fresh, created_at: existing?.created_at || now, updated_at: now, saved_at: now, recent_at: existing?.recent_at ?? null };
  } else if (existing?.saved_at) {
    item = { ...existing, recent_at: now };
    writeBody = false;
  } else {
    item = { ...(existing || {}), ...fresh, created_at: existing?.created_at || now, updated_at: now, saved_at: null, recent_at: now };
  }
  items.put(item);
  if (writeBody) bodies.put({ key, messages, text: conversation.text || '' });
  await done(tx);
  if (kind === 'recent') await trimRecent();
  return { key, is_update: Boolean(kind === 'saved' ? existing?.saved_at : existing?.recent_at), was_saved: Boolean(existing?.saved_at) };
}

// Keeps the newest RECENT_MAX in Recent; older ones leave Recent (and are deleted unless saved).
async function trimRecent() {
  const all = await listItems();
  const recent = all.filter((i) => i.recent_at).sort((a, b) => b.recent_at - a.recent_at);
  const drop = recent.slice(RECENT_MAX);
  if (!drop.length) return;
  await removeFrom(drop.map((i) => i.key), 'recent');
}

export async function listItems() {
  const db = await openDb();
  return req(db.transaction('items').objectStore('items').getAll());
}

export async function getBody(key) {
  const db = await openDb();
  return req(db.transaction('bodies').objectStore('bodies').get(key));
}

export async function getAllBodies() {
  const db = await openDb();
  return req(db.transaction('bodies').objectStore('bodies').getAll());
}

// Takes the keys out of one list ('saved' or 'recent'); a record in neither list is deleted.
export async function removeFrom(keys, list) {
  const db = await openDb();
  const tx = db.transaction(['items', 'bodies'], 'readwrite');
  const items = tx.objectStore('items');
  const bodies = tx.objectStore('bodies');
  for (const key of keys) {
    const item = await req(items.get(key));
    if (!item) continue;
    const next = { ...item, [list === 'saved' ? 'saved_at' : 'recent_at']: null };
    if (!next.saved_at && !next.recent_at) {
      items.delete(key);
      bodies.delete(key);
    } else {
      items.put(next);
    }
  }
  await done(tx);
}

export async function clearRecent() {
  const all = await listItems();
  await removeFrom(all.filter((i) => i.recent_at).map((i) => i.key), 'recent');
}

// Saves a Recent item as it is (the popup's Save).
export async function markSaved(key) {
  const db = await openDb();
  const tx = db.transaction('items', 'readwrite');
  const items = tx.objectStore('items');
  const item = await req(items.get(key));
  if (item && !item.saved_at) items.put({ ...item, saved_at: Date.now() });
  await done(tx);
}
