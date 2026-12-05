// Contacts store shared by Contacts, Mail and Messages. All people are fictional and
// all addresses use reserved example domains.
import { makeStore, newId } from './store.js';

export const ME = { id: 'me', name: 'Alex Morgan', email: 'alex@atelier.example' };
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

export const people = makeStore('contacts', () => ({ me: { ...ME }, list: SEED.map(c => ({ ...c })) }));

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

export const me = () => people.data.me;
export const contact = id => people.data.list.find(c => c.id === id) || null;
export const byEmail = email => people.data.list.find(c => c.email && c.email.toLowerCase() === String(email || '').toLowerCase()) || null;
export const sortedContacts = () => [...people.data.list].sort((a, b) => a.name.localeCompare(b.name));
export function nameFor(addr) {
  if (!addr) return '';
  if (addr.email && addr.email === me().email) return me().name;
  return byEmail(addr.email)?.name || addr.name || addr.email;
}
export function addContact(patch = {}) {
  const c = { id: newId('c'), name: 'New Contact', email: '', phone: '', company: '', title: '', birthday: '', address: '', note: '', favorite: false, group: '', ...patch };
  people.data.list.push(c);
  people.commit({ id: c.id, type: 'add' });
  return c;
}
export function updateContact(id, patch) {
  const c = contact(id);
  if (!c) return;
  Object.assign(c, patch);
  people.commit({ id, type: 'update' });
}
export function removeContact(id) {
  people.data.list = people.data.list.filter(c => c.id !== id);
  people.commit({ id, type: 'remove' });
}
/** Parse "Name <a@b>, c@d" into [{name, email}] */
export function parseAddresses(s) {
  return String(s || '').split(/[,;]/).map(x => x.trim()).filter(Boolean).map(x => {
    const m = /^(.*)<([^>]+)>$/.exec(x);
    const email = (m ? m[2] : x).trim();
    const c = byEmail(email) || people.data.list.find(p => p.name.toLowerCase() === email.toLowerCase());
    if (c) return { name: c.name, email: c.email };
    return { name: m ? m[1].trim().replace(/^"|"$/g, '') : '', email };
  });
}
export const formatAddresses = list => (list || []).map(a => (a.name ? `${a.name} <${a.email}>` : a.email)).join(', ');
