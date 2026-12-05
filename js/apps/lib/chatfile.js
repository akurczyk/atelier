// Conversations as files: a readable transcript (.chat).
//
//   Title: Family                                   (only for a named group)
//   With: c-ines (Inês Costa), c-jonas (Jonas Weber)
//   Pinned: yes
//   Muted: no
//   Bubble: #ec4899                                 (only when set)
//   Text-Size: 14
//
//   2026-12-04 12:00 · c-ines: Lunch on Sunday at 1, everyone!
//   2026-12-04 12:30 · me: And I will bring Jonas’ book back 😄
//       a second line of the same message is indented by four spaces
//   2026-12-04 12:31 · c-sam: [file f-1a2b "Alpine Lake.svg"]
//   2026-12-04 12:32 · me: [link https://example.org "A page"]
//
// Participants are contact ids ('me' is you). Unread count, the unsent draft and read
// receipts are not part of the transcript: they live in the node's meta
// ({ unread, draft, seen }: `seen` = how many messages the others have read).

const p2 = n => String(n).padStart(2, '0');
export const stamp = t => { const d = new Date(t); return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())} ${p2(d.getHours())}:${p2(d.getMinutes())}`; };
const unstamp = s => { const [d, tm] = s.split(' '); const [y, m, dd] = d.split('-').map(Number); const [hh, mm, ss = 0] = tm.split(':').map(Number); return new Date(y, m - 1, dd, hh, mm, ss).getTime(); };
const yes = v => /^(yes|true|1)$/i.test(String(v || '').trim());
const q = s => String(s || '').replace(/"/g, '”').replace(/[\r\n]+/g, ' ');

function attText(a) {
  if (a.type === 'link') return `[link ${a.url} "${q(a.title || '')}"]`;
  return `[file ${a.id || '-'} "${q(a.name || '')}"]`;
}
function parseAtt(s) {
  const m = /^\[(file|link) (\S+)(?: "(.*)")?\]$/.exec(s.trim());
  if (!m) return null;
  return m[1] === 'link' ? { type: 'link', url: m[2], title: m[3] || '' } : { type: 'file', id: m[2] === '-' ? null : m[2], name: m[3] || '' };
}

/** Conversation → file text. `nameOf(id)` adds readable names next to contact ids. */
export function formatChat(c, nameOf = () => '') {
  const head = [
    c.title ? `Title: ${q(c.title)}` : null,
    `With: ${c.people.map(id => { const n = nameOf(id); return n ? `${id} (${q(n)})` : id; }).join(', ')}`,
    `Pinned: ${c.pinned ? 'yes' : 'no'}`,
    `Muted: ${c.muted ? 'yes' : 'no'}`,
    c.bubble ? `Bubble: ${c.bubble}` : null,
    `Text-Size: ${c.textSize || 14}`,
  ].filter(Boolean);
  const lines = c.msgs.map(m => `${stamp(m.t)} · ${m.from}: ` + (m.att ? attText(m.att) : String(m.text || '').split('\n').join('\n    ')));
  return head.join('\n') + '\n\n' + lines.join('\n') + (lines.length ? '\n' : '');
}

/** File text → { title, people, pinned, muted, bubble, textSize, msgs: [{ id, from, text, t, att? }] }. */
export function parseChat(text) {
  const s = String(text || '').replace(/\r\n/g, '\n');
  const cut = s.indexOf('\n\n');
  const hasHead = cut >= 0 ? /^[\w-]+:/.test(s) : /^(Title|With|Pinned|Muted|Bubble|Text-Size):/m.test(s);
  const head = hasHead ? (cut < 0 ? s : s.slice(0, cut)) : '', body = hasHead ? (cut < 0 ? '' : s.slice(cut + 2)) : s;
  const h = {};
  for (const line of head.split('\n')) { const m = /^([\w-]+):\s?(.*)$/.exec(line); if (m) h[m[1].toLowerCase()] = m[2].trim(); }
  const msgs = [];
  let cur = null;
  for (const line of body.split('\n')) {
    const m = /^(\d{4}-\d\d-\d\d \d\d:\d\d(?::\d\d)?) · ([^:\s]+): ?(.*)$/.exec(line);
    if (m) {
      const att = parseAtt(m[3]);
      cur = { id: 'm' + msgs.length, from: m[2], t: unstamp(m[1]), text: att ? '' : m[3] };
      if (att) cur.att = att;
      msgs.push(cur);
    } else if (cur && !cur.att && /^( {4}|\t)/.test(line)) cur.text += '\n' + line.replace(/^( {4}|\t)/, '');
  }
  return {
    title: h.title || null,
    people: (h.with || '').replace(/\([^)]*\)/g, '').split(',').map(x => x.trim().split(/\s+/)[0]).filter(x => x && x !== 'me'),
    pinned: yes(h.pinned), muted: yes(h.muted),
    bubble: /^#[0-9a-f]{3,8}$/i.test(h.bubble || '') ? h.bubble : null,
    textSize: Math.min(20, Math.max(12, parseInt(h['text-size'], 10) || 14)),
    msgs,
  };
}

/** "<Title>.chat", safe for the file system. */
export const chatName = title => (String(title || '').replace(/[\r\n]+/g, ' ').replace(/[/\\]/g, '-').slice(0, 80).trim() || 'Conversation') + '.chat';
