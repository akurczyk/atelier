// Companion intents: agenda, adding and deleting events.
import { wm } from '../../../core/wm.js';
import { events as calEvents } from '../calstore.js';
import { norm, cut, trimQ, cap, esc, lead, others, findContact, parseWhen, cutSpans, fmtDay, fmtMin, iso, area } from '../brain.js';

const def = area(60);
function calendarData() { return { events: calEvents() }; } // .ics files in Home/Calendar
async function calendarWin(agent, date) {
  let w = others(agent).find(x => x.appId === 'calendar');
  if (w) { wm.focus(w.id); return w; }
  w = await agent.step('Opening Calendar…', () => wm.open('calendar', { date: iso(date), view: 'week' }), { done: 'Opened Calendar', target: x => ({ win: x.id }), icon: 'calendar' });
  return w;
}

// --- calendar (before "open", since "add … tomorrow" mentions dates) ---------------------
def('agenda', s => /\b(what'?s|what is|what do i have|anything|show( me)?|list)\b.*\b(calendar|schedule|agenda|planned|on|coming up|up next|today|tomorrow|this week|meetings?|events?)\b/.test(s) && /\b(calendar|schedule|agenda|today|tomorrow|this week|week|meetings?|events?|planned|coming up|next)\b/.test(s) && !/\b(open|in my|folder|files?|weather)\b/.test(s) || /^(am i free|do i have (any )?(meetings|plans|anything)|co mam (dzis|jutro|w kalendarzu)|plan dnia)/.test(s), (m, agent) => {
  const s = agent.text;
  const data = calendarData();
  if (!data) { agent.say('I couldn’t read the calendar right now.'); return; }
  const w = parseWhen(s);
  const now = new Date();
  let from = w.date || new Date(now.getFullYear(), now.getMonth(), now.getDate()), days = 1;
  if (/\b(this week|week|tydzien)\b/.test(s)) days = 7;
  if (/\b(next|upcoming|coming up|nastepne)\b/.test(s) && !w.date) days = 14;
  const to = new Date(from.getFullYear(), from.getMonth(), from.getDate() + days);
  const evs = data.events.map(e => ({ ...e, d: new Date(e.start) })).filter(e => {
    const st = new Date(e.start.replace('T', ' ').replace(/-/g, '/'));
    e.d = st; return st >= from && st < to && (days < 14 || st >= now);
  }).sort((a, b) => a.d - b.d);
  const when = days === 7 ? 'this week' : days === 14 ? 'coming up' : fmtDay(from);
  if (!evs.length) { agent.say(`Nothing on your calendar ${when}. 🌿`); agent.chips([`Add focus time ${days === 1 ? fmtDay(from) : 'tomorrow'} at 9am`]); return; }
  const list = (days === 14 ? evs.slice(0, 3) : evs);
  agent.say(`${days === 14 ? 'Coming up' : cap(when)}:\n\n` + list.map(e => `• ${days > 1 ? e.d.toLocaleDateString(undefined, { weekday: 'short' }) + ' ' : ''}${e.allDay ? 'all day' : e.d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })} — **${esc(e.title)}**${e.location ? ` · ${esc(e.location)}` : ''}`).join('\n'));
  agent.chips([{ label: 'Open Calendar', ask: 'open calendar' }]);
});
function parseEvent(s, raw) {
  if (/^(?:write|take|jot|note|e-?mail|mail|message|text|tell|ask|send|draft|compose|search|google|look up|napisz|wyslij|zanotuj|open|play|what|show)\b/.test(s)) return null;
  const verb = /^(?:please\s+)?(?:can you\s+)?(add|schedule|book|create|put|plan|set up|make|new|dodaj|zaplanuj|wpisz|remind me)\b/.test(s);
  const kw = /\b(event|meeting|appointment|calendar|wydarzenie|spotkanie|kalendarz\w*)\b/.test(s);
  const w = parseWhen(s);
  if (!(verb && (kw || w.date || w.min != null)) && !(kw && (w.date || w.min != null)) && !(w.date && w.min != null && s.split(' ').length <= 12)) return null;
  if (/^remind me/.test(s) && w.min == null) return null;
  let title = cutSpans(raw, w.spans);
  title = title.replace(/^(please\s+)?(can you\s+)?(add|schedule|book|create|put|plan|set up|make|new|dodaj|zaplanuj|wpisz|remind me)\s+(to\s+)?/i, '');
  const noun = /^(?:an?\s+)?(?:new\s+)?(event|meeting|appointment|call|wydarzenie|spotkanie)\b/i.exec(title)?.[1];
  title = title.replace(/^(an?\s+)?(new\s+)?(event|meeting|appointment|wydarzenie|spotkanie)\b\s*(called|named|titled|for|about|:)?\s*/i, '')
    .replace(/\s*\b(to|in|on|into|onto|do|w)\s+(my|the)?\s*(calendar|kalendarz\w*)\b/i, '').replace(/\s*\b(an?\s+)?(event|meeting)\s*$/i, '').replace(/[,.;]+\s*$/, '').trim();
  let location = '';
  const lm = /\s+(?:at|in|@)\s+((?:the\s+)?[A-ZÀ-Ž][\w’'À-ž]*(?:\s+[A-ZÀ-Ž0-9][\w’'À-ž]*)*)\s*$/.exec(title);
  if (lm && !/^(the\s+)?(morning|afternoon|evening)$/i.test(lm[1])) { location = lm[1]; title = title.slice(0, lm.index).trim(); }
  title = title.replace(/\s+(on|at|for|from)$/i, '').trim();
  if (noun && /^(with|z|ze)\s/i.test(title)) title = noun + ' ' + title;
  if (!title) title = 'New Event';
  return { title: cap(title), location, ...w };
}
def('event', (s, raw) => parseEvent(s, raw), async (e, agent) => {
  const now = new Date();
  let date = e.date || new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const t = norm(e.title);
  let min = e.min, allDay = false;
  if (min == null) {
    if (/breakfast|sniadan/.test(t)) min = 510; else if (/lunch|obiad/.test(t)) min = 750; else if (/coffee|kaw/.test(t)) min = 900; else if (/dinner|kolacj/.test(t)) min = 1140;
    else if (/birthday|holiday|trip|vacation|deadline|urodzin|wakacj|day off/.test(t)) allDay = true;
    else min = e.date ? 540 : Math.min(23 * 60, (now.getHours() + 1) * 60);
  }
  const dur = e.dur || (/lunch|dinner/.test(t) ? 60 : /coffee|call|standup|1:1/.test(t) ? 30 : 60);
  const w = await calendarWin(agent, date);
  if (!w?.inst?.addEvent) { agent.say('Calendar didn’t respond — please try again.'); return; }
  await agent.step(`Adding “${e.title}” to Calendar…`, () => {
    w.inst.go?.(date, w.inst.view === 'month' ? 'month' : 'week');
    const x = w.inst.addEvent({ date, startMin: allDay ? 0 : min, endMin: allDay ? 0 : Math.min(24 * 60, min + dur), allDay, title: e.title, location: e.location });
    wm.focus(w.id);
    return x;
  }, {
    done: `Added “${e.title}” · ${fmtDay(date)}${allDay ? '' : ' ' + fmtMin(min)}`, icon: 'calendar', target: () => ({ win: w.id }),
    undo: x => wm.list().find(y => y.appId === 'calendar')?.inst.removeEvent(x.id),
  });
  agent.setLast(w);
  agent.say(lead(agent, `**${esc(e.title)}** is on your calendar ${fmtDay(date)}${allDay ? ' (all day)' : ` at ${fmtMin(min)}–${fmtMin(Math.min(24 * 60 - 1, min + dur))}`}${e.location ? ` at ${esc(e.location)}` : ''}.`));
  if (/\bwith\s+(\w+)/i.test(e.title)) { const c = findContact(/\bwith\s+(\w+)/i.exec(e.title)[1]); if (c) agent.chips([{ label: `Email ${c.name.split(' ')[0]} about it`, ask: `email ${c.name.split(' ')[0]} about ${e.title} ${fmtDay(date)}${allDay ? '' : ' at ' + fmtMin(min)}` }, { label: `Text ${c.name.split(' ')[0]}`, ask: `text ${c.name.split(' ')[0]}: ${e.title} ${fmtDay(date)}${allDay ? '' : ' at ' + fmtMin(min)}?` }]); }
});
def('delevent', (s, raw) => { const m = /^(?:please\s+)?(?:delete|remove|cancel|usun|odwolaj)\s+(?:the\s+|my\s+)?(?:event\s+|meeting\s+|appointment\s+)?["“]?(.+?)["”]?(?:\s+(?:event|meeting))?(?:\s+(?:from|in|z)\s+(?:my\s+|the\s+)?(?:calendar|kalendarza))?$/d.exec(s); return m && /\b(calendar|event|meeting|appointment|kalendarz)/.test(s) ? trimQ(cut(m, raw, 1)) : null; }, async (q, agent) => {
  const data = calendarData();
  const ev = data?.events.find(e => norm(e.title) === norm(q)) || data?.events.find(e => norm(e.title).includes(norm(q)));
  if (!ev) { agent.say(`I couldn’t find an event called “${q}”.`); return; }
  if (!(await agent.confirm({ title: `Delete “${ev.title}”?`, message: new Date(ev.start).toLocaleString(), ok: 'Delete', danger: true }))) { agent.say('Okay, kept it.'); return; }
  const d = new Date(ev.start);
  const w = await calendarWin(agent, d);
  const snap = { ...ev };
  await agent.step(`Deleting “${ev.title}”…`, () => w.inst.removeEvent(ev.id), {
    done: `Deleted “${ev.title}”`, icon: 'trash',
    undo: () => { const { id, ...fields } = snap; wm.list().find(y => y.appId === 'calendar')?.inst.addEvent({ ...fields, date: new Date(snap.start), endMin: 60 }); },
  });
});
