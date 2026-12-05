// localStorage persistence, always wrapped in try/catch (private mode, quota…). Settings and
// small app stores live here; the file system (nodes, versions, blobs) lives in IndexedDB
// (js/core/idb.js, used by vfs.js).
import { idb } from './idb.js';
const PREFIX = 'atelier.v1.';
const pending = new Map();
let disabled = false;

export function load(key, fallback) {
  try {
    const raw = localStorage.getItem(PREFIX + key);
    return raw == null ? fallback : JSON.parse(raw);
  } catch (e) {
    console.warn('[storage] load failed', key, e);
    return fallback;
  }
}

export function save(key, value) {
  if (disabled) return;
  try {
    localStorage.setItem(PREFIX + key, JSON.stringify(value));
  } catch (e) {
    console.warn('[storage] save failed', key, e);
  }
}

export function remove(key) {
  try { localStorage.removeItem(PREFIX + key); } catch (e) { console.warn('[storage] remove failed', key, e); }
}

/** Debounced save; `getter` is called when the timer fires (or on unload). */
export function saveLater(key, getter, ms = 300) {
  const p = pending.get(key);
  if (p) clearTimeout(p.t);
  pending.set(key, { getter, t: setTimeout(() => { pending.delete(key); save(key, getter()); }, ms) });
}

export function flush() {
  for (const [key, p] of pending) { clearTimeout(p.t); try { save(key, p.getter()); } catch (e) { console.warn(e); } }
  pending.clear();
}

export function clearAll() {
  try {
    for (const k of Object.keys(localStorage)) if (k.startsWith(PREFIX)) localStorage.removeItem(k);
  } catch (e) { console.warn('[storage] clear failed', e); }
}

window.addEventListener('beforeunload', flush);

/** Erase everything (localStorage and the IndexedDB file system) and reload, without
 *  letting pending saves write state back. */
export async function wipeAndReload() {
  disabled = true;
  idb.disable();
  for (const p of pending.values()) clearTimeout(p.t);
  pending.clear();
  clearAll();
  await Promise.race([idb.wipe(), new Promise(r => setTimeout(r, 1500))]);
  location.reload();
}
