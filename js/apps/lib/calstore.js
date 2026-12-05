// Calendar data as documents. Each calendar is a folder in Home/Calendar (Work, Home,
// Personal…) whose `meta` carries its colour and visibility; each event is an .ics file in
// it (`<Title>.ics`, file id = event id). Moving an event file to another calendar folder
// changes its calendar. View preferences (week start, weekends, hour height, birthdays
// shown) are a tiny store. Birthdays are derived from Contacts and are read-only.
import { vfs } from '../../core/vfs.js';
import { bus } from '../../core/bus.js';
import { load } from '../../core/storage.js';
import { makeStore, isoLocal } from './store.js';
import { parseICS, toICS } from './ical.js';
import { people } from './people.js';

export const FOLDER = 'calendar';
const COLORS = ['#3b82f6', '#10b981', '#8b5cf6', '#f97316', '#06b6d4', '#eab308', '#ef4444', '#64748b'];
const NAMED = { work: '#3b82f6', home: '#10b981', personal: '#8b5cf6' };
const fileName = t => `${String(t || 'New Event').trim().replace(/\//g, '-') || 'New Event'}.ics`;
const uidFor = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36) + '@atelier.example';

// ---------------------------------------------------------------------------- seed
function sampleEvents() {
  const now = new Date();
  const mon = new Date(now.getFullYear(), now.getMonth(), now.getDate() - ((now.getDay() + 6) % 7));
  const at = (dd, hh, mm = 0) => isoLocal(new Date(mon.getFullYear(), mon.getMonth(), mon.getDate() + dd, hh, mm));
  const e = (cal, title, start, end, extra = {}) => ({ cal, title, start, end, allDay: false, location: '', notes: '', ...extra });
  return [
    e('work', 'Design review', at(0, 10), at(0, 11, 30), { location: 'Studio', notes: 'Inspector mockups, round two.' }),
    e('work', 'Roadmap sync', at(1, 14), at(1, 15), { location: 'Room 3', notes: 'Agenda in Project X/Roadmap.doc' }),
    e('personal', 'Climbing', at(3, 19), at(3, 21), { location: 'Boulder gym' }),
    e('work', 'Focus time', at(2, 9), at(2, 12)),
    e('work', 'Lunch with Priya', at(2, 12, 30), at(2, 13, 30), { location: 'Café Lumen' }),
    e('home', 'Groceries', at(4, 17, 30), at(4, 18, 15)),
    e('work', '1:1 Theo', at(4, 11), at(4, 11, 30)),
    e('home', 'Sunday lunch at Mum’s', at(6, 13), at(6, 16), { location: 'Mum’s place' }),
    e('personal', 'Essay deadline', at(9, 0), at(9, 0), { allDay: true, notes: 'Send to Priya.' }),
    e('personal', 'Weekend in the mountains', at(12, 0), at(13, 0), { allDay: true }),
    e('work', 'Team offsite', at(-5, 0), at(-4, 0), { allDay: true }),
    e('work', 'Standup', at(7, 9, 30), at(7, 9, 45)),
    e('work', 'Design review', at(7, 10), at(7, 11, 30)),
  ];
}
const OLD = () => { const d = load('calendar', null); return d && Array.isArray(d.events) ? d : null; }; // the pre-file store, if any

vfs.registerFolder({
  id: FOLDER, name: 'Calendar',
  fill(dir, add) {
    const old = OLD();
    const cals = (old?.calendars || [{ id: 'work', name: 'Work' }, { id: 'home', name: 'Home' }, { id: 'personal', name: 'Personal' }]).filter(c => !c.virtual);
    const ids = {};
    cals.forEach((c, i) => {
      ids[c.id] = add(dir, c.name, { type: 'dir', id: 'cal-' + c.id, meta: { calendar: true, color: c.color || NAMED[c.id] || COLORS[i % COLORS.length], visible: c.visible !== false } }).id;
    });
    const used = new Map();
    for (const ev of old?.events || sampleEvents()) {
      const parent = ids[ev.cal] || Object.values(ids)[0] || dir;
      const set = used.get(parent) || new Set(); used.set(parent, set);
      let name = fileName(ev.title);
      for (let i = 2; set.has(name.toLowerCase()); i++) name = fileName(`${ev.title} ${i}`);
      set.add(name.toLowerCase());
      add(parent, name, { kind: 'event', content: toICS({ ...ev, uid: uidFor() }) });
    }
  },
});

export const view = makeStore('calview', () => {
  const s = OLD()?.settings;
  const bd = OLD()?.calendars?.find(c => c.id === 'birthdays');
  return { settings: { weekStart: 1, weekends: true, hourH: 44, ...s, birthdays: bd ? bd.visible !== false : true } };
});

// ---------------------------------------------------------------------------- reading
let ensured = false;
function root() {
  if (!vfs.root()) return null;
  if (!ensured) { ensured = true; vfs.ensureFolder(FOLDER); }
  return vfs.get(FOLDER);
}
export const BIRTHDAYS = 'birthdays';

/** Calendars: the folders in Home/Calendar, plus Home/Calendar itself when it holds loose events (or no folders exist). */
let calCache = null, evCache = null, known = new Set([FOLDER]); // ids we show: a vfs event about one of them is ours
export function calendars() {
  if (calCache) return calCache;
  const r = root();
  const out = [];
  if (r) {
    vfs.children(FOLDER).filter(n => n.type === 'dir').forEach((n, i) => out.push({ id: n.id, name: n.name, color: n.meta?.color || NAMED[n.name.toLowerCase()] || COLORS[i % COLORS.length], visible: n.meta?.visible !== false }));
    if (!out.length || vfs.children(FOLDER).some(n => n.kind === 'event')) out.push({ id: FOLDER, name: 'Calendar', color: r.meta?.color || '#64748b', visible: r.meta?.visible !== false });
  }
  out.push({ id: BIRTHDAYS, name: 'Birthdays', color: '#ec4899', visible: view.data.settings.birthdays !== false, virtual: true });
  out.forEach(c => known.add(c.id));
  return (calCache = out);
}
export const calOf = id => calendars().find(c => c.id === id) || calendars()[0];

const parsed = new Map(); // node id → { content, event }
/** The event of a file node (cal = its top-level folder under Home/Calendar). */
export function eventOf(n) {
  if (!n || n.type === 'dir' || n.kind !== 'event') return null;
  let cal = null, last = null;
  for (let p = vfs.get(n.parent); p; p = vfs.get(p.parent)) { if (p.id === FOLDER) { cal = last || FOLDER; break; } last = p.id; }
  const hit = parsed.get(n.id);
  if (hit && hit.content === n.content && hit.event.cal === cal) return hit.event;
  const x = parseICS(n.content);
  const ev = { id: n.id, cal, title: x.title, start: x.start, end: x.end, allDay: x.allDay, location: x.location, notes: x.notes, uid: x.uid, extra: x.extra };
  parsed.set(n.id, { content: n.content, event: ev });
  return ev;
}
/** All event files below Home/Calendar. */
export function events() {
  if (evCache) return evCache;
  const out = [], walk = id => vfs.children(id).forEach(n => (n.type === 'dir' ? walk(n.id) : n.kind === 'event' && out.push(eventOf(n))));
  if (root()) walk(FOLDER);
  out.forEach(e => known.add(e.id));
  return (evCache = out);
}
export const eventById = id => events().find(e => e.id === id) || eventOf(vfs.get(id));

/** Birthdays from Contacts: read-only all-day events. */
export function birthdays(y0, y1) {
  const out = [];
  for (const c of people.data.list) {
    if (!/^\d{4}-\d\d-\d\d$/.test(c.birthday || '')) continue;
    for (let y = y0; y <= y1; y++) {
      const d = `${y}${c.birthday.slice(4)}T00:00`;
      out.push({ id: `bd-${c.id}-${y}`, cal: BIRTHDAYS, title: `${c.name.split(' ')[0]}’s birthday`, start: d, end: d, allDay: true, readOnly: true, contactId: c.id, location: '', notes: `${c.name} turns ${y - +c.birthday.slice(0, 4)}.` });
    }
  }
  return out;
}

// ---------------------------------------------------------------------------- changes
function relevant(e) {
  if (!e || e.type === 'reset') return true;
  if (e.id === FOLDER || known.has(e.id)) return true;
  const n = vfs.get(e.id);
  return !!n && vfs.isAncestor(FOLDER, n.id);
}
const fire = d => bus.emit('calendar', d);
bus.on('vfs', e => {
  if (e?.type === 'reset') ensured = false;
  const n = e?.type === 'rename' ? vfs.get(e.id) : null;
  if (relevant(e)) {
    calCache = evCache = null;
    known = new Set([FOLDER]); events(); calendars();
    // Renaming an event file in Files or Terminal retitles the event (SUMMARY follows the name).
    const ev = n && n.kind === 'event' ? eventOf(n) : null;
    if (ev) {
      const base = n.name.replace(/\.[^.]+$/, '').trim();
      if (base && base !== ev.title && !new RegExp(`^${ev.title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} \\d+$`).test(base)) { vfs.update(n.id, { content: toICS({ ...ev, title: base }) }); return; }
    }
    fire(e);
  }
});
people.on(() => fire({ type: 'people' }));
view.on(() => { calCache = null; fire({ type: 'view' }); });

/** Subscribe to calendar changes (events, calendars, birthdays, view prefs). */
export const onChange = fn => bus.on('calendar', fn);

// ---------------------------------------------------------------------------- writing
function ensureRoot() {
  if (root()) return FOLDER;
  return vfs.create('root', 'Calendar', { type: 'dir', id: FOLDER }).id;
}
/** A writable calendar folder: `id` if it exists, else the first visible one. */
export function defaultCal(id) {
  const cals = calendars().filter(c => !c.virtual);
  return (cals.find(c => c.id === id) || cals.find(c => c.visible) || cals[0])?.id || ensureRoot();
}
/** Create an event file; returns the event. */
export function createEvent(fields) {
  const cal = defaultCal(fields.cal);
  const ev = { title: 'New Event', start: '', end: '', allDay: false, location: '', notes: '', ...fields, uid: fields.uid || uidFor() };
  const dir = vfs.get(cal) ? cal : ensureRoot();
  const n = vfs.create(dir, fileName(ev.title), { kind: 'event', content: toICS(ev) });
  return eventOf(n);
}
/** Rewrite an event file. A new title renames it; a new `cal` moves it to that calendar's folder. */
export function updateEvent(id, patch) {
  const n = vfs.get(id), ev = eventOf(n);
  if (!ev) return null;
  const next = { ...ev, ...patch };
  if (patch.cal && patch.cal !== ev.cal && vfs.get(patch.cal)?.type === 'dir') vfs.move(id, patch.cal);
  const up = { content: toICS(next) };
  if (next.title !== ev.title) {
    const ext = /\.[^.]+$/.exec(n.name)?.[0] || '.ics';
    up.name = vfs.uniqueName(n.parent, fileName(next.title).replace(/\.ics$/, ext), id);
  }
  if (up.content !== n.content || up.name) vfs.update(id, up);
  return eventOf(vfs.get(id));
}
export function removeEvent(id) { if (vfs.get(id)) vfs.remove(id); }

/** A new calendar is a new folder in Home/Calendar. */
export function createCalendar(name) {
  const dir = ensureRoot();
  const i = vfs.children(dir).filter(n => n.type === 'dir').length;
  return vfs.create(dir, name, { type: 'dir', meta: { calendar: true, color: ['#f97316', '#06b6d4', '#eab308', '#ef4444', '#64748b'][i % 5], visible: true } });
}
/** Colour / visibility of a calendar (folder meta) or of Birthdays (view prefs). */
export function setCalendar(id, patch) {
  if (id === BIRTHDAYS) { if ('visible' in patch) { view.data.settings.birthdays = patch.visible; view.commit({}); } return; }
  const n = vfs.get(id);
  if (n) vfs.update(id, { meta: { ...n.meta, calendar: true, ...patch } });
}
