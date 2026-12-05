// Alarms and timers as documents: small readable text files in Home/Clock.
//
//   Wake Up.alarm                    Tea.timer
//   Alarm: 07:00                     Timer: 4:00
//   Label: Wake Up                   Label: Tea
//   Repeat: Mon Tue Wed Thu Fri      State: running        (idle · running · paused)
//   Enabled: yes                     Ends: 2026-12-05T10:30:00.000Z   (running)
//                                    Left: 95              (paused: seconds left)
//
// Their facts are properties (extractors below), so `kind:timer is:running` or `kind:alarm
// repeat:Sat` find them. One module-level ticker (started once the shell has booted) fires
// timers and alarms whether or not a Clock window is open: a toast and a soft chime.
// `clockApi` is the tiny public hook other apps (Companion) use.
import { vfs } from '../../core/vfs.js';
import { bus } from '../../core/bus.js';
import { toast } from '../../core/util.js';
import { load, save } from '../../core/storage.js';

export const FOLDER = 'clock';
export const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

vfs.registerKind({ ext: ['alarm'], kind: 'alarm', label: 'Alarm', app: 'clock', icon: 'clock' });
vfs.registerKind({ ext: ['timer'], kind: 'timer', label: 'Timer', app: 'clock', icon: 'timer' });

// ------------------------------------------------------------------ text format
const field = (txt, key) => (new RegExp(`^${key}:[ \\t]*(.*)$`, 'mi').exec(String(txt || '')) || [])[1]?.trim() ?? '';
const yes = v => /^(yes|on|true|1)$/i.test(v);

/** "1:05:00" / "25:00" / "90" → seconds. */
export function parseDur(s) {
  const p = String(s || '').trim().split(':').map(x => parseInt(x, 10) || 0);
  return p.reduce((a, v) => a * 60 + v, 0);
}
/** seconds → "4:00", "1:05:00". */
export function fmtDur(sec, { tenths = false } = {}) {
  const neg = sec < 0;
  sec = Math.abs(sec);
  const t = Math.floor(sec), hh = Math.floor(t / 3600), mm = Math.floor((t % 3600) / 60), ss = t % 60;
  const p2 = n => String(n).padStart(2, '0');
  let out = hh ? `${hh}:${p2(mm)}:${p2(ss)}` : `${mm}:${p2(ss)}`;
  if (tenths) out += '.' + Math.floor((sec % 1) * 10);
  return (neg ? '-' : '') + out;
}

export function parseAlarm(txt) {
  const time = field(txt, 'Alarm') || '07:00';
  const rep = field(txt, 'Repeat');
  return {
    time: /^\d{1,2}:\d{2}$/.test(time) ? time.padStart(5, '0') : '07:00',
    label: field(txt, 'Label') || 'Alarm',
    repeat: DAYS.filter(d => new RegExp(`\\b${d}\\b`, 'i').test(rep)),
    enabled: field(txt, 'Enabled') === '' ? true : yes(field(txt, 'Enabled')),
  };
}
export function alarmText(a) {
  return `Alarm: ${a.time}\nLabel: ${a.label}\nRepeat: ${a.repeat.length ? DAYS.filter(d => a.repeat.includes(d)).join(' ') : 'Never'}\nEnabled: ${a.enabled ? 'yes' : 'no'}\n`;
}
export function parseTimer(txt) {
  const state = (field(txt, 'State') || 'idle').toLowerCase();
  const ends = Date.parse(field(txt, 'Ends'));
  return {
    duration: Math.max(1, parseDur(field(txt, 'Timer') || '5:00')),
    label: field(txt, 'Label') || 'Timer',
    state: ['running', 'paused', 'idle'].includes(state) ? state : 'idle',
    ends: Number.isFinite(ends) ? ends : null,
    left: field(txt, 'Left') ? parseFloat(field(txt, 'Left')) : null,
  };
}
export function timerText(t) {
  let s = `Timer: ${fmtDur(t.duration)}\nLabel: ${t.label}\nState: ${t.state}\n`;
  if (t.state === 'running' && t.ends) s += `Ends: ${new Date(t.ends).toISOString()}\n`;
  if (t.state === 'paused' && t.left != null) s += `Left: ${Math.round(t.left)}\n`;
  return s;
}

/** Seconds left on a timer right now. */
export function timeLeft(t, now = Date.now()) {
  if (t.state === 'running' && t.ends) return Math.max(0, (t.ends - now) / 1000);
  if (t.state === 'paused' && t.left != null) return t.left;
  return t.duration;
}

/** The next time an alarm rings (ms), or null if it is off. */
export function nextRing(a, from = Date.now()) {
  if (!a.enabled) return null;
  const [hh, mm] = a.time.split(':').map(Number);
  for (let i = 0; i < 8; i++) {
    const d = new Date(from);
    d.setDate(d.getDate() + i);
    d.setHours(hh, mm, 0, 0);
    if (d.getTime() <= from) continue;
    if (!a.repeat.length || a.repeat.includes(DAYS[(d.getDay() + 6) % 7])) return d.getTime();
  }
  return null;
}
export function repeatLabel(rep) {
  if (!rep.length) return 'Once';
  if (rep.length === 7) return 'Every day';
  const wk = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'];
  if (rep.length === 5 && wk.every(d => rep.includes(d))) return 'Weekdays';
  if (rep.length === 2 && rep.includes('Sat') && rep.includes('Sun')) return 'Weekends';
  return DAYS.filter(d => rep.includes(d)).join(' ');
}

// ------------------------------------------------------------------ properties
vfs.registerExtractor('alarm', n => {
  const a = parseAlarm(n.content);
  return { time: a.time, label: a.label, repeat: a.repeat, enabled: a.enabled, next: nextRing(a) || undefined };
});
vfs.registerExtractor('timer', n => {
  const t = parseTimer(n.content);
  return { duration: t.duration, label: t.label, state: t.state, running: t.state === 'running', ends: t.state === 'running' ? t.ends : undefined };
});
vfs.describeProp('time', { label: 'Time' });
vfs.describeProp('label', { label: 'Label' });
vfs.describeProp('repeat', { label: 'Repeat', type: 'list', values: DAYS });
vfs.describeProp('enabled', { label: 'Enabled', type: 'bool' });
vfs.describeProp('next', { label: 'Rings', type: 'date' });
vfs.describeProp('state', { label: 'State', values: ['idle', 'running', 'paused'] });
vfs.describeProp('running', { label: 'Running', type: 'bool' });
vfs.describeProp('ends', { label: 'Ends', type: 'date' });

// ------------------------------------------------------------------ folder + seed
vfs.registerFolder({
  id: FOLDER, name: 'Clock',
  fill(dir, add) {
    const A = (name, a) => add(dir, name + '.alarm', { kind: 'alarm', content: alarmText(a) });
    const T = (name, t) => add(dir, name + '.timer', { kind: 'timer', content: timerText(t) });
    A('Wake Up', { time: '07:00', label: 'Wake Up', repeat: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'], enabled: true });
    A('Weekend', { time: '09:30', label: 'Weekend', repeat: ['Sat', 'Sun'], enabled: false });
    A('Climbing with Jonas', { time: '18:15', label: 'Climbing with Jonas', repeat: ['Tue', 'Thu'], enabled: true });
    T('Tea', { duration: 240, label: 'Tea', state: 'idle' });
    T('Focus', { duration: 1500, label: 'Focus', state: 'idle' });
    T('Pasta', { duration: 540, label: 'Pasta', state: 'idle' });
    add(dir, 'Running Timers', { type: 'dir', meta: { query: 'kind:timer is:running' } });
    add(dir, 'Alarms On', { type: 'dir', meta: { query: 'kind:alarm is:enabled' } });
  },
});

const safe = s => String(s || '').replace(/[/\\:]/g, '-').trim().slice(0, 48) || 'Untitled';
export const folder = () => vfs.ensureFolder(FOLDER);
export const alarms = () => vfs.all().filter(n => n.kind === 'alarm').sort((a, b) => parseAlarm(a.content).time.localeCompare(parseAlarm(b.content).time) || a.name.localeCompare(b.name));
export const timers = () => vfs.all().filter(n => n.kind === 'timer').sort((a, b) => a.created - b.created);

export function createAlarm({ time = '07:00', label = 'Alarm', repeat = [], enabled = true } = {}) {
  return vfs.create(folder().id, safe(label) + '.alarm', { kind: 'alarm', content: alarmText({ time, label, repeat, enabled }) });
}
export function createTimer({ duration = 300, label = 'Timer', start = false } = {}) {
  const t = { duration, label, state: start ? 'running' : 'idle', ends: start ? Date.now() + duration * 1000 : null };
  const n = vfs.create(folder().id, safe(label) + '.timer', { kind: 'timer', content: timerText(t) });
  ensureTicker();
  return n;
}
export function updateAlarm(id, patch) {
  const n = vfs.get(id);
  if (!n) return;
  const a = { ...parseAlarm(n.content), ...patch };
  vfs.update(id, { content: alarmText(a) });
  if (patch.label && patch.label !== parseAlarm(n.content).label) vfs.rename(id, safe(patch.label) + '.alarm');
}
export function updateTimer(id, patch) {
  const n = vfs.get(id);
  if (!n) return;
  const old = parseTimer(n.content);
  const t = { ...old, ...patch };
  vfs.update(id, { content: timerText(t) });
  if (patch.label && patch.label !== old.label) vfs.rename(id, safe(patch.label) + '.timer');
  ensureTicker();
}
export function startTimer(id) {
  const t = parseTimer(vfs.get(id)?.content);
  const left = t.state === 'paused' && t.left != null ? t.left : t.duration;
  updateTimer(id, { state: 'running', ends: Date.now() + left * 1000, left: null });
}
export function pauseTimer(id) {
  const t = parseTimer(vfs.get(id)?.content);
  if (t.state !== 'running') return;
  updateTimer(id, { state: 'paused', left: timeLeft(t), ends: null });
}
export function resetTimer(id) { updateTimer(id, { state: 'idle', ends: null, left: null }); }
export function toggleTimer(id) {
  const t = parseTimer(vfs.get(id)?.content);
  t.state === 'running' ? pauseTimer(id) : startTimer(id);
}

// ------------------------------------------------------------------ chime
let actx = null;
export function chime(times = 3) {
  try {
    actx ||= new (window.AudioContext || window.webkitAudioContext)();
    if (actx.state === 'suspended') actx.resume().catch(() => {});
    const t0 = actx.currentTime + 0.05;
    for (let i = 0; i < times; i++) {
      [880, 1318.5].forEach((f, j) => {
        const o = actx.createOscillator(), g = actx.createGain();
        o.type = 'sine';
        o.frequency.value = f;
        const s = t0 + i * 0.55 + j * 0.12;
        g.gain.setValueAtTime(0, s);
        g.gain.linearRampToValueAtTime(0.18, s + 0.015);
        g.gain.exponentialRampToValueAtTime(0.0001, s + 0.9);
        o.connect(g).connect(actx.destination);
        o.start(s); o.stop(s + 1);
      });
    }
  } catch { /* no audio */ }
}
const prefs = Object.assign({ sound: true }, load('clock-prefs', {}));
export const clockPrefs = {
  get: k => prefs[k],
  set(k, v) { prefs[k] = v; save('clock-prefs', prefs); bus.emit('clock:prefs'); },
};

// ------------------------------------------------------------------ the ticker
/** A notification (toast + a notice document); falls back to a toast. */
function announce(title, body, nodeId) {
  import('../../core/notify.js').then(m => m.notify({ title, body, app: 'clock', nodeId }))
    .catch(() => toast(`${title} — ${body}`));
}
let ticker = null, lastMinute = '';
function tick() {
  const now = Date.now();
  let running = 0;
  for (const n of timers()) {
    const t = parseTimer(n.content);
    if (t.state !== 'running') continue;
    if (t.ends && t.ends <= now) {
      updateTimer(n.id, { state: 'idle', ends: null, left: null });
      const late = now - t.ends > 5000;
      announce(`Timer “${t.label}” is done`, late ? `Finished at ${new Date(t.ends).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}` : fmtDur(t.duration), n.id);
      if (!late && prefs.sound) chime();
      bus.emit('clock:fired', { id: n.id, kind: 'timer' });
    } else running++;
  }
  const d = new Date(now);
  const minute = `${d.toDateString()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  if (minute !== lastMinute) {
    const hm = minute.slice(-5), day = DAYS[(d.getDay() + 6) % 7];
    if (lastMinute) for (const n of alarms()) {
      const a = parseAlarm(n.content);
      if (!a.enabled || a.time !== hm || (a.repeat.length && !a.repeat.includes(day))) continue;
      announce(a.label, `Alarm · ${a.time}`, n.id);
      if (prefs.sound) chime(4);
      if (!a.repeat.length) updateAlarm(n.id, { enabled: false });
      bus.emit('clock:fired', { id: n.id, kind: 'alarm' });
    }
    lastMinute = minute;
  }
  bus.emit('clock:tick', now);
  return running;
}
function ensureTicker() {
  if (ticker) return;
  ticker = setInterval(tick, 250);
}
// Start once the shell exists (vfs loaded, #screen present for toasts).
(function whenBooted() {
  if (window.__atelierBooted) { tick(); ensureTicker(); } else setTimeout(whenBooted, 150);
})();

// ------------------------------------------------------------------ public API
/** For Companion and others: `clockApi.addTimer(5 * 60e3, 'Tea')`, `clockApi.addAlarm('07:30', 'Run')`. */
export const clockApi = {
  /** A running timer of `ms` milliseconds → its node. */
  addTimer: (ms, label = 'Timer') => createTimer({ duration: Math.max(1, Math.round(ms / 1000)), label, start: true }),
  /** An alarm at 'HH:MM' (once, or on `repeat` days ['Mon', …]) → its node. */
  addAlarm: (time, label = 'Alarm', repeat = []) => {
    const m = /^(\d{1,2}):(\d{2})/.exec(String(time || ''));
    const t = m ? `${m[1].padStart(2, '0')}:${m[2]}` : '07:00';
    return createAlarm({ time: t, label, repeat, enabled: true });
  },
  timers: () => timers().map(n => ({ id: n.id, ...parseTimer(n.content), left: timeLeft(parseTimer(n.content)) })),
  alarms: () => alarms().map(n => ({ id: n.id, ...parseAlarm(n.content) })),
  startTimer, pauseTimer, resetTimer,
};
