// Calendar data as documents. Each calendar is a folder in Home/Calendar (Work, Home,
// Personal…) whose `meta` carries its colour and visibility; each event is an .ics file in
// it (`<Title>.ics`, file id = event id). Moving an event file to another calendar folder
// changes its calendar. View preferences (week start, weekends, hour height, birthdays
// shown) are a tiny store. Birthdays are derived from Contacts and are read-only.
// Repeating events are one file with an RRULE; `expand(from, to)` turns them into occurrences
// (id `<file id>~<YYYY-MM-DDTHH:MM>`, `file` = the file id). Tasks with a due date (kind:task,
// built by Tasks) show up read-only. A module-level scheduler raises VALARM alerts (also with
// no Calendar window open; recomputed after a reload) and delivers simulated invitation replies.
import { vfs } from '../../core/vfs.js';
import { bus } from '../../core/bus.js';
import { load } from '../../core/storage.js';
import { makeStore, isoLocal, parseLocal } from './store.js';
import { parseICS, toICS, occurrences } from './ical.js';
import { people, ME } from './people.js';
import { createMessage, account } from './mailstore.js';

export const FOLDER = 'calendar';
// calendar colours come from the one palette (js/core/colors.js)
const COLORS = ['#3b82f6', '#22c55e', '#8b5cf6', '#f97316', '#14b8a6', '#eab308', '#ef4444', '#64748b'];
const NAMED = { work: '#3b82f6', home: '#22c55e', personal: '#8b5cf6' };
const fileName = t => `${String(t || 'New Event').trim().replace(/\//g, '-') || 'New Event'}.ics`;
const uidFor = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36) + '@atelier.example';

// ---------------------------------------------------------------------------- seed
function sampleEvents() {
  const now = new Date();
  const mon = new Date(now.getFullYear(), now.getMonth(), now.getDate() - ((now.getDay() + 6) % 7));
  const at = (dd, hh, mm = 0) => isoLocal(new Date(mon.getFullYear(), mon.getMonth(), mon.getDate() + dd, hh, mm));
  const e = (cal, title, start, end, extra = {}) => ({ cal, title, start, end, allDay: false, location: '', notes: '', ...extra });
  const who = (name, email, partstat = 'NEEDS-ACTION') => ({ name, email, partstat, sent: partstat !== 'NEEDS-ACTION' });
  return [
    e('work', 'Design review', at(0, 10), at(0, 11, 30), { location: 'Studio', notes: 'Inspector mockups, round two.', alarms: [15],
      attendees: [who('Maya Lindqvist', 'maya@northlight.example', 'ACCEPTED'), who('Theo Martin', 'theo@atelier.example', 'TENTATIVE')] }),
    e('work', 'Roadmap sync', at(1, 14), at(1, 15), { location: 'Room 3', notes: 'Agenda in Project X/Roadmap.doc', alarms: [10],
      attendees: [who('Theo Martin', 'theo@atelier.example', 'ACCEPTED'), who('Aiko Tanaka', 'aiko@kumo.example', 'DECLINED')] }),
    e('personal', 'Climbing', at(3, 19), at(3, 21), { location: 'Boulder gym', travel: 30, rrule: { freq: 'WEEKLY', interval: 1, byday: ['TH'] }, attendees: [who('Tomás Ferreira', 'tomas@ferreira.example', 'ACCEPTED')] }),
    e('work', 'Focus time', at(2, 9), at(2, 12)),
    e('work', 'Lunch with Priya', at(2, 12, 30), at(2, 13, 30), { location: 'Café Lumen', travel: 15, attendees: [who('Priya Raman', 'priya@quarterly.example')] }),
    e('home', 'Groceries', at(4, 17, 30), at(4, 18, 15)),
    e('work', '1:1 Theo', at(4, 11), at(4, 11, 30), { rrule: { freq: 'WEEKLY', interval: 2 } }),
    e('home', 'Sunday lunch at Mum’s', at(6, 13), at(6, 16), { location: 'Mum’s place', travel: 45 }),
    e('personal', 'Essay deadline', at(9, 0), at(9, 0), { allDay: true, notes: 'Send to Priya.', alarms: [1440] }),
    e('personal', 'Weekend in the mountains', at(12, 0), at(13, 0), { allDay: true }),
    e('work', 'Team offsite', at(-5, 0), at(-4, 0), { allDay: true }),
    e('work', 'Standup', at(0, 9, 30), at(0, 9, 45), { rrule: { freq: 'WEEKLY', interval: 1, byday: ['MO', 'TU', 'WE', 'TH', 'FR'] }, exdates: [at(2, 9, 30)], alarms: [5] }),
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
  if (tasks().length) out.push({ id: TASKS, name: 'Tasks', color: '#14b8a6', visible: view.data.settings.tasks !== false, virtual: true });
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
  const ev = { id: n.id, file: n.id, cal, title: x.title, start: x.start, end: x.end, allDay: x.allDay, location: x.location, notes: x.notes, uid: x.uid,
    rrule: x.rrule, exdates: x.exdates, alarms: x.alarms, travel: x.travel, attendees: x.attendees, extra: x.extra };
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
/** An event or an occurrence ("<file>~<start>") by id. */
export function eventById(id) {
  if (!id) return null;
  const [fid, occ] = String(id).split('~');
  const ev = events().find(e => e.id === fid) || eventOf(vfs.get(fid));
  return ev && occ ? occurrence(ev, occ) : ev;
}
/** The file id behind an event, occurrence or task chip (null for birthdays). */
export const fileOf = e => (e ? e.file || null : null);

const DAYMS = 864e5;
/** One occurrence of a repeating event, starting at local `iso`. */
export function occurrence(ev, iso) {
  if (!ev.rrule) return ev;
  const len = parseLocal(ev.end) - parseLocal(ev.start);
  const end = isoLocal(new Date(parseLocal(iso).getTime() + len));
  return { ...ev, id: `${ev.id}~${iso}`, file: ev.id, occ: iso, start: iso, end, recurring: true, master: ev };
}
/** Events and occurrences overlapping [from, to) (Dates). */
export function expand(from, to, list = events()) {
  const out = [];
  for (const ev of list) {
    if (!ev.rrule) { const s = parseLocal(ev.start), e = parseLocal(ev.end).getTime() + (ev.allDay ? DAYMS : 0); if (s < to && Math.max(e, s.getTime() + 1) > from) out.push(ev); continue; }
    for (const iso of occurrences(ev, from, to)) out.push(occurrence(ev, iso));
  }
  return out;
}
const RLABEL = { DAILY: 'day', WEEKLY: 'week', MONTHLY: 'month', YEARLY: 'year' };
const DLABEL = { MO: 'Mon', TU: 'Tue', WE: 'Wed', TH: 'Thu', FR: 'Fri', SA: 'Sat', SU: 'Sun' };
/** "Every week on Mon, Wed" · "Every 2 weeks" · "Every day, 5 times" */
export function describeRule(r) {
  if (!r) return 'Never';
  let t = r.interval > 1 ? `Every ${r.interval} ${RLABEL[r.freq]}s` : `Every ${RLABEL[r.freq]}`;
  if (r.freq === 'WEEKLY' && r.byday?.length) t = r.byday.length === 5 && !r.byday.some(d => d === 'SA' || d === 'SU') && r.interval === 1 ? 'Every weekday' : `${t} on ${r.byday.map(d => DLABEL[d]).join(', ')}`;
  if (r.until) t += `, until ${parseLocal(r.until).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })}`;
  else if (r.count) t += `, ${r.count} times`;
  return t;
}

// Extra derived properties of event files (besides the built-ins in js/core/extractors.js):
// attendees (names and addresses), repeats (daily…yearly), alerts (minutes before), travel.
vfs.registerExtractor('event', n => {
  const x = parseICS(n.content);
  return { attendees: x.attendees.flatMap(a => [a.name, a.email].filter(Boolean)), repeats: x.rrule ? x.rrule.freq.toLowerCase() : '', alerts: x.alarms.length ? x.alarms : undefined, travel: x.travel || undefined };
});
vfs.describeProp('attendees', { label: 'Invitees', type: 'list' });
vfs.describeProp('repeats', { label: 'Repeats', type: 'text', values: ['daily', 'weekly', 'monthly', 'yearly'] });
vfs.describeProp('alerts', { label: 'Alerts', type: 'list' });
vfs.describeProp('travel', { label: 'Travel time', type: 'number' });

// ---------------------------------------------------------------------------- tasks
export const TASKS = 'tasks';
let taskCache = null, taskIds = new Set();
/** Tasks with a due date (Tasks app files, kind:task with derived `due` and `done`). */
export function tasks() {
  if (taskCache) return taskCache;
  let nodes = [];
  try { nodes = vfs.root() ? vfs.query('kind:task') : []; } catch { nodes = []; }
  taskIds = new Set(nodes.map(n => n.id));
  const out = [];
  for (const n of nodes) {
    const p = vfs.props(n);
    const due = typeof p.due === 'number' ? isoLocal(new Date(p.due)) : String(p.due || '');
    if (!/^\d{4}-\d\d-\d\d/.test(due)) continue;
    const timed = /T\d\d:\d\d/.test(due) && due.slice(11, 16) !== '00:00';
    const start = due.slice(0, 10) + 'T' + (timed ? due.slice(11, 16) : '00:00');
    const end = timed ? isoLocal(new Date(parseLocal(start).getTime() + 30 * 6e4)) : start;
    out.push({ id: 'task-' + n.id, file: n.id, cal: TASKS, title: p.title || n.name.replace(/\.[^.]+$/, ''), start, end, allDay: !timed, readOnly: true, task: true, done: !!p.done, location: '', notes: '' });
  }
  return (taskCache = out);
}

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
  // Tasks (their due dates) are shown too: any change to a task file refreshes them.
  const tn = e?.id ? vfs.get(e.id) : null;
  if (!e || e.type === 'reset' || taskIds.has(e.id) || tn?.kind === 'task') { const had = !!taskCache?.length; taskCache = null; calCache = null; if (had || tasks().length) { fire({ type: 'tasks' }); } }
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
  return vfs.create(dir, name, { type: 'dir', meta: { calendar: true, color: ['#f97316', '#14b8a6', '#eab308', '#ef4444', '#64748b'][i % 5], visible: true } });
}
/** Colour / visibility of a calendar (folder meta) or of Birthdays (view prefs). */
export function setCalendar(id, patch) {
  if (id === BIRTHDAYS) { if ('visible' in patch) { view.data.settings.birthdays = patch.visible; view.commit({}); } return; }
  if (id === TASKS) { if ('visible' in patch) { view.data.settings.tasks = patch.visible; view.commit({}); } return; }
  const n = vfs.get(id);
  if (n) vfs.update(id, { meta: { ...n.meta, calendar: true, ...patch } });
}

// ---------------------------------------------------------------------------- invitations
const sched = makeStore('calalerts', () => ({ fired: {}, pending: [] }));
const fmtWhen = ev => {
  const d = parseLocal(ev.start);
  return d.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' }) + (ev.allDay ? ' (all day)' : ', ' + d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' }));
};
const STATUS = { ACCEPTED: 'Accepted', DECLINED: 'Declined', TENTATIVE: 'Maybe' };
/** Mail an invitation (.eml in Sent with the event's .ics attached) to every invitee not yet
 *  invited (or to all with `all`); simulated replies arrive in the Inbox a little later. */
export function sendInvitations(fileId, { all = false } = {}) {
  const n = vfs.get(fileId), ev = eventOf(n);
  if (!ev) return 0;
  const to = ev.attendees.filter(a => all || !a.sent);
  if (!to.length) return 0;
  const attendees = ev.attendees.map(a => (to.includes(a) ? { ...a, sent: true, partstat: all ? 'NEEDS-ACTION' : a.partstat } : a));
  updateEvent(fileId, { attendees });
  const ics = vfs.get(fileId).content;
  createMessage('sent', {
    from: { name: ME.name, email: ME.email }, to: to.map(a => ({ name: a.name, email: a.email })), read: true,
    subject: `Invitation: ${ev.title}`,
    body: `You are invited to “${ev.title}”.\n\n${fmtWhen(ev)}${ev.location ? '\n' + ev.location : ''}${ev.rrule ? '\n' + describeRule(ev.rrule) : ''}\n\nThe event is attached — open it to add it to your calendar.\n\n${ME.name}`,
    attachments: [{ name: n.name.replace(/\.[^.]+$/, '') + '.ics', kind: 'event', content: ics }],
  });
  if (account()?.simulate !== false) {
    const now = Date.now();
    to.forEach((a, i) => {
      const r = Math.random(), status = r < 0.62 ? 'ACCEPTED' : r < 0.82 ? 'TENTATIVE' : 'DECLINED';
      sched.data.pending.push({ file: fileId, uid: ev.uid, email: a.email, name: a.name, status, title: ev.title, at: now + 3500 + i * 2600 + Math.random() * 3000 });
    });
    sched.commit({});
  }
  return to.length;
}
/** A simulated reply: an "Accepted: …" mail in the Inbox and the invitee's PARTSTAT in the file. */
function deliverReply(p) {
  const ev = eventOf(vfs.get(p.file)) || events().find(e => e.uid === p.uid);
  if (!ev) return;
  const a = ev.attendees.find(x => x.email.toLowerCase() === p.email.toLowerCase());
  if (!a) return;
  updateEvent(ev.id, { attendees: ev.attendees.map(x => (x === a ? { ...x, partstat: p.status, sent: true } : x)) });
  const first = (p.name || p.email).split(' ')[0];
  const line = { ACCEPTED: 'Count me in — see you there.', TENTATIVE: 'I might make it; I’ll confirm closer to the day.', DECLINED: 'Sorry, I can’t make it this time.' }[p.status];
  createMessage('inbox', {
    from: { name: p.name, email: p.email }, to: [{ name: ME.name, email: ME.email }], read: false,
    subject: `${STATUS[p.status]}: ${p.title}`,
    body: `${first} has ${p.status === 'TENTATIVE' ? 'tentatively accepted' : STATUS[p.status].toLowerCase()} your invitation to “${p.title}”.\n\n${line}\n\n${first}`,
  });
}

// ---------------------------------------------------------------------------- alerts
const GRACE = 15 * 6e4; // alerts missed by up to 15 minutes (e.g. during a reload) still show
const alertTime = (o, m) => parseLocal(o.allDay ? o.start.slice(0, 10) + 'T09:00' : o.start).getTime() - m * 6e4;
export const ALERTS = [{ value: 0, label: 'At time of event' }, { value: 5, label: '5 minutes before' }, { value: 15, label: '15 minutes before' }, { value: 30, label: '30 minutes before' }, { value: 60, label: '1 hour before' }, { value: 1440, label: '1 day before' }];
function fireAlert(o, m) {
  const t0 = parseLocal(o.start), mins = Math.round((t0 - Date.now()) / 6e4);
  const body = o.allDay ? (m >= 1440 ? 'Tomorrow · all day' : 'Today · all day')
    : (mins <= 0 ? 'Now' : mins < 60 ? `In ${mins} min` : t0.toLocaleString(undefined, { weekday: 'short', hour: '2-digit', minute: '2-digit' })) + (o.location ? ' · ' + o.location : '');
  import('../../core/notify.js').then(({ notify }) => notify({ title: o.title, body, app: 'calendar', open: { app: 'calendar', params: { event: o.id, date: o.start.slice(0, 10), view: 'day' } }, nodeId: o.file }))
    .catch(err => console.warn('[calendar] alert', err));
}
function tick() {
  if (!vfs.root()) return;
  const now = Date.now(), d = sched.data;
  let dirty = false;
  // simulated invitation replies that are due
  const due = d.pending.filter(p => p.at <= now);
  if (due.length) { d.pending = d.pending.filter(p => p.at > now); due.forEach(deliverReply); dirty = true; }
  // alerts: occurrences starting within the next day (+ the longest alert), minus the grace window
  const list = events().filter(e => e.alarms?.length);
  if (list.length) {
    const max = Math.max(...list.flatMap(e => e.alarms));
    for (const o of expand(new Date(now - GRACE - DAYMS), new Date(now + (max + 60) * 6e4 + DAYMS), list)) {
      for (const m of o.alarms) {
        const t = alertTime(o, m), key = `${o.id}|${m}`;
        if (t <= now && t > now - GRACE && !d.fired[key]) { d.fired[key] = now; dirty = true; fireAlert(o, m); }
      }
    }
  }
  for (const k in d.fired) if (now - d.fired[k] > 3 * DAYMS) { delete d.fired[k]; dirty = true; }
  if (dirty) sched.commit({});
}
setTimeout(() => { tick(); setInterval(tick, 4000); }, 2500);
