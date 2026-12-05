// The address book shared by Contacts, Mail, Messages, Calendar (birthdays) and Companion.
// Every contact is an ordinary vCard file in Home/Contacts (`<Name>.vcf`); the file id is the
// contact id. This module is a façade over those files: it parses them on demand (cached by
// content) and announces changes whenever the vfs touches one of them. All people are
// fictional and all addresses use reserved example domains.
import { vfs } from '../../core/vfs.js';
import { bus } from '../../core/bus.js';
import { load, save } from '../../core/storage.js';
import { parseVCard, toVCard } from './vcard.js';

export const ME = { id: 'me', name: 'Alex Morgan', email: 'alex@atelier.example' };
export const FOLDER = 'contacts';
const COLORS = ['#3b82f6', '#8b5cf6', '#ec4899', '#ef4444', '#f97316', '#d97706', '#10b981', '#06b6d4', '#64748b', '#6366f1', '#0d9488', '#db2777'];

const SEED = [
  { id: 'c-maya', name: 'Maya Lindqvist', email: 'maya@northlight.example', phone: '+46 70 555 01 12', company: 'Northlight Studio', title: 'Design Lead', birthday: '1990-04-18', address: 'Hornsgatan 12, Stockholm', note: 'Prefers mornings for calls. Coffee: flat white.', favorite: true, group: 'work' },
  { id: 'c-tomas', name: 'Tomás Ferreira', email: 'tomas@ferreira.example', phone: '+351 91 555 0144', company: 'Ferreira & Filhos', title: 'Engineer', birthday: '1987-11-02', address: 'Rua das Flores 8, Porto', note: 'Climbing on Thursdays.', favorite: true, group: 'friends' },
  { id: 'c-priya', name: 'Priya Raman', email: 'priya@quarterly.example', phone: '+44 7700 900123', company: 'Quarterly Review', title: 'Editor', birthday: '1992-07-09', address: '', note: 'Commissioned the essay on document-centric UIs.', favorite: false, group: 'work' },
  { id: 'c-jonas', name: 'Jonas Weber', email: 'jonas@weber.example', phone: '+49 151 5550 1234', company: '', title: '', birthday: '1989-01-27', address: 'Kastanienallee 3, Berlin', note: 'Brother-in-law. Owes me a book.', favorite: true, group: 'family' },
  { id: 'c-aiko', name: 'Aiko Tanaka', email: 'aiko@kumo.example', phone: '+81 90 5550 7788', company: 'Kumo Labs', title: 'Researcher', birthday: '1994-03-15', address: '', note: '', favorite: false, group: 'work' },
  { id: 'c-sam', name: 'Sam Okafor', email: 'sam@okafor.example', phone: '+234 803 555 0199', company: 'Okafor Photo', title: 'Photographer', birthday: '1991-09-30', address: '', note: 'Took the Alpine Lake pictures.', favorite: false, group: 'friends' },
  { id: 'c-lena', name: 'Lena Novak', email: 'lena@novak.example', phone: '+420 601 555 321', company: '', title: '', birthday: '1993-12-05', address: 'Praha 2', note: 'Book club organiser.', favorite: false, group: 'friends' },
  { id: 'c-theo', name: 'Theo Martin', email: 'theo@atelier.example', phone: '+33 6 55 50 12 34', company: 'Atelier', title: 'Product Manager', birthday: '1985-06-21', address: '', note: '', favorite: false, group: 'work' },
  { id: 'c-ines', name: 'Inês Costa', email: 'ines@costa.example', phone: '+351 93 555 0101', company: '', title: '', birthday: '1960-02-11', address: '', note: 'Mum.', favorite: true, group: 'family' },
  // a duplicate card (imported from a conference badge scan) for Merge Duplicates to find
  { id: 'c-maya2', name: 'Maya L.', email: 'Maya@northlight.example', phone: '', company: 'Northlight', title: '', birthday: '', address: '', note: 'Met at the Interfaces conference.', favorite: false, group: '' },
];

export const GROUPS = [
  { id: 'work', name: 'Work', color: '#3b82f6' },
  { id: 'friends', name: 'Friends', color: '#10b981' },
  { id: 'family', name: 'Family', color: '#ec4899' },
];
// A group is the card's CATEGORIES value ("Work"); unknown categories keep their own id.
const groupToCategory = g => (g ? GROUPS.find(x => x.id === g)?.name || g : '');
const categoryToGroup = cat => (cat ? GROUPS.find(x => x.name.toLowerCase() === cat.toLowerCase())?.id || cat.toLowerCase() : '');

const fileName = name => `${String(name || 'New Contact').trim().replace(/\//g, '-') || 'New Contact'}.vcf`;
const toText = c => toVCard({ ...c, category: groupToCategory(c.group) });

// Home/Contacts: seeded with the sample people (or the cards of the old, pre-file address book).
vfs.registerFolder({
  id: FOLDER, name: 'Contacts',
  fill(dir, add) {
    const old = load('contacts', null)?.list;
    for (const c of (Array.isArray(old) && old.length ? old : SEED)) add(dir, fileName(c.name), { id: c.id, content: toText(c) });
    const g = add(dir, 'Groups', { type: 'dir', id: GROUPS_DIR });
    for (const [name, query] of SMART_SEED) add(g.id, name, { type: 'dir', meta: { query, scope: FOLDER } });
  },
});

// ---------------------------------------------------------------------------- smart groups
// A smart group is a smart folder over contact properties in Home/Contacts/Groups, e.g.
// `kind:contact company:Atelier`. `nextbirthday` (the next birthday as a date) makes
// "birthdays coming up" a query: `nextbirthday:month`.
export const GROUPS_DIR = 'contacts-groups';
const SMART_SEED = [['Favourites', 'kind:contact is:favorite'], ['Atelier Colleagues', 'kind:contact company:Atelier'], ['Upcoming Birthdays', 'kind:contact nextbirthday:month']];
const pad2 = n => String(n).padStart(2, '0');
function nextBirthday(b) {
  if (!/^\d{4}-\d\d-\d\d$/.test(b || '')) return undefined;
  const now = new Date(), t = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  let d = new Date(t.getFullYear(), +b.slice(5, 7) - 1, +b.slice(8, 10));
  if (d < t) d = new Date(t.getFullYear() + 1, +b.slice(5, 7) - 1, +b.slice(8, 10));
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}
vfs.registerExtractor('contact', n => ({ nextbirthday: nextBirthday(parseVCard(n.content).birthday) }));
vfs.describeProp('nextbirthday', { label: 'Next birthday', type: 'date' });
/** The smart groups (smart folders in Home/Contacts/Groups): [{ id, name, query }]. */
export function smartGroups() {
  if (!vfs.get(GROUPS_DIR)) return [];
  return vfs.sorted(GROUPS_DIR).filter(n => vfs.isSmart(n)).map(n => ({ id: n.id, name: n.name, query: n.meta.query }));
}
/** Does contact `id` belong to smart group `g`? */
export const inSmartGroup = (g, id) => { try { return vfs.matches(id, g.query); } catch { return false; } };
/** Seed Home/Contacts/Groups once on file systems made before smart groups existed. */
export function ensureGroups() {
  if (vfs.get(GROUPS_DIR)) { if (!load('contacts-groups-seeded', false)) save('contacts-groups-seeded', true); return; }
  if (load('contacts-groups-seeded', false) || !folder()) return;
  save('contacts-groups-seeded', true);
  const g = vfs.create(FOLDER, 'Groups', { type: 'dir', id: GROUPS_DIR });
  for (const [name, query] of SMART_SEED) vfs.createSmartFolder(g.id, name, query, { scope: FOLDER });
}
export function createSmartGroup(name, query) {
  if (!vfs.get(GROUPS_DIR)) vfs.create(ensureDir(), 'Groups', { type: 'dir', id: GROUPS_DIR });
  return vfs.createSmartFolder(GROUPS_DIR, name, query, { scope: FOLDER });
}

// ---------------------------------------------------------------------------- reading
const parsed = new Map(); // node id → { content, contact }
function fromNode(n) {
  if (!n || n.type === 'dir' || n.kind !== 'contact') return null;
  const hit = parsed.get(n.id);
  if (hit && hit.content === n.content) return hit.contact;
  const v = parseVCard(n.content);
  const c = { id: n.id, name: v.name, email: v.email, phone: v.phone, company: v.company, title: v.title, birthday: v.birthday, address: v.address, note: v.note, favorite: v.favorite, group: categoryToGroup(v.category), extra: v.extra };
  parsed.set(n.id, { content: n.content, contact: c });
  return c;
}
let ensured = false, cache = null, known = new Set(); // known: ids of listed cards
function folder() {
  if (!vfs.root()) return null;
  if (!ensured) { ensured = true; vfs.ensureFolder(FOLDER); }
  return vfs.get(FOLDER);
}
/** Contact files anywhere below Home/Contacts. */
function cardNodes() {
  const out = [], walk = id => vfs.children(id).forEach(n => (n.type === 'dir' ? walk(n.id) : n.kind === 'contact' && out.push(n)));
  if (folder()) walk(FOLDER);
  return out;
}
function list() {
  if (!cache) { cache = cardNodes().map(fromNode).filter(Boolean); cache.forEach(c => known.add(c.id)); }
  return cache;
}
const isCard = n => n && n.type !== 'dir' && n.kind === 'contact';
const inFolder = id => vfs.isAncestor(FOLDER, id);

// Fire on vfs changes that touch the address book.
function relevant(e) {
  if (!e || e.type === 'reset') return true;
  if (e.id === FOLDER || known.has(e.id)) return true;
  const n = vfs.get(e.id);
  if (!n) return false;
  return (isCard(n) && inFolder(n.id)) || (n.type === 'dir' && inFolder(n.id));
}
bus.on('vfs', e => {
  const hit = relevant(e);
  if (e?.type === 'reset') ensured = false;
  if (hit) { cache = null; known = new Set(); list(); }
  // Renaming a card's file in Files or Terminal renames the person (FN follows the file name).
  const n = e?.type === 'rename' ? vfs.get(e.id) : null;
  if (isCard(n)) {
    const c = fromNode(n), base = n.name.replace(/\.[^.]+$/, '').trim();
    if (c && base && base !== c.name && !new RegExp(`^${c.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} \\d+$`).test(base)) vfs.update(n.id, { content: toText({ ...c, name: base }) });
  }
  if (hit) bus.emit('people', e);
});

export const people = {
  get data() { return { me: ME, get list() { return list(); } }; },
  /** Subscribe to address-book changes; returns an unsubscribe function. */
  on(fn) { return bus.on('people', fn); },
  folder: FOLDER,
};

// ---------------------------------------------------------------------------- helpers
export function colorFor(key = '') {
  let h = 0;
  for (const ch of key) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return COLORS[h % COLORS.length];
}
export function initials(name = '') {
  const p = name.replace(/[^\p{L}\p{N} ]/gu, '').trim().split(/\s+/).filter(Boolean);
  return ((p[0]?.[0] || '?') + (p.length > 1 ? p[p.length - 1][0] : '')).toUpperCase();
}
export const avatarOf = (name, key) => ({ text: initials(name), color: colorFor(key || name) });

export const me = () => ME;
/** A contact by id: any contact file, inside Home/Contacts or not (e.g. a .vcf in Downloads). */
export const contact = id => (id ? list().find(c => c.id === id) || fromNode(vfs.get(id)) : null);
export const byEmail = email => list().find(c => c.email && c.email.toLowerCase() === String(email || '').toLowerCase()) || null;
export const sortedContacts = () => [...list()].sort((a, b) => a.name.localeCompare(b.name));
export function nameFor(addr) {
  if (!addr) return '';
  if (addr.email && addr.email === me().email) return me().name;
  return byEmail(addr.email)?.name || addr.name || addr.email;
}

// ---------------------------------------------------------------------------- writing
function ensureDir() {
  if (folder()) return FOLDER;
  return vfs.create('root', 'Contacts', { type: 'dir', id: FOLDER }).id;
}
/** Create a contact file in Home/Contacts; returns the contact. */
export function addContact(patch = {}) {
  const c = { name: 'New Contact', email: '', phone: '', company: '', title: '', birthday: '', address: '', note: '', favorite: false, group: '', ...patch };
  const n = vfs.create(ensureDir(), fileName(c.name), { kind: 'contact', content: toText(c) });
  return contact(n.id);
}
/** Rewrite the card; a new name renames the file too (one vfs update). */
export function updateContact(id, patch) {
  const n = vfs.get(id), c = contact(id);
  if (!n || !c) return;
  const next = { ...c, ...patch };
  const up = { content: toText(next) };
  if (next.name !== c.name) {
    const ext = /\.[^.]+$/.exec(n.name)?.[0] || '.vcf';
    up.name = vfs.uniqueName(n.parent, fileName(next.name).replace(/\.vcf$/, ext), id);
  }
  vfs.update(id, up);
}
export function removeContact(id) { if (vfs.get(id)) vfs.remove(id); }

/** Move a card to Home/Trash, remembering where it was (Files can put it back). → bool */
export function trashContact(id) {
  const n = vfs.get(id);
  if (!n) return false;
  const trash = vfs.get('trash') || vfs.ensureFolder('trash');
  if (!trash || trash.type !== 'dir') { vfs.remove(id); return true; }
  const before = n.meta;
  n.meta = { ...(n.meta || {}), trashedFrom: n.parent, trashedName: n.name, trashedAt: Date.now() };
  if (vfs.move(id, trash.id)) return true;
  n.meta = before;
  return false;
}

// ---------------------------------------------------------------------------- duplicates
const normName = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9 ]/g, '').trim();
const digits = s => String(s || '').replace(/\D/g, '').replace(/^00/, '');
function lev(a, b) {
  if (Math.abs(a.length - b.length) > 2) return 3;
  const d = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) { let prev = d[0]; d[0] = i; for (let j = 1; j <= b.length; j++) { const t = d[j]; d[j] = Math.min(d[j] + 1, d[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1)); prev = t; } }
  return d[b.length];
}
/** Why two cards look like the same person ('' if they don't). */
function sameWhy(a, b) {
  if (a.email && b.email && a.email.toLowerCase() === b.email.toLowerCase()) return 'same email';
  if (digits(a.phone).length >= 7 && digits(a.phone) === digits(b.phone)) return 'same phone';
  const x = normName(a.name), y = normName(b.name);
  if (x && y && (x === y || (x.length > 5 && lev(x, y) <= 2))) return 'similar name';
  return '';
}
/** Pairs of cards that are probably the same person: [{ a, b, why }] (a = the fuller card). */
export function findDuplicates() {
  const all = sortedContacts(), out = [], used = new Set();
  const score = c => ['email', 'phone', 'company', 'title', 'birthday', 'address', 'note'].filter(k => c[k]).length;
  for (let i = 0; i < all.length; i++) for (let j = i + 1; j < all.length; j++) {
    const why = sameWhy(all[i], all[j]);
    if (!why || used.has(all[i].id) || used.has(all[j].id)) continue;
    const [a, b] = score(all[j]) > score(all[i]) ? [all[j], all[i]] : [all[i], all[j]];
    out.push({ a, b, why });
    used.add(a.id); used.add(b.id);
  }
  return out;
}
/** The card that merging b into a would give (a's values win; notes are joined). */
export function mergedCard(a, b) {
  const m = { ...a };
  for (const k of ['email', 'phone', 'company', 'title', 'birthday', 'address', 'group']) if (!m[k] && b[k]) m[k] = b[k];
  if (b.note && !String(a.note || '').includes(b.note)) m.note = [a.note, b.note].filter(Boolean).join('\n');
  m.favorite = !!(a.favorite || b.favorite);
  const extra = [...(a.extra || [])];
  for (const l of b.extra || []) if (!extra.includes(l)) extra.push(l);
  if (b.email && a.email && b.email.toLowerCase() !== a.email.toLowerCase()) extra.push(`EMAIL;TYPE=INTERNET:${b.email}`);
  m.extra = extra;
  return m;
}

/** Parse "Name <a@b>, c@d" into [{name, email}] */
export function parseAddresses(s) {
  return String(s || '').split(/[,;]/).map(x => x.trim()).filter(Boolean).map(x => {
    const m = /^(.*)<([^>]+)>$/.exec(x);
    const email = (m ? m[2] : x).trim();
    const c = byEmail(email) || list().find(p => p.name.toLowerCase() === email.toLowerCase());
    if (c) return { name: c.name, email: c.email };
    return { name: m ? m[1].trim().replace(/^"|"$/g, '') : '', email };
  });
}
export const formatAddresses = list => (list || []).map(a => (a.name ? `${a.name} <${a.email}>` : a.email)).join(', ');
