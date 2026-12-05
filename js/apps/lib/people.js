// The address book shared by Contacts, Mail, Messages, Calendar (birthdays) and Companion.
// Every contact is an ordinary vCard file in Home/Contacts (`<Name>.vcf`); the file id is the
// contact id. This module is a façade over those files: it parses them on demand (cached by
// content) and announces changes whenever the vfs touches one of them. All people are
// fictional and all addresses use reserved example domains.
import { vfs } from '../../core/vfs.js';
import { bus } from '../../core/bus.js';
import { load } from '../../core/storage.js';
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
  },
});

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
