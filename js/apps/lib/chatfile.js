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
//       [reactions ❤️ c-sam, 😂 c-ines]          (reactions: emoji + who, under the message)
//   2026-12-04 12:33 · c-sam: [reply #3 "Wow. That light!"] Right?!   (a reply to message 3)
//   2026-12-04 12:34 · me: [voice f-9c1d "Voice Note.ogg" 7s]          (a voice note: an audio file)
//
// A shared photo album is a header line, `Album: Family`: the smart folder
// Home/Pictures/Albums/<name> (album:"<name>") collects the photos shared in the conversation.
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
  if (a.type === 'voice') return `[voice ${a.id || '-'} "${q(a.name || '')}" ${Math.round(a.secs || 0)}s]`;
  return `[file ${a.id || '-'} "${q(a.name || '')}"]`;
}
function parseAtt(s) {
  const m = /^\[(file|link|voice) (\S+)(?: "(.*?)")?(?: (\d+)s)?\]$/.exec(s.trim());
  if (!m) return null;
  if (m[1] === 'link') return { type: 'link', url: m[2], title: m[3] || '' };
  const a = { type: m[1], id: m[2] === '-' ? null : m[2], name: m[3] || '' };
  if (m[1] === 'voice') a.secs = parseInt(m[4], 10) || 0;
  return a;
}
const short = t => { t = String(t || '').replace(/\s+/g, ' ').trim(); return t.length > 60 ? t.slice(0, 59) + '…' : t; };
/** What a reply quotes: the start of the message's text, or its attachment's name. */
export const quoteOf = m => (!m ? '' : m.att ? (m.att.type === 'voice' ? 'Voice note' : m.att.name || m.att.title || m.att.url || 'Attachment') : short(m.text));

/** Conversation → file text. `nameOf(id)` adds readable names next to contact ids. */
export function formatChat(c, nameOf = () => '') {
  const head = [
    c.title ? `Title: ${q(c.title)}` : null,
    `With: ${c.people.map(id => { const n = nameOf(id); return n ? `${id} (${q(n)})` : id; }).join(', ')}`,
    `Pinned: ${c.pinned ? 'yes' : 'no'}`,
    `Muted: ${c.muted ? 'yes' : 'no'}`,
    c.bubble ? `Bubble: ${c.bubble}` : null,
    c.album ? `Album: ${q(c.album)}` : null,
    `Text-Size: ${c.textSize || 14}`,
  ].filter(Boolean);
  const lines = c.msgs.map(m => {
    let reply = '';
    if (m.replyTo) {
      const i = c.msgs.findIndex(x => x.id === m.replyTo);
      reply = `[reply #${i >= 0 ? i + 1 : '?'} "${q(short(i >= 0 ? quoteOf(c.msgs[i]) : m.replyQuote))}"] `;
    }
    const reacts = m.reactions?.length ? `\n    [reactions ${m.reactions.map(r => `${r.e} ${r.by}`).join(', ')}]` : '';
    return `${stamp(m.t)} · ${m.from}: ` + reply + (m.att ? attText(m.att) : String(m.text || '').split('\n').join('\n    ')) + reacts;
  });
  return head.join('\n') + '\n\n' + lines.join('\n') + (lines.length ? '\n' : '');
}

/** File text → { title, people, pinned, muted, bubble, album, textSize,
 *  msgs: [{ id, from, text, t, att?, replyTo?, replyQuote?, reactions? }] }. */
export function parseChat(text) {
  const s = String(text || '').replace(/\r\n/g, '\n');
  const cut = s.indexOf('\n\n');
  const hasHead = cut >= 0 ? /^[\w-]+:/.test(s) : /^(Title|With|Pinned|Muted|Bubble|Album|Text-Size):/m.test(s);
  const head = hasHead ? (cut < 0 ? s : s.slice(0, cut)) : '', body = hasHead ? (cut < 0 ? '' : s.slice(cut + 2)) : s;
  const h = {};
  for (const line of head.split('\n')) { const m = /^([\w-]+):\s?(.*)$/.exec(line); if (m) h[m[1].toLowerCase()] = m[2].trim(); }
  const msgs = [];
  let cur = null;
  for (const line of body.split('\n')) {
    const m = /^(\d{4}-\d\d-\d\d \d\d:\d\d(?::\d\d)?) · ([^:\s]+): ?(.*)$/.exec(line);
    if (m) {
      let rest = m[3], reply = null;
      const r = /^\[reply #(\d+|\?)(?: "(.*?)")?\] ?([\s\S]*)$/.exec(rest);
      if (r) { reply = { n: r[1] === '?' ? null : parseInt(r[1], 10), quote: r[2] || '' }; rest = r[3]; }
      const att = parseAtt(rest);
      cur = { id: 'm' + msgs.length, from: m[2], t: unstamp(m[1]), text: att ? '' : rest };
      if (att) cur.att = att;
      if (reply) { cur.replyTo = reply.n ? 'm' + (reply.n - 1) : null; cur.replyQuote = reply.quote; if (!cur.replyTo) cur.replyTo = 'gone'; }
      msgs.push(cur);
    } else if (cur && /^( {4}|\t)\[reactions (.*)\]$/.test(line)) {
      cur.reactions = /\[reactions (.*)\]$/.exec(line)[1].split(',').map(x => x.trim().split(/\s+/)).filter(x => x.length >= 2).map(([e, by]) => ({ e, by }));
    } else if (cur && !cur.att && /^( {4}|\t)/.test(line)) cur.text += '\n' + line.replace(/^( {4}|\t)/, '');
  }
  return {
    title: h.title || null,
    people: (h.with || '').replace(/\([^)]*\)/g, '').split(',').map(x => x.trim().split(/\s+/)[0]).filter(x => x && x !== 'me'),
    pinned: yes(h.pinned), muted: yes(h.muted),
    bubble: /^#[0-9a-f]{3,8}$/i.test(h.bubble || '') ? h.bubble : null,
    album: h.album || null,
    textSize: Math.min(20, Math.max(12, parseInt(h['text-size'], 10) || 14)),
    msgs,
  };
}

/** "<Title>.chat", safe for the file system. */
export const chatName = title => (String(title || '').replace(/[\r\n]+/g, ' ').replace(/[/\\]/g, '-').slice(0, 80).trim() || 'Conversation') + '.chat';
