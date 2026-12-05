// iCalendar reader/writer for event files (Home/Calendar/<Calendar>/<Title>.ics). Calendar
// keeps times as local "YYYY-MM-DDTHH:MM" strings and all-day spans with an inclusive end
// day; the file uses floating local DATE-TIMEs and the standard exclusive DTEND for dates.
// Also understood: RRULE (FREQ DAILY/WEEKLY/MONTHLY/YEARLY, INTERVAL, BYDAY, UNTIL, COUNT),
// EXDATE (skipped occurrences), VALARM (display alerts, TRIGGER -PT…), ATTENDEE (CN, PARTSTAT)
// and X-APPLE-TRAVEL-DURATION (travel time before the event).
import { contentLines } from './vcard.js';

const pad = n => String(n).padStart(2, '0');
const esc = s => String(s ?? '').replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/,/g, '\\,').replace(/;/g, '\\;');
const unesc = s => String(s ?? '').replace(/\\([nN,;\\])/g, (_, c) => (c === 'n' || c === 'N' ? '\n' : c));
const local = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;

/** "20261205T100000[Z]" or "20261205" → { iso: local "YYYY-MM-DDTHH:MM", date: bool } */
function readDT(v, params) {
  const m = /^(\d{4})(\d\d)(\d\d)(?:T(\d\d)(\d\d)(\d\d)?(Z)?)?$/.exec(String(v).trim());
  if (!m) return null;
  const [, y, mo, d, hh, mm, , z] = m;
  if (hh == null || /VALUE=DATE(?!-)/.test(params)) return { iso: `${y}-${mo}-${d}T00:00`, date: true };
  if (z) return { iso: local(new Date(Date.UTC(+y, mo - 1, +d, +hh, +mm))), date: false };
  return { iso: `${y}-${mo}-${d}T${hh}:${mm}`, date: false };
}
const shiftDay = (iso, n) => { const [y, m, d] = iso.slice(0, 10).split('-').map(Number); const x = new Date(y, m - 1, d + n); return local(x).slice(0, 10) + 'T00:00'; };
const compact = iso => iso.slice(0, 10).replace(/-/g, '');

/** .ics text → { uid, title, start, end, allDay, location, notes, extra } (first VEVENT). */
export function parseICS(text) {
  const e = { uid: '', title: '', start: '', end: '', allDay: false, location: '', notes: '', rrule: null, exdates: [], alarms: [], travel: 0, attendees: [], extra: [] };
  let inEv = false, depth = 0, s = null, en = null, dur = null, inAlarm = false;
  for (const l of contentLines(text)) {
    if (l.name === 'BEGIN') { const v = l.value.trim().toUpperCase(); if (v === 'VEVENT' && !inEv) inEv = true; else if (inEv) { depth++; if (v === 'VALARM' && depth === 1) inAlarm = true; } continue; }
    if (l.name === 'END') { if (inEv && depth) { depth--; inAlarm = false; } else if (inEv && l.value.trim().toUpperCase() === 'VEVENT') break; continue; }
    if (inAlarm && l.name === 'TRIGGER') { const m = readDur(l.value); if (m != null && m <= 0 && !e.alarms.includes(-m)) e.alarms.push(-m); continue; }
    if (!inEv || depth) continue;
    switch (l.name) {
      case 'RRULE': e.rrule = readRule(l.value); break;
      case 'EXDATE': for (const v of l.value.split(',')) { const d = readDT(v, l.params); if (d) e.exdates.push(d.iso); } break;
      case 'X-APPLE-TRAVEL-DURATION': e.travel = Math.max(0, readDur(l.value) || 0); break;
      case 'ATTENDEE': { const p = rawParams(l.raw); const email = l.value.replace(/^mailto:/i, '').trim(); if (email) e.attendees.push({ name: p.CN || '', email, partstat: (p.PARTSTAT || 'NEEDS-ACTION').toUpperCase(), sent: /^true$/i.test(p['X-ATELIER-SENT'] || '') }); break; }
      case 'UID': e.uid = l.value.trim(); break;
      case 'SUMMARY': e.title = unesc(l.value).trim(); break;
      case 'DTSTART': s = readDT(l.value, l.params); break;
      case 'DTEND': en = readDT(l.value, l.params); break;
      case 'DURATION': dur = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?)?$/.exec(l.value.trim()); break;
      case 'LOCATION': e.location = unesc(l.value).trim(); break;
      case 'DESCRIPTION': e.notes = unesc(l.value); break;
      case 'DTSTAMP': case 'CREATED': case 'LAST-MODIFIED': case 'SEQUENCE': break;
      default: e.extra.push(l.raw);
    }
  }
  if (!s) { const now = new Date(); s = { iso: local(new Date(now.getFullYear(), now.getMonth(), now.getDate())), date: true }; }
  e.allDay = s.date;
  e.start = s.iso;
  if (e.allDay) e.end = en ? shiftDay(en.iso, -1) : dur?.[1] ? shiftDay(s.iso, +dur[1] - 1) : s.iso;
  else if (en) e.end = en.iso;
  else {
    const [y, m, d] = s.iso.slice(0, 10).split('-').map(Number), [hh, mm] = s.iso.slice(11, 16).split(':').map(Number);
    const add = dur ? (+(dur[1] || 0) * 1440 + +(dur[2] || 0) * 60 + +(dur[3] || 0)) : 60;
    e.end = local(new Date(y, m - 1, d, hh, mm + add));
  }
  if (e.end < e.start) e.end = e.start;
  if (!e.title) e.title = 'Untitled Event';
  e.alarms.sort((a, b) => a - b);
  if (e.allDay) e.exdates = e.exdates.map(x => x.slice(0, 10) + 'T00:00');
  return e;
}

/** "-PT15M", "-P1D", "PT1H30M" → minutes (signed), or null. */
function readDur(v) {
  const m = /^([+-])?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(String(v).trim().toUpperCase());
  if (!m) return null;
  const n = (+(m[2] || 0) * 7 + +(m[3] || 0)) * 1440 + +(m[4] || 0) * 60 + +(m[5] || 0);
  return m[1] === '-' ? -n : n;
}
function writeDur(min, neg) {
  const d = Math.floor(min / 1440), h = Math.floor((min % 1440) / 60), m = min % 60;
  let t = '';
  if (h) t += h + 'H';
  if (m || (!h && !d)) t += m + 'M';
  return `${neg ? '-' : ''}P${d ? d + 'D' : ''}${t ? 'T' + t : ''}`;
}
/** Parameters of a raw content line with their original case: { CN: 'Maya', PARTSTAT: 'ACCEPTED' }. */
function rawParams(raw) {
  const out = {};
  let head = '', q = false;
  for (const ch of String(raw)) { if (ch === '"') q = !q; else if (ch === ':' && !q) break; head += ch; }
  for (const m of head.matchAll(/;([A-Za-z-]+)=("[^"]*"|[^;]*)/g)) out[m[1].toUpperCase()] = m[2].replace(/^"|"$/g, '');
  return out;
}
const DAYS = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];
/** RRULE value → { freq, interval, byday: ['MO'…], until: 'YYYY-MM-DD', count } */
function readRule(v) {
  const r = { freq: '', interval: 1, byday: [], until: '', count: 0 };
  for (const part of String(v).trim().split(';')) {
    const [k, val = ''] = part.split('=');
    switch (k.toUpperCase()) {
      case 'FREQ': r.freq = val.toUpperCase(); break;
      case 'INTERVAL': r.interval = Math.max(1, +val || 1); break;
      case 'BYDAY': r.byday = val.toUpperCase().split(',').map(d => d.slice(-2)).filter(d => DAYS.includes(d)); break;
      case 'UNTIL': { const d = readDT(val, ''); r.until = d ? d.iso.slice(0, 10) : ''; break; }
      case 'COUNT': r.count = Math.max(0, +val || 0); break;
    }
  }
  return ['DAILY', 'WEEKLY', 'MONTHLY', 'YEARLY'].includes(r.freq) ? r : null;
}
function writeRule(r) {
  const p = [`FREQ=${r.freq}`];
  if (r.interval > 1) p.push(`INTERVAL=${r.interval}`);
  if (r.freq === 'WEEKLY' && r.byday?.length) p.push(`BYDAY=${r.byday.join(',')}`);
  if (r.until) p.push(`UNTIL=${compact(r.until)}T235959`);
  else if (r.count) p.push(`COUNT=${r.count}`);
  return p.join(';');
}

/** Occurrence starts (local "YYYY-MM-DDTHH:MM") of an event overlapping [from, to) (Dates), EXDATEs removed. */
export function occurrences(e, from, to) {
  const at = iso => { const [y, m, d] = iso.slice(0, 10).split('-').map(Number), [hh, mm] = (iso.slice(11, 16) || '00:00').split(':').map(Number); return new Date(y, m - 1, d, hh, mm); };
  const s0 = at(e.start), len = Math.max(1, at(e.end || e.start) - s0 + (e.allDay ? 864e5 : 0));
  const r = e.rrule;
  if (!r) return s0 < to && s0.getTime() + len > from ? [e.start] : [];
  const until = r.until ? at(r.until + 'T23:59') : null, ex = new Set(e.exdates || []);
  const out = [];
  let n = 0;
  const take = d => {
    if (d < s0) return true;
    if (until && d > until) return false;
    if (r.count && n >= r.count) return false;
    n++;
    if (d >= to) return false;
    const iso = local(d);
    if (d.getTime() + len > from && !ex.has(iso)) out.push(iso);
    return true;
  };
  const H = s0.getHours(), M = s0.getMinutes(), Y = s0.getFullYear(), Mo = s0.getMonth(), D = s0.getDate();
  const wdays = (r.byday?.length ? r.byday.map(x => DAYS.indexOf(x)) : [s0.getDay()]).map(w => (w + 6) % 7).sort((a, b) => a - b);
  for (let i = 0; i < 4000; i++) {
    let cont = true;
    if (r.freq === 'DAILY') cont = take(new Date(Y, Mo, D + i * r.interval, H, M));
    else if (r.freq === 'WEEKLY') {
      const mon = new Date(Y, Mo, D - ((s0.getDay() + 6) % 7) + i * 7 * r.interval);
      for (const wd of wdays) { cont = take(new Date(mon.getFullYear(), mon.getMonth(), mon.getDate() + wd, H, M)); if (!cont) break; }
    } else if (r.freq === 'MONTHLY') {
      const d = new Date(Y, Mo + i * r.interval, D, H, M);
      if (d.getDate() === D) cont = take(d); else if (d >= to) cont = false;
    } else {
      const d = new Date(Y + i * r.interval, Mo, D, H, M);
      if (d.getMonth() === Mo) cont = take(d); else if (d >= to) cont = false;
    }
    if (!cont) break;
  }
  return out;
}

/** Event fields → a small VCALENDAR with one VEVENT. */
export function toICS(e) {
  const dt = iso => `${compact(iso)}T${iso.slice(11, 13)}${iso.slice(14, 16)}00`;
  const L = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Atelier//Calendar//EN', 'BEGIN:VEVENT', `UID:${e.uid || Math.random().toString(36).slice(2, 10) + '@atelier.example'}`, `SUMMARY:${esc(e.title)}`];
  if (e.allDay) L.push(`DTSTART;VALUE=DATE:${compact(e.start)}`, `DTEND;VALUE=DATE:${compact(shiftDay(e.end < e.start ? e.start : e.end, 1))}`);
  else L.push(`DTSTART:${dt(e.start)}`, `DTEND:${dt(e.end || e.start)}`);
  if (e.location) L.push(`LOCATION:${esc(e.location)}`);
  if (e.notes) L.push(`DESCRIPTION:${esc(e.notes)}`);
  if (e.rrule?.freq) {
    L.push(`RRULE:${writeRule(e.rrule)}`);
    if (e.exdates?.length) L.push(e.allDay ? `EXDATE;VALUE=DATE:${e.exdates.map(compact).join(',')}` : `EXDATE:${e.exdates.map(dt).join(',')}`);
  }
  if (e.travel > 0) L.push(`X-APPLE-TRAVEL-DURATION;VALUE=DURATION:${writeDur(e.travel)}`);
  for (const a of e.attendees || []) L.push(`ATTENDEE;CN="${String(a.name || '').replace(/"/g, '')}";ROLE=REQ-PARTICIPANT;PARTSTAT=${a.partstat || 'NEEDS-ACTION'}${a.sent ? ';X-ATELIER-SENT=TRUE' : ''}:mailto:${a.email}`);
  L.push(...(e.extra || []));
  for (const m of e.alarms || []) L.push('BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${esc(e.title)}`, `TRIGGER:${writeDur(m, true)}`, 'END:VALARM');
  L.push('END:VEVENT', 'END:VCALENDAR');
  return L.join('\n') + '\n';
}
