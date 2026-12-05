// iCalendar reader/writer for event files (Home/Calendar/<Calendar>/<Title>.ics). Calendar
// keeps times as local "YYYY-MM-DDTHH:MM" strings and all-day spans with an inclusive end
// day; the file uses floating local DATE-TIMEs and the standard exclusive DTEND for dates.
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
  const e = { uid: '', title: '', start: '', end: '', allDay: false, location: '', notes: '', extra: [] };
  let inEv = false, depth = 0, s = null, en = null, dur = null;
  for (const l of contentLines(text)) {
    if (l.name === 'BEGIN') { if (l.value.trim().toUpperCase() === 'VEVENT' && !inEv) inEv = true; else if (inEv) depth++; continue; }
    if (l.name === 'END') { if (inEv && depth) depth--; else if (inEv && l.value.trim().toUpperCase() === 'VEVENT') break; continue; }
    if (!inEv || depth) continue;
    switch (l.name) {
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
  return e;
}

/** Event fields → a small VCALENDAR with one VEVENT. */
export function toICS(e) {
  const dt = iso => `${compact(iso)}T${iso.slice(11, 13)}${iso.slice(14, 16)}00`;
  const L = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Atelier//Calendar//EN', 'BEGIN:VEVENT', `UID:${e.uid || Math.random().toString(36).slice(2, 10) + '@atelier.example'}`, `SUMMARY:${esc(e.title)}`];
  if (e.allDay) L.push(`DTSTART;VALUE=DATE:${compact(e.start)}`, `DTEND;VALUE=DATE:${compact(shiftDay(e.end < e.start ? e.start : e.end, 1))}`);
  else L.push(`DTSTART:${dt(e.start)}`, `DTEND:${dt(e.end || e.start)}`);
  if (e.location) L.push(`LOCATION:${esc(e.location)}`);
  if (e.notes) L.push(`DESCRIPTION:${esc(e.notes)}`);
  L.push(...(e.extra || []), 'END:VEVENT', 'END:VCALENDAR');
  return L.join('\n') + '\n';
}
