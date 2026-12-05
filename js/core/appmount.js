// Home/Applications: the example mount. Every registered app appears as an object of kind
// 'app' (Star-like: everything is an icon) — double-click opens it, drag it onto the Dock to
// pin it, search it by category. Utilities sit in a sub-folder, like a file drawer's drawer.
import { vfs } from './vfs.js';
import { apps } from './apps.js';

const CATEGORY_WORDS = [
  ['Communication', /\b(mail|email|chat|messag|contacts?|address|sms)\b/],
  ['Media', /\b(music|video|photo|picture|audio|record|movies|player)\b/],
  ['Productivity', /\b(write|document|spreadsheet|presentation|todo|calendar|events|schedule|agenda|notes?|memo|draw|paint|read)\b/],
  ['Internet', /\b(web|internet|www|store|shop|map)\b/],
];
const UTILITIES = new Set(['calculator', 'terminal', 'clock', 'archive', 'fontbook', 'settings', 'weather', 'viewer']);

/** A category for an app, read from its keywords. */
export function appCategory(a) {
  if (UTILITIES.has(a.id)) return 'Utilities';
  const words = `${a.keywords || ''} ${a.description || ''}`.toLowerCase();
  return CATEGORY_WORDS.find(([, re]) => re.test(words))?.[0] || 'Utilities';
}

const spec = a => ({
  id: a.id, name: a.name, kind: 'app', appIcon: a.id,
  props: { category: appCategory(a), description: a.description || '', keywords: (a.keywords || '').split(/\s+/).filter(Boolean) },
  text: `${a.description || ''} ${a.keywords || ''}`,
  open: { app: a.id, params: a.id === 'files' ? { id: 'root' } : {} },
});

export function mountApplications() {
  vfs.describeProp('keywords', { label: 'Keywords', type: 'list' });
  return vfs.mount({
    id: 'apps', name: 'Applications', parent: 'root', searchable: true,
    description: 'Every application in Atelier',
    list(path) {
      const all = Object.values(apps).sort((a, b) => a.name.localeCompare(b.name));
      if (path === 'utilities') return all.filter(a => UTILITIES.has(a.id)).map(spec);
      if (path) return [];
      return [{ id: 'utilities', name: 'Utilities', type: 'dir' }, ...all.filter(a => !UTILITIES.has(a.id)).map(spec)];
    },
    get(local) {
      if (local === 'utilities') return { id: 'utilities', name: 'Utilities', type: 'dir' };
      const a = apps[local];
      return a ? { ...spec(a), parent: UTILITIES.has(a.id) ? 'utilities' : null } : null;
    },
  });
}
