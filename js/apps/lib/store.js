// Tiny persisted stores for the personal-data apps (mail, messages, calendar, contacts).
// Each store lives in localStorage under its own key and announces changes on the bus
// as `store:<key>` so every open window of every app can follow along.
import { load, saveLater } from '../../core/storage.js';
import { bus } from '../../core/bus.js';
import { uid } from '../../core/util.js';
import { iconMarkup } from '../../core/icons.js';

export function makeStore(key, seed, version = 1) {
  let data = load(key, null);
  if (!data || data.v !== version) { data = { ...seed(), v: version }; saveLater(key, () => data, 0); }
  return {
    get data() { return data; },
    /** Persist and notify. `detail` says what changed (free-form). */
    commit(detail = {}) { saveLater(key, () => data, 250); bus.emit('store:' + key, detail); },
    on(fn) { return bus.on('store:' + key, fn); },
    reset() { data = { ...seed(), v: version }; this.commit({ reset: true }); },
  };
}

export const newId = p => uid(p);

/** An icons.js glyph if it exists, otherwise a fallback name (for app icons and menus). */
const MISSING = iconMarkup('\u0000none');
export const lineIcon = (want, fallback) => (iconMarkup(want) !== MISSING ? want : fallback);

// ---- dates ----------------------------------------------------------------
export const pad = n => String(n).padStart(2, '0');
export const isoDate = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const isoLocal = d => `${isoDate(d)}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
export const parseLocal = s => { const [d, t = '00:00'] = s.split('T'); const [y, m, dd] = d.split('-').map(Number); const [hh, mm] = t.split(':').map(Number); return new Date(y, m - 1, dd, hh, mm); };
export const sameDay = (a, b) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();

/** "14:05", "Yesterday", "Tue", "3 Mar" — compact relative time for lists. */
export function shortWhen(t) {
  const d = new Date(t), now = new Date();
  if (sameDay(d, now)) return d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
  const y = new Date(now); y.setDate(now.getDate() - 1);
  if (sameDay(d, y)) return 'Yesterday';
  if (now - d < 6 * 864e5) return d.toLocaleDateString(undefined, { weekday: 'short' });
  return d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: d.getFullYear() === now.getFullYear() ? undefined : 'numeric' });
}
export const longWhen = t => new Date(t).toLocaleString(undefined, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
