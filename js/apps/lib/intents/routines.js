// Routines: scheduled Companion tasks as documents — readable `.routine` files in
// Home/Companion/Routines:
//
//   Name: Tidy Downloads
//   Schedule: every Monday 09:00        (every day / weekday / weekend / <weekday> HH:MM, or "at login")
//   Enabled: yes
//   Last run: 2026-12-01 09:00
//
//   Steps:
//   - tidy Downloads
//
// Each step is a Companion prompt. This module owns the format, the schedule maths and the
// intents ("every Monday tidy Downloads", "run my Tidy Downloads routine", "list my routines");
// the scheduler that runs due routines and posts into the "Routines" chat lives in
// js/apps/assistant.js, which registers itself with `setRoutineRunner`.
import { vfs } from '../../../core/vfs.js';
import { stamp } from '../chatfile.js';
import { norm, cut, trimQ, cap, plural, esc, lead, keepWhole, planOf, area } from '../brain.js';

export const DIR = 'routines';
const DAYN = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const DAY_RE = '(?:day|weekday|weekend|morning|evening|night|sun|mon|tue|tues|wed|thu|thur|thurs|fri|sat)(?:day|nesday|rsday|urday|sday)?s?';
const TIME_RE = '(\\d{1,2})(?:[:.](\\d\\d))?\\s*(am|pm)?';

vfs.registerKind({ ext: ['routine'], kind: 'routine', label: 'Routine', app: 'assistant', icon: 'repeat' });
vfs.registerExtractor('routine', n => { const r = parseRoutine(n.content); return { title: r.name, schedule: r.scheduleText, enabled: r.enabled, steps: r.steps.length }; });
vfs.describeProp('schedule', { label: 'Schedule', type: 'text' });
vfs.describeProp('enabled', { label: 'Enabled', type: 'bool' });

// ---------------------------------------------------------------------------- schedules
const p2 = n => String(n).padStart(2, '0');
function toTime(h, m, ap, fallback = '09:00') {
  if (h == null) return fallback;
  let hh = +h; const mm = +(m || 0);
  if (ap === 'pm' && hh < 12) hh += 12;
  if (ap === 'am' && hh === 12) hh = 0;
  return hh > 23 || mm > 59 ? fallback : `${p2(hh)}:${p2(mm)}`;
}
/** "every Monday 09:00" / "every day at 6pm" / "at login" → { login } | { days: [0-6], time: 'HH:MM' }, or null. */
export function parseSchedule(text) {
  const s = norm(text).trim().replace(/\s+/g, ' ');
  if (/^(?:at|on|after|when i) ?(?:login|log ?in|startup|start ?up|boot|sign ?in)$/.test(s)) return { login: true };
  const m = new RegExp(`^(?:every|each) (${DAY_RE})(?: (?:at )?${TIME_RE})?$`).exec(s);
  if (!m) return null;
  const w = m[1].replace(/s$/, '');
  const fallback = /evening|night/.test(w) ? (w === 'night' ? '21:00' : '18:00') : '09:00';
  const time = toTime(m[2], m[3], m[4], fallback);
  const days = /^(day|morning|evening|night)$/.test(w) ? [0, 1, 2, 3, 4, 5, 6] : w === 'weekday' ? [1, 2, 3, 4, 5] : w === 'weekend' ? [0, 6]
    : [DAYN.findIndex(d => d.startsWith(w.slice(0, 3)))];
  return days[0] < 0 ? null : { days, time };
}
export function scheduleText(sch) {
  if (!sch) return '—';
  if (sch.login) return 'at login';
  const d = sch.days || [];
  const which = d.length === 7 ? 'day' : d.join() === '1,2,3,4,5' ? 'weekday' : d.join() === '0,6' ? 'weekend' : d.map(i => cap(DAYN[i])).join(' and ');
  return `every ${which} ${sch.time}`;
}
const at = (base, i, time) => { const [h, m] = time.split(':').map(Number); return new Date(base.getFullYear(), base.getMonth(), base.getDate() + i, h, m).getTime(); };
/** The next scheduled time after `from` (ms), or null for "at login". */
export function nextRun(sch, from = Date.now()) {
  if (!sch || sch.login) return null;
  const d = new Date(from);
  for (let i = 0; i <= 7; i++) { const t = at(d, i, sch.time); if (t > from && sch.days.includes(new Date(t).getDay())) return t; }
  return null;
}
/** The latest scheduled time at or before `when`. */
export function prevRun(sch, when = Date.now()) {
  if (!sch || sch.login) return null;
  const d = new Date(when);
  for (let i = 0; i >= -7; i--) { const t = at(d, i, sch.time); if (t <= when && sch.days.includes(new Date(t).getDay())) return t; }
  return null;
}
/** Is a scheduled routine due now? (a missed run within the last 36 h is caught up) */
export function isDue(r, node, now = Date.now()) {
  if (!r.enabled || !r.schedule || r.schedule.login) return false;
  const p = prevRun(r.schedule, now);
  return !!p && p > Math.max(r.lastRun || 0, node?.created || 0) && now - p < 36 * 36e5;
}

// ---------------------------------------------------------------------------- the file format
const unstamp = s => { const m = /^(\d{4})-(\d\d)-(\d\d)[ T](\d\d):(\d\d)/.exec(s || ''); return m ? new Date(+m[1], m[2] - 1, +m[3], +m[4], +m[5]).getTime() : 0; };
export function parseRoutine(text) {
  const t = String(text || '').replace(/\r/g, '');
  const f = {}, steps = [];
  let inSteps = false;
  for (const line of t.split('\n')) {
    const kv = !inSteps && /^([A-Za-z ]+):[ \t]*(.*)$/.exec(line);
    if (kv) { const k = kv[1].trim().toLowerCase(); if (k === 'steps') { inSteps = true; if (kv[2].trim()) steps.push(kv[2].trim()); } else f[k] = kv[2].trim(); continue; }
    const st = /^\s*(?:[-•*]|\d+[.)])\s+(.+)$/.exec(line);
    if (st) { steps.push(st[1].trim()); inSteps = true; } else if (inSteps && line.trim()) steps.push(line.trim());
  }
  const schedule = parseSchedule(f.schedule || '');
  return { name: f.name || 'Routine', schedule, scheduleText: schedule ? scheduleText(schedule) : (f.schedule || ''), enabled: !/^(no|off|false|0)$/i.test(f.enabled || 'yes'), lastRun: unstamp(f['last run']), steps };
}
export function formatRoutine(r) {
  return [`Name: ${String(r.name || 'Routine').replace(/\n/g, ' ')}`, `Schedule: ${r.schedule ? scheduleText(r.schedule) : r.scheduleText || 'at login'}`, `Enabled: ${r.enabled === false ? 'no' : 'yes'}`,
    ...(r.lastRun ? [`Last run: ${stamp(r.lastRun)}`] : []), '', 'Steps:', ...(r.steps || []).map(s => `- ${s}`)].join('\n') + '\n';
}
const fileName = name => (String(name || 'Routine').replace(/[/\\:\n]/g, '-').replace(/…$/, '').trim().slice(0, 50) || 'Routine') + '.routine';

/** Home/Companion/Routines with three sample routines; called by assistant.js right after it
 *  registers Home/Companion (registration order is seeding order). */
export const registerRoutinesFolder = () => vfs.registerFolder({
  id: DIR, parent: 'companion', name: 'Routines',
  fill(dir, add) {
    add(dir, fileName('Tidy Downloads'), { kind: 'routine', content: formatRoutine({ name: 'Tidy Downloads', schedule: parseSchedule('every Monday 09:00'), steps: ['tidy Downloads'] }) });
    add(dir, fileName('Morning Briefing'), { kind: 'routine', content: formatRoutine({ name: 'Morning Briefing', schedule: { login: true }, enabled: false, steps: ['what’s on my calendar today', 'do I have new mail?'] }) });
    add(dir, fileName('Evening Wind-down'), { kind: 'routine', content: formatRoutine({ name: 'Evening Wind-down', schedule: parseSchedule('every day 18:00'), enabled: false, steps: ['switch to dark mode', 'play something calm'] }) });
  },
});

export const isRoutine = n => !!n && n.type === 'file' && (n.kind === 'routine' || /\.routine$/i.test(n.name));
export const routineNodes = () => vfs.all().filter(isRoutine).sort((a, b) => a.name.localeCompare(b.name));
export const readRoutine = n => ({ ...parseRoutine(n.content), id: n.id });
export function updateRoutine(id, patch) {
  const n = vfs.get(id);
  if (!isRoutine(n)) return null;
  const r = { ...parseRoutine(n.content), ...patch };
  vfs.write(id, formatRoutine(r));
  return r;
}
export function createRoutine({ name, schedule, steps, enabled = true }) {
  vfs.ensureFolder('companion');
  vfs.ensureFolder(DIR);
  return vfs.create(DIR, fileName(name), { kind: 'routine', content: formatRoutine({ name, schedule, steps, enabled }) });
}
export function findRoutine(phrase) {
  const p = norm(trimQ(phrase)).replace(/^(my|the)\s+/, '').replace(/\s+routine$/, '').trim();
  const all = routineNodes().map(n => [n, norm(parseRoutine(n.content).name)]);
  return (all.find(([, x]) => x === p) || all.find(([, x]) => x.startsWith(p)) || all.find(([, x]) => p.length > 2 && x.includes(p)) || [])[0] || null;
}
/** When a routine runs next, in words. */
export function nextText(r) {
  if (!r.enabled) return 'off';
  if (!r.schedule) return 'unknown schedule';
  if (r.schedule.login) return 'at the next login';
  const t = nextRun(r.schedule);
  if (!t) return '—';
  const d = new Date(t), now = new Date();
  const days = Math.round((new Date(d.getFullYear(), d.getMonth(), d.getDate()) - new Date(now.getFullYear(), now.getMonth(), now.getDate())) / 864e5);
  return `${days === 0 ? 'today' : days === 1 ? 'tomorrow' : cap(DAYN[d.getDay()])} at ${r.schedule.time}`;
}

// The runner (js/apps/assistant.js) executes a routine headlessly and posts the results.
let runner = null;
export const setRoutineRunner = fn => { runner = fn; };
export const runRoutine = id => (runner ? runner(id) : Promise.resolve(null));

// ---------------------------------------------------------------------------- intents
const def = area(15);
const LEAD = new RegExp(`^(?:please\\s+)?(?:(?:make|create|add|set up|new|schedule)\\s+(?:a\\s+)?(?:new\\s+)?routine\\s*(?::|to|that)?\\s*)?((?:every|each)\\s+${DAY_RE}(?:\\s+(?:at\\s+)?${TIME_RE})?|(?:at|on|after) (?:login|log ?in|startup|start ?up)|when i log in)[,:\\s]+(.+)$`, 'd');
const TRAIL = new RegExp(`^(?:please\\s+)?(.+?)[,\\s]+((?:every|each)\\s+${DAY_RE}(?:\\s+(?:at\\s+)?${TIME_RE})?|(?:at|on) (?:login|log ?in|startup))$`, 'd');
keepWhole(LEAD);
keepWhole(TRAIL);
def('routine-new', (s, raw) => {
  let m = LEAD.exec(s);
  if (m) return { when: cut(m, raw, 1), what: cut(m, raw, 5) };
  m = TRAIL.exec(s);
  if (m && !/^(remind|what|how|is|are|do)\b/.test(s)) return { when: cut(m, raw, 2), what: cut(m, raw, 1) };
  return null;
}, async ({ when, what }, agent) => {
  const sch = parseSchedule(when.replace(/^when i log in$/i, 'at login').replace(/^each/i, 'every'));
  const steps = planOf(what.replace(/^(?:to|i want you to|please)\s+/i, ''));
  if (!sch || !steps.length) { agent.say('I couldn’t read that schedule. Try “every Monday 09:00 tidy Downloads”, “every day at 18:00 play something calm” or “at login, what’s on my calendar today”.'); return; }
  const name = cap(steps[0]).replace(/[?.!]+$/, '').slice(0, 40) + (steps.length > 1 ? ' and more' : '');
  const n = await agent.step(`Creating the routine “${name}”…`, () => createRoutine({ name, schedule: sch, steps }), {
    done: x => `Routine ${x.name.replace(/\.routine$/, '')} · ${scheduleText(sch)}`, undo: x => vfs.remove(x.id), target: x => ({ node: x.id }), icon: 'repeat',
  });
  const r = readRoutine(n);
  agent.say(lead(agent, `New routine **${esc(r.name)}** — ${scheduleText(sch)}, ${plural(steps.length, 'step')}: ${steps.map(x => `“${esc(x)}”`).join(', ')}. It runs ${nextText(r)}; results land in the **Routines** chat.`));
  agent.chips([{ label: 'Run it now', ask: `__routine_run ${n.id}` }, { label: 'List my routines', ask: 'list my routines' }]);
});
def('routine-run', (s, raw) => {
  if (/^__routine_run\s+/.test(s)) return vfs.get(raw.replace(/^__routine_run\s+/i, '').trim()) || { missing: true };
  const m = /^(?:please\s+)?(?:run|start|do|trigger)\s+(?:my\s+|the\s+)?(.+?)\s+routine(?:\s+now)?$/d.exec(s);
  return m ? (findRoutine(cut(m, raw, 1)) || { missing: cut(m, raw, 1) }) : null;
}, async (n, agent) => {
  if (n.missing) { agent.say(typeof n.missing === 'string' ? `I don’t have a routine called “${esc(n.missing)}”.` : 'That routine is gone.'); agent.chips(['List my routines']); return; }
  const r = readRoutine(n);
  const res = await agent.step(`Running “${r.name}”…`, () => runRoutine(n.id), { done: `Ran ${r.name}`, icon: 'repeat', target: () => ({ node: n.id }) });
  const body = res?.text?.split('\n\n').slice(1).join('\n\n');
  agent.say(res ? `**${esc(r.name)}** ran — the results are also in the **Routines** chat.${body ? '\n\n' + body : ''}` : `**${esc(r.name)}** is already running.`);
});
def('routine-toggle', (s, raw) => {
  const m = /^(?:please\s+)?(turn off|disable|pause|stop|turn on|enable|resume|start)\s+(?:my\s+|the\s+)?(.+?)\s+routine$/d.exec(s);
  if (!m) return null;
  const n = findRoutine(cut(m, raw, 2));
  return n ? { n, on: /on|enable|resume|start/.test(m[1]) } : { missing: cut(m, raw, 2) };
}, async ({ n, on, missing }, agent) => {
  if (missing) { agent.say(`I don’t have a routine called “${esc(missing)}”.`); agent.chips(['List my routines']); return; }
  const r = readRoutine(n);
  const was = r.enabled;
  await agent.step(`${on ? 'Enabling' : 'Pausing'} “${r.name}”…`, () => updateRoutine(n.id, { enabled: on }), { done: `${r.name}: ${on ? 'on' : 'off'}`, undo: () => updateRoutine(n.id, { enabled: was }), target: () => ({ node: n.id }), icon: 'repeat' });
  agent.say(lead(agent, on ? `**${esc(r.name)}** is on — next run ${nextText({ ...r, enabled: true })}.` : `**${esc(r.name)}** is paused.`));
});
def('routine-list', s => /^(?:list|show(?: me)?|what are)\s+(?:all\s+)?(?:my\s+|the\s+)?routines$|^what routines do i have\??$|^(?:my )?routines$/.test(s), (m, agent) => {
  const rs = routineNodes().map(readRoutine);
  if (!rs.length) { agent.say('You have no routines yet. Try “every Monday tidy Downloads”.'); return; }
  agent.say(`${plural(rs.length, 'routine')} in Companion/Routines:\n\n` + rs.map(r => `• [${r.name.replace(/[[\]]/g, '')}](node:${r.id}) — ${esc(r.scheduleText)}${r.enabled ? ` · next ${nextText(r)}` : ' · off'}`).join('\n'));
  agent.chips(rs.slice(0, 2).map(r => ({ label: `Run ${r.name}`, ask: `__routine_run ${r.id}` })));
});
