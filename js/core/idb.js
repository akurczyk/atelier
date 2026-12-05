// A tiny promise wrapper over IndexedDB: one database ('atelier') with three stores.
//   kv        small records by key (the vfs node map lives under 'vfs')
//   versions  previous contents of a file, by node id → [{ t, size, content }]
//   blobs     binary file bytes (Blob), by node id
// Every call degrades gracefully: if IndexedDB is unavailable (private mode, old browser),
// reads resolve to undefined and writes are dropped with a warning.
const DB = 'atelier', VERSION = 1, STORES = ['kv', 'versions', 'blobs'];
let dbp = null, disabled = false;

function open() {
  if (dbp) return dbp;
  dbp = new Promise(resolve => {
    let req;
    try { req = indexedDB.open(DB, VERSION); } catch (e) { console.warn('[idb] unavailable', e); return resolve(null); }
    req.onupgradeneeded = () => { for (const s of STORES) if (!req.result.objectStoreNames.contains(s)) req.result.createObjectStore(s); };
    req.onsuccess = () => {
      const db = req.result;
      db.onversionchange = () => { db.close(); dbp = null; }; // another tab (or a wipe) wants the database
      resolve(db);
    };
    req.onerror = () => { console.warn('[idb] open failed', req.error); resolve(null); };
    req.onblocked = () => console.warn('[idb] open blocked');
  });
  return dbp;
}

async function tx(store, mode, fn) {
  const db = await open();
  if (!db) return undefined;
  return new Promise(resolve => {
    let out;
    try {
      const t = db.transaction(store, mode);
      const req = fn(t.objectStore(store));
      if (req) req.onsuccess = () => { out = req.result; };
      t.oncomplete = () => resolve(out);
      t.onerror = t.onabort = () => { console.warn('[idb]', mode, store, t.error); resolve(undefined); };
    } catch (e) { console.warn('[idb]', e); resolve(undefined); }
  });
}

export const idb = {
  ready: () => open().then(db => !!db),
  get: (store, key) => tx(store, 'readonly', s => s.get(key)),
  put: (store, key, value) => (disabled ? Promise.resolve() : tx(store, 'readwrite', s => s.put(value, key))),
  del: (store, key) => (disabled ? Promise.resolve() : tx(store, 'readwrite', s => s.delete(key))),
  keys: store => tx(store, 'readonly', s => s.getAllKeys()),
  /** Stop all writes (used right before a wipe so pending saves can't write state back). */
  disable() { disabled = true; },
  /** Delete the whole database. Resolves when it is gone (or blocked/failed). */
  async wipe() {
    disabled = true;
    const db = await dbp?.catch(() => null);
    db?.close();
    dbp = null;
    return new Promise(resolve => {
      try {
        const req = indexedDB.deleteDatabase(DB);
        req.onsuccess = req.onerror = req.onblocked = () => resolve();
      } catch { resolve(); }
    });
  },
};
