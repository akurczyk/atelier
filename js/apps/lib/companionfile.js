// Companion chats as files: a readable transcript (.companion, plain text to the vfs).
//
//   Started: 2026-12-05 10:00
//
//   2026-12-05 10:00 · companion: Hi! I’m your Companion…
//       → What can you do?
//   2026-12-05 10:01 · you: Open Mail and Calendar side by side
//       [file f-1a2b "Report.doc"]
//   2026-12-05 10:01 · companion: Done.
//       a second line of the same message is indented by four spaces
//       [step ok mail win=w-3] Opened Mail
//       [step undone notes node=f-9] Wrote a note
//       → Undo that | undo
//       [plan ok] Open Notes                  (a plan checklist: todo, run, ok, fail, skip)
//   2026-12-05 10:30 · alert: ⏰ Reminder: stretch
//
// The title is the file name. Steps keep their state (ok, fail, undone), icon and target;
// what Undo does lives in memory only, so it doesn't survive a reload.
import { stamp } from './chatfile.js';
import { uid } from '../../core/util.js';

const unstamp = s => { const [d, tm] = s.split(' '); const [y, m, dd] = d.split('-').map(Number); const [hh, mm] = tm.split(':').map(Number); return new Date(y, m - 1, dd, hh, mm).getTime(); };
const q = s => String(s || '').replace(/"/g, '”').replace(/[\r\n]+/g, ' ');
const IND = '    ';

function attText(a) {
  if (a.type === 'link') return `[link ${a.url} "${q(a.title || '')}"]`;
  if (a.type === 'text') return `[text "${q(a.text || '')}"]`;
  return `[file ${a.id || '-'} "${q(a.name || '')}"]`;
}
function stepText(st) {
  const target = st.target?.node ? 'node=' + st.target.node : st.target?.win ? 'win=' + st.target.win : '-';
  const state = st.state === 'run' ? 'ok' : st.state;
  return `[step ${state} ${st.icon || '-'} ${target}] ${q(st.label)}`;
}

/** Chat → file text. Pending (still unanswered) replies are left out. */
export function formatCompanion(c) {
  const lines = [];
  for (const m of c.msgs) {
    if (m.pending && !m.text) continue;
    const from = m.role === 'user' ? 'you' : m.alert ? 'alert' : 'companion';
    const text = String(m.text || '').split('\n');
    lines.push(`${stamp(m.t || Date.now())} · ${from}: ${text[0]}`);
    text.slice(1).forEach(l => lines.push(IND + l));
    (m.att || []).forEach(a => lines.push(IND + attText(a)));
    (m.steps || []).forEach(st => lines.push(IND + stepText(st)));
    (m.plan?.items || []).forEach(it => lines.push(IND + `[plan ${it.state === 'run' ? 'todo' : it.state || 'todo'}] ${q(it.text)}`));
    (m.chips || []).forEach(ch => lines.push(IND + '→ ' + q(ch.label) + (ch.ask && ch.ask !== ch.label ? ' | ' + q(ch.ask) : '')));
  }
  return `Started: ${stamp(c.created || Date.now())}\n\n` + lines.join('\n') + (lines.length ? '\n' : '');
}

/** File text → { created, msgs: [{ id, role, text, t, alert?, att?, steps?, chips? }] }. */
export function parseCompanion(text) {
  const s = String(text || '').replace(/\r\n/g, '\n');
  const started = /^Started:\s*(\d{4}-\d\d-\d\d \d\d:\d\d)/m.exec(s);
  const msgs = [];
  let cur = null;
  for (const line of s.split('\n')) {
    const m = /^(\d{4}-\d\d-\d\d \d\d:\d\d)(?::\d\d)? · (you|companion|alert): ?(.*)$/.exec(line);
    if (m) {
      const user = m[2] === 'you';
      cur = { id: uid(user ? 'u' : 'a'), role: user ? 'user' : 'ai', text: m[3], t: unstamp(m[1]) };
      if (user) cur.att = []; else { cur.steps = []; cur.chips = []; }
      if (m[2] === 'alert') cur.alert = true;
      msgs.push(cur);
      continue;
    }
    if (!cur || !/^( {4}|\t)/.test(line)) continue;
    const l = line.replace(/^( {4}|\t)/, '');
    let x;
    if ((x = /^\[step (ok|fail|undone) (\S+) (\S+)\] (.*)$/.exec(l)) && cur.steps) {
      const st = { id: uid('s'), state: x[1], icon: x[2] === '-' ? null : x[2], label: x[4] };
      const t = /^(node|win)=(.+)$/.exec(x[3]);
      if (t) st.target = { [t[1]]: t[2] };
      cur.steps.push(st);
    } else if ((x = /^\[plan (todo|ok|fail|skip)\] (.*)$/.exec(l)) && cur.steps) {
      (cur.plan ||= { items: [] }).items.push({ text: x[2], state: x[1] });
    } else if ((x = /^\[file (\S+) "(.*)"\]$/.exec(l)) && cur.att) cur.att.push({ type: 'file', id: x[1] === '-' ? null : x[1], name: x[2] });
    else if ((x = /^\[link (\S+) "(.*)"\]$/.exec(l)) && cur.att) cur.att.push({ type: 'link', url: x[1], title: x[2] });
    else if ((x = /^\[text "(.*)"\]$/.exec(l)) && cur.att) cur.att.push({ type: 'text', text: x[1] });
    else if ((x = /^→ (.*?)(?: \| (.*))?$/.exec(l)) && cur.chips) cur.chips.push(x[2] ? { label: x[1], ask: x[2] } : { label: x[1] });
    else cur.text += '\n' + l;
  }
  return { created: started ? unstamp(started[1]) : null, msgs };
}

/** "<Title>.companion", safe for the file system. */
export const companionName = title => (String(title || '').replace(/[\r\n]+/g, ' ').replace(/[/\\]/g, '-').replace(/…$/, '').slice(0, 60).trim() || 'Chat') + '.companion';
export const isCompanionNode = n => !!n && n.type === 'file' && (n.meta?.companion || /\.companion$/i.test(n.name));
export const companionTitle = n => n.name.replace(/\.companion$/i, '');
