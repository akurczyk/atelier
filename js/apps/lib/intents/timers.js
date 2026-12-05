// Companion intents: timers and reminders. Timers become real Clock documents (Home/Clock/*.timer,
// through `clockApi` from ../clock-store.js) when that module exists; reminders and the fallback
// stay in memory and fire into the chat.
import { vfs } from '../../../core/vfs.js';
import { cut, trimQ, cap, plural, esc, lead, NUM_RE, UNIT_RE, num, unitMs, parseWhen, cutSpans, timers, nextTimerId, area } from '../brain.js';

const def = area(30);
// --- timers & reminders ----------------------------------------------------------
function parseReminder(s, raw) {
  let m = new RegExp(`^(?:please\\s+)?(?:set\\s+(?:a\\s+|an\\s+)?)?(?:timer|alarm|minutnik)\\s+(?:for\\s+|na\\s+)?${NUM_RE}\\s*${UNIT_RE}\\b(?:\\s+(?:for|to|called|named)\\s+(.+))?`, 'd').exec(s)
    || new RegExp(`^(?:please\\s+)?(?:(?:set|start|begin|run)\\s+)?(?:a\\s+|an\\s+)?${NUM_RE}[\\s-]*${UNIT_RE}\\s+(?:timer|alarm)(?:\\s+(?:for|to)\\s+(.+))?$`, 'd').exec(s);
  if (m) return { ms: num(m[1]) * unitMs(m[2]), label: m[3] ? trimQ(cut(m, raw, 3)) : `Timer · ${fmtDur(num(m[1]) * unitMs(m[2]))}`, timer: true };
  m = new RegExp(`^(?:please\\s+)?(?:remind me|przypomnij mi)\\s+(?:in|after|za)\\s+${NUM_RE}\\s*${UNIT_RE}\\b\\s*(?:to|that|about|o|zeby|aby|ze)?\\s*(.*)$`, 'd').exec(s);
  if (m) return { ms: num(m[1]) * unitMs(m[2]), label: trimQ(cut(m, raw, 3)) || 'Reminder' };
  m = new RegExp(`^(?:please\\s+)?(?:remind me|przypomnij mi)\\s+(?:to|that|about|o|zeby|aby|ze)?\\s*(.+?)\\s+(?:in|after|za)\\s+${NUM_RE}\\s*${UNIT_RE}$`, 'd').exec(s);
  if (m) return { ms: num(m[2]) * unitMs(m[3]), label: trimQ(cut(m, raw, 1)) };
  m = /^(?:please\s+)?(?:remind me|przypomnij mi)\s+(?:to\s+)?(.+)$/d.exec(s);
  if (m) {
    const w = parseWhen(s);
    if (w.min != null) {
      const d = w.date || new Date(); const due = new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, w.min);
      if (due > Date.now()) return { ms: due - Date.now(), label: trimQ(cutSpans(raw, w.spans).replace(/^(please\s+)?(remind me|przypomnij mi)\s+(to\s+|about\s+|that\s+)?/i, '')) || 'Reminder', at: due };
    }
  }
  return null;
}
const loadClock = () => import('../clock-store.js').then(m => m.clockApi || null).catch(() => null);
def('cancel-timer', s => /^(cancel|stop|clear|kill|anuluj)\s+(the\s+|my\s+|all\s+)?(timers?|reminders?|alarms?)$/.test(s), async (m, agent) => {
  let n = timers.length;
  timers.splice(0).forEach(t => clearTimeout(t.t));
  if (!/alarm|reminder/.test(agent.text)) {
    const clock = await loadClock();
    const running = clock?.timers?.().filter(t => t.state === 'running') || [];
    running.forEach(t => clock.resetTimer(t.id));
    n += running.length;
  }
  agent.say(n ? `Cancelled ${plural(n, 'timer')}.` : 'No timers are running.');
  agent.refresh();
});
def('reminder', (s, raw) => parseReminder(s, raw), async (m, agent) => {
  if (!(m.ms > 0) || m.ms > 7 * 864e5) { agent.say('That’s a bit out of range — I can do timers from a second up to a week.'); return; }
  const clock = m.timer ? await loadClock() : null;
  if (clock?.addTimer) {
    const label = cap(m.label).replace(/^Timer · /, '') || 'Timer';
    await agent.step('Starting a timer in Clock…', () => clock.addTimer(m.ms, /^\d/.test(label) ? 'Timer' : label), {
      done: `Timer set for ${fmtDur(m.ms)}`, undo: n => vfs.remove(n.id), target: n => ({ node: n.id }), icon: 'clock',
    });
    agent.say(lead(agent, `Timer running: **${fmtDur(m.ms)}**. It lives in Clock — I’ll ping you when it’s done.`));
    agent.chips([{ label: 'Open Clock', ask: 'open clock' }]);
    return;
  }
  const t = { id: nextTimerId(), label: cap(m.label), due: Date.now() + m.ms, chatId: agent.chatId, timer: !!m.timer };
  await agent.step(`Setting ${m.timer ? 'a timer' : 'a reminder'}…`, () => {
    t.t = setTimeout(() => { const i = timers.indexOf(t); if (i >= 0) timers.splice(i, 1); agent.fire(t); }, m.ms);
    timers.push(t);
    return t;
  }, { done: `${m.timer ? 'Timer' : 'Reminder'} set for ${fmtDur(m.ms)}`, undo: () => { clearTimeout(t.t); const i = timers.indexOf(t); if (i >= 0) timers.splice(i, 1); agent.refresh(); }, icon: 'timer' });
  agent.say(lead(agent, m.at ? `I’ll remind you to **${esc(t.label)}** at ${m.at.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}.` : m.timer ? `Timer running: **${fmtDur(m.ms)}**. I’ll ping you when it’s done.` : `I’ll remind you to **${esc(t.label)}** in ${fmtDur(m.ms)}.`));
  agent.refresh();
});
function fmtDur(ms) { const s = Math.round(ms / 1000); if (s < 60) return plural(s, 'second'); const mi = Math.round(s / 60); if (mi < 60) return plural(mi, 'minute'); const h = Math.floor(mi / 60), r = mi % 60; return plural(h, 'hour') + (r ? ' ' + plural(r, 'minute') : ''); }
