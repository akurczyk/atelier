// Mail messages as files: a small, readable RFC 822-style text format (.eml).
//
//   From: Maya Lindqvist <maya@northlight.example>
//   To: Alex Morgan <alex@atelier.example>
//   Date: Sat, 05 Dec 2026 14:03:00 +0100
//   Subject: Inspector mockups, round two
//   X-Atelier-Read: no
//   X-Atelier-Flagged: yes
//   Content-Type: text/plain; charset=utf-8
//
//   Hi Alex, …
//
// The mailbox is the folder the file lives in. Attachments are kept in the node's
// `meta.attachments` ([{ name, kind, content, vfsId }]); their names are listed in an
// informational X-Atelier-Attachments header.

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const p2 = n => String(n).padStart(2, '0');

/** "Sat, 05 Dec 2026 14:03:00 +0100" (local time). */
export function rfcDate(t) {
  const d = new Date(t), off = -d.getTimezoneOffset(), a = Math.abs(off);
  return `${DAYS[d.getDay()]}, ${p2(d.getDate())} ${MONTHS[d.getMonth()]} ${d.getFullYear()} ${p2(d.getHours())}:${p2(d.getMinutes())}:${p2(d.getSeconds())} ${off < 0 ? '-' : '+'}${p2(Math.floor(a / 60))}${p2(a % 60)}`;
}

const oneLine = s => String(s ?? '').replace(/\s*[\r\n]+\s*/g, ' ').trim();
export const formatAddrs = list => (list || []).map(a => (a.name ? `${oneLine(a.name)} <${a.email}>` : a.email)).join(', ');
export function parseAddrs(s) {
  return String(s || '').split(/,(?![^<]*>)/).map(x => x.trim()).filter(Boolean).map(x => {
    const m = /^(.*?)\s*<([^>]+)>$/.exec(x);
    return m ? { name: m[1].replace(/^"|"$/g, '').trim(), email: m[2].trim() } : { name: '', email: x };
  });
}
const yes = v => /^(yes|true|1)$/i.test(String(v || '').trim());

/** Message → file text. */
export function formatEml(m) {
  const H = [
    ['From', formatAddrs([m.from || { name: '', email: '' }])],
    ['To', formatAddrs(m.to)],
    m.cc?.length ? ['Cc', formatAddrs(m.cc)] : null,
    ['Date', rfcDate(m.date || Date.now())],
    ['Subject', oneLine(m.subject)],
    m.replyTo ? ['In-Reply-To', `<${m.replyTo}>`] : null,
    m.priority && m.priority !== 'normal' ? ['X-Priority', m.priority] : null,
    ['X-Atelier-Read', m.read ? 'yes' : 'no'],
    ['X-Atelier-Flagged', m.flagged ? 'yes' : 'no'],
    m.replied ? ['X-Atelier-Replied', 'yes'] : null,
    m.receipt ? ['X-Atelier-Receipt', 'yes'] : null,
    m.attachments?.length ? ['X-Atelier-Attachments', m.attachments.map(a => oneLine(a.name)).join(', ')] : null,
    ['Content-Type', 'text/plain; charset=utf-8'],
  ].filter(Boolean);
  return H.map(([k, v]) => `${k}: ${v}`).join('\n') + '\n\n' + String(m.body || '');
}

/** File text → message fields (no id/box: those come from the node). */
export function parseEml(text) {
  const s = String(text || '').replace(/\r\n/g, '\n');
  const cut = s.indexOf('\n\n');
  const head = cut < 0 ? s : s.slice(0, cut), body = cut < 0 ? '' : s.slice(cut + 2);
  const h = {};
  let last = null;
  for (const line of head.split('\n')) {
    if (/^[ \t]/.test(line) && last) { h[last] += ' ' + line.trim(); continue; } // folded header
    const m = /^([\w-]+):\s?(.*)$/.exec(line);
    if (m) { last = m[1].toLowerCase(); h[last] = m[2]; }
  }
  // a file without headers is all body
  if (!Object.keys(h).length) return { from: { name: '', email: '' }, to: [], cc: [], date: 0, subject: '', body: s, read: true, flagged: false, replied: false, receipt: false, priority: 'normal', replyTo: null };
  const date = Date.parse(h.date || '');
  return {
    from: parseAddrs(h.from)[0] || { name: '', email: '' },
    to: parseAddrs(h.to), cc: parseAddrs(h.cc),
    date: isNaN(date) ? 0 : date,
    subject: h.subject || '',
    body,
    read: h['x-atelier-read'] == null ? true : yes(h['x-atelier-read']),
    flagged: yes(h['x-atelier-flagged']),
    replied: yes(h['x-atelier-replied']),
    receipt: yes(h['x-atelier-receipt']),
    priority: (h['x-priority'] || 'normal').trim().toLowerCase(),
    replyTo: (h['in-reply-to'] || '').replace(/[<>]/g, '').trim() || null,
  };
}

/** "<Subject>.eml", safe for the file system. */
export const emlName = subject => (oneLine(subject).replace(/[/\\]/g, '-').slice(0, 80).trim() || 'No Subject') + '.eml';
