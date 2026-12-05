// Reader's reading list, as properties on ordinary files. "On the reading list" is the stored
// property `toread: yes` on a link (.url), a document, a text or a PDF; `read`, `archived`,
// `progress` (0…1), `added` (time) and `highlights` (a list of quoted passages) sit beside it.
// The list itself is a smart folder, Home/Smart Folders/Reading List (`toread:yes`), so Files,
// Companion and the Launcher see the same thing. Links dropped onto Reader are saved as .url files
// in Home/Saved Articles.
import { vfs } from '../../core/vfs.js';
import { load, save } from '../../core/storage.js';

export const LIST = 'reading-list';
export const SAVED = 'saved-articles';
export const READABLE = ['link', 'doc', 'text', 'pdf'];

vfs.describeProp('toread', { label: 'On reading list', type: 'bool' });
vfs.describeProp('archived', { label: 'Archived', type: 'bool' });
vfs.describeProp('progress', { label: 'Reading progress', type: 'number' });
vfs.describeProp('highlights', { label: 'Highlights', type: 'list' });
vfs.describeProp('added', { label: 'Added to reading list', type: 'date' });

const DAY = 864e5;
const SEED = {
  'rl-star': { read: false, progress: 0.35, highlights: ['you copied a blank memo from a stationery pad and opened it'], added: 3 },
  'rl-lisa': { read: false, added: 2 },
  'rl-opendoc': { read: false, added: 1.5 },
  'rl-next': { read: true, progress: 1, highlights: ['the Inspector: a single floating panel that showed the properties of whatever was selected'], added: 9 },
  'rl-cat': { read: false, added: 0.6 },
  'px-inspector': { read: false, added: 0.3 },
  'rl-aqua': { read: true, archived: true, progress: 1, added: 30 },
};
function mark(id, s) {
  const n = vfs.get(id);
  if (!n || n.props?.toread) return;
  const p = { toread: true, read: !!s.read, added: Date.now() - (s.added || 0) * DAY };
  if (s.archived) p.archived = true;
  if (s.progress) p.progress = s.progress;
  if (s.highlights) p.highlights = s.highlights;
  n.props = { ...(n.props || {}), ...p };
}

vfs.registerFolder({
  id: LIST, name: 'Reading List', parent: 'smart', meta: { query: 'toread:yes' },
  fill() { for (const [id, s] of Object.entries(SEED)) mark(id, s); },
});
vfs.registerFolder({ id: SAVED, name: 'Saved Articles' });

/** Make sure the smart folder exists, and put the welcome PDF on the list once. */
export function ensureReader() {
  vfs.ensureFolder(LIST);
  if (!load('reader-seeded', false)) {
    const pdf = vfs.get('atelier-pdf');
    if (pdf && !vfs.props(pdf).toread) vfs.setProps(pdf.id, { toread: true, read: false, added: Date.now() - 5 * DAY });
    save('reader-seeded', true);
  }
}

export const onList = n => !!n && !!vfs.props(n).toread;
export const isReadable = n => !!n && n.type === 'file' && READABLE.includes(n.kind);
/** Every file on the reading list, newest first. */
export function readingList() {
  return vfs.query('toread:yes').filter(n => n.type === 'file')
    .sort((a, b) => (vfs.props(b).added || b.created) - (vfs.props(a).added || a.created));
}
export function addToList(id) {
  const n = vfs.get(id);
  if (!isReadable(n)) return false;
  vfs.setProps(id, { toread: true, read: false, archived: null, added: Date.now() });
  return true;
}
export const removeFromList = id => vfs.setProps(id, { toread: null, read: null, archived: null, progress: null, added: null });
/** A dropped link becomes a .url file in Home/Saved Articles, on the list. */
export function saveLink(url, title) {
  const dir = vfs.ensureFolder(SAVED);
  let host = '';
  try { host = new URL(url).hostname.replace(/^www\./, ''); } catch { /* keep '' */ }
  const name = (String(title || host || 'Link').replace(/[/\\:]/g, '-').slice(0, 70).trim() || 'Link') + '.url';
  const existing = vfs.query({ kind: 'link' }).find(n => n.url === url);
  if (existing) { addToList(existing.id); return existing; }
  return vfs.create(dir.id, name, { url, props: { toread: true, read: false, added: Date.now() } });
}
