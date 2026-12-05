// Mail data. Every message is a file: Home/Mail/<Mailbox>/<Subject>.eml (see eml.js), and
// every mailbox is a folder in Home/Mail — Inbox, Drafts, Sent, Archive, Junk, Trash, plus
// any folder you add (Travel, Receipts…). Moving a message to a mailbox moves the file;
// Flagged is a smart mailbox computed from the files. Only the account settings and the
// "Get Mail" pool position live in a tiny store.
//
// Folder ids: 'mail' (Home/Mail), 'mail-inbox', 'mail-drafts', 'mail-sent', 'mail-archive',
// 'mail-junk', 'mail-trash'; seeded custom mailboxes 'mail-travel', 'mail-receipts'.
// Message ids are vfs node ids. Box ids are 'inbox'…'trash', 'flagged', or (for custom
// mailboxes) the folder's node id.
import { makeStore } from './store.js';
import { vfs } from '../../core/vfs.js';
import { bus } from '../../core/bus.js';
import { formatEml, parseEml, emlName } from './eml.js';

const H = 36e5;
const ago = h => Date.now() - h * H;
const from = (name, email) => ({ name, email });
const MAYA = from('Maya Lindqvist', 'maya@northlight.example');
const TOMAS = from('Tomás Ferreira', 'tomas@ferreira.example');
const PRIYA = from('Priya Raman', 'priya@quarterly.example');
const JONAS = from('Jonas Weber', 'jonas@weber.example');
const THEO = from('Theo Martin', 'theo@atelier.example');
const AIKO = from('Aiko Tanaka', 'aiko@kumo.example');
const SAM = from('Sam Okafor', 'sam@okafor.example');
const INES = from('Inês Costa', 'ines@costa.example');
const ME = from('Alex Morgan', 'alex@atelier.example');

export const MAIL_DIR = 'mail';
const SYSTEM = ['inbox', 'drafts', 'sent', 'archive', 'junk', 'trash'];
export const BOXES = [
  { id: 'inbox', name: 'Inbox', icon: 'mailbox' },
  { id: 'flagged', name: 'Flagged', icon: 'flag', smart: true },
  { id: 'drafts', name: 'Drafts', icon: 'file-text' },
  { id: 'sent', name: 'Sent', icon: 'send' },
  { id: 'archive', name: 'Archive', icon: 'archive' },
  { id: 'junk', name: 'Junk', icon: 'junk' },
  { id: 'trash', name: 'Trash', icon: 'trash' },
];
/** Box id → folder id, and back. */
export const folderOf = box => (SYSTEM.includes(box) ? 'mail-' + box : box);
export const boxOf = folderId => { const b = String(folderId || '').replace(/^mail-/, ''); return SYSTEM.includes(b) && folderId === 'mail-' + b ? b : folderId; };

// ---- sample mail ------------------------------------------------------------------
function samples() {
  const m = (box, h, f, to, subject, body, extra = {}) => ({ box, date: ago(h), from: f, to, cc: [], subject, body, read: true, flagged: false, attachments: [], ...extra });
  return [
    m('inbox', 0.4, MAYA, [ME], 'Inspector mockups, round two',
      'Hi Alex,\n\nI pushed the second round of inspector mockups. The big change: every disclosure section now remembers whether you opened it, per app — so Settings-like things stay out of the way until you need them.\n\nCould you have a look before Thursday? The calendar month navigator is the one I am least sure about.\n\nThanks!\nMaya',
      { read: false, flagged: true, attachments: [{ name: 'Inspector notes.txt', kind: 'text', content: 'Inspector — round two\n\n1. Navigation at the top, always open\n2. Selection in the middle\n3. Settings collapsed at the bottom\n\nOpen question: should the month navigator show week numbers?' }] }),
    m('inbox', 1.2, TOMAS, [ME], 'Climbing on Thursday?',
      'Hey!\n\nAre you in for Thursday? The new wall at the gym opened and I hear the overhang routes are brutal (in a good way).\n\n7 pm as usual?\n\nT.', { read: false }),
    m('inbox', 3.5, PRIYA, [ME], 'Essay draft — a few notes',
      'Dear Alex,\n\nThank you for the draft of “Windows, not apps”. It reads beautifully. Three small notes:\n\n1. The opening anecdote about the Xerox Star could be shorter.\n2. I would love one more concrete example of the inspector in use.\n3. Could we have a figure? A screenshot would do.\n\nDeadline is the 20th, as agreed.\n\nWarm regards,\nPriya Raman\nQuarterly Review', { read: false }),
    m('inbox', 7, THEO, [ME], 'Roadmap sync moved to 2 pm',
      'Quick heads-up: the roadmap sync moves to 2 pm today. Same room, same coffee.\n\nAgenda is in Project X/Roadmap.doc.\n\nTheo'),
    m('inbox', 26, AIKO, [ME], 'Paper on spatial file managers',
      'Hi Alex,\n\nAs promised, here is the paper I mentioned on spatial file managers and why people liked them (and why they disappeared). Section 4 is the interesting one.\n\nBest,\nAiko', { attachments: [{ name: 'Spatial notes.txt', kind: 'text', content: 'Spatial file managers — reading notes\n\n• One window per folder\n• Windows remember size and position\n• The folder IS the window\n\nWhy they faded: browsers trained people to navigate in place.' }] }),
    m('inbox', 30, SAM, [ME], 'Photos from the lake',
      'Alex — the photos from the alpine lake trip are in your Pictures folder now (Alpine Lake.svg). The light that morning was unreal.\n\nPrint one for the studio?\n\nSam', { flagged: true }),
    m('inbox', 50, INES, [ME], 'Sunday lunch',
      'Querido,\n\nSunday lunch at 1? I am making the fish stew. Bring Jonas if he is around.\n\nBeijinhos,\nMãe'),
    m('inbox', 75, from('Atelier Team', 'hello@atelier.example'), [ME], 'Welcome to Atelier Mail',
      'Welcome!\n\nAtelier Mail works like the rest of Atelier: the mailbox is a window, every message is a document, and every tool lives in the inspector on the left.\n\n• Every message is a file in Home/Mail — open the folder in Files, drag messages around, or read them in Terminal.\n• Click a message to see its actions in the inspector.\n• Double-click to read it right here; Alt + double-click opens it in its own window.\n• New messages are documents too — drop files onto them to attach.\n\nHappy writing,\nThe Atelier Team'),
    m('inbox', 120, JONAS, [ME], 'That book you lent me',
      'I finally finished it. You were right about the ending. I will bring it on Sunday — promise.\n\nJ.'),
    m('sent', 4, ME, [MAYA], 'Re: Wallpaper options', 'Love the Tiger one. Let us ship it as the default.\n\nAlex'),
    m('sent', 28, ME, [PRIYA], 'Essay draft: Windows, not apps', 'Dear Priya,\n\nPlease find the draft attached. Looking forward to your notes.\n\nBest,\nAlex'),
    m('drafts', 2, ME, [THEO], 'Ideas for the Dock', 'Theo,\n\nWhat if minimized windows showed a live thumbnail in the Dock…'),
    m('mail-travel', 300, from('Nordic Rail', 'tickets@rail.example'), [ME], 'Your ticket: Stockholm → Göteborg',
      'Booking reference: QX4-118\nDeparture: 08:12, platform 14\nSeat: car 4, seat 31 (window)\n\nHave a pleasant journey.'),
    m('archive', 400, THEO, [ME], 'Kick-off: Project X', 'Welcome aboard Project X! Brief and roadmap are in Documents/Project X.\n\nTheo'),
    m('mail-receipts', 200, from('Paper & Ink', 'orders@paperink.example'), [ME], 'Order #2291 — dotted notebook',
      'Thank you for your order.\n\n1 × Dotted notebook A5 — €14.00\nShipping — €3.50\nTotal — €17.50'),
    m('junk', 10, from('Prize Department', 'win@lucky.example'), [ME], 'YOU HAVE WON!!! Claim now',
      'Congratulations! You have been selected… (This is a sample junk message. Nothing to claim.)', { read: false }),
  ];
}
const nodeProps = m => ({ content: formatEml(m), meta: m.attachments?.length ? { attachments: m.attachments.map(a => ({ ...a })) } : {} });

vfs.registerFolder({
  id: MAIL_DIR, name: 'Mail',
  fill(dir, add) {
    for (const b of BOXES) if (!b.smart) add(dir, b.name, { type: 'dir', id: folderOf(b.id) });
    add(dir, 'Travel', { type: 'dir', id: 'mail-travel' });
    add(dir, 'Receipts', { type: 'dir', id: 'mail-receipts' });
    for (const m of samples()) add(folderOf(m.box), emlName(m.subject), { ...nodeProps(m), created: m.date, modified: m.date });
  },
});

// ---- account settings (a tiny store) ----------------------------------------------------
const acct = makeStore('mail', () => ({
  account: { name: ME.name, email: ME.email, signature: 'Alex\n— sent from Atelier Mail', preview: 2, markRead: true, simulate: true, sound: false },
  pool: 0,
}), 2);
export const account = () => acct.data.account;

/** Home/Mail and its standard mailboxes; recreated (empty) if someone deleted them. */
export function ensureMail() {
  if (!vfs.get(MAIL_DIR)) vfs.ensureFolder(MAIL_DIR);
  for (const b of BOXES) if (!b.smart && !vfs.get(folderOf(b.id))) vfs.create(MAIL_DIR, b.name, { type: 'dir', id: folderOf(b.id) });
}

// ---- reading -------------------------------------------------------------------------
const cache = new Map(); // node id → { content, parent, meta, msg }
function parse(n) {
  const c = cache.get(n.id);
  if (c && c.content === n.content && c.parent === n.parent && c.meta === n.meta) return c.msg;
  const msg = { ...parseEml(n.content), id: n.id, box: boxOf(n.parent), folder: n.parent, attachments: n.meta?.attachments || [] };
  if (!msg.date) msg.date = n.created;
  cache.set(n.id, { content: n.content, parent: n.parent, meta: n.meta, msg });
  return msg;
}
/** The message stored in vfs node `id` (anywhere in the file system), or null. */
export function message(id) { const n = vfs.get(id); return n && n.kind === 'mail' && n.type === 'file' ? parse(n) : null; }
/** Every mailbox: the standard ones (Flagged is smart), then your own folders A–Z. */
export function mailboxes() {
  const sys = BOXES.filter(b => b.smart || vfs.get(folderOf(b.id))).map(b => ({ ...b, name: b.smart ? b.name : vfs.get(folderOf(b.id)).name }));
  const custom = vfs.sorted(MAIL_DIR).filter(n => n.type === 'dir' && !SYSTEM.includes(boxOf(n.id)))
    .map(n => ({ id: n.id, name: n.name, icon: 'folder', custom: true }));
  return [...sys, ...custom];
}
/** All messages in all mailboxes. */
export function allMessages() {
  if (!vfs.get(MAIL_DIR)) return [];
  const out = [];
  for (const f of vfs.children(MAIL_DIR)) if (f.type === 'dir') for (const n of vfs.children(f.id)) if (n.type === 'file' && n.kind === 'mail') out.push(parse(n));
  return out;
}

// ---- writing -------------------------------------------------------------------------
/** Create a message file in mailbox `box`. Returns the parsed message. */
export function createMessage(box, m) {
  ensureMail();
  const folder = vfs.get(folderOf(box)) ? folderOf(box) : folderOf('inbox');
  const n = vfs.create(folder, emlName(m.subject), nodeProps({ date: Date.now(), ...m }));
  return parse(n);
}
/** Change fields of message `id` (rewrites the file; renames it when the subject changes). */
export function updateMessage(id, patch) {
  const n = vfs.get(id), cur = message(id);
  if (!n || !cur) return null;
  const m = { ...cur, ...patch };
  const meta = { ...n.meta };
  if ('attachments' in patch) { if (m.attachments?.length) meta.attachments = m.attachments.map(a => ({ ...a })); else delete meta.attachments; }
  vfs.update(id, { content: formatEml(m), meta });
  if ('subject' in patch && emlName(cur.subject) !== emlName(m.subject)) vfs.rename(id, emlName(m.subject));
  return message(id);
}
/** Move message `id` to mailbox `box` (moves the file). */
export function moveMessage(id, box) {
  ensureMail();
  return vfs.move(id, folderOf(box));
}
export const deleteMessage = id => vfs.remove(id);
export function newMailbox(name) { ensureMail(); return vfs.mkdir(MAIL_DIR, name).id; }

/** Is this vfs event about mail? */
function touchesMail(e) {
  if (!e || e.type === 'reset' || e.type === 'remove') return true;
  if (cache.has(e.id)) return true;
  return vfs.get(e.id) ? vfs.isAncestor(MAIL_DIR, e.id) : false;
}
/** Subscribe to changes of mail files, mailboxes and account settings. */
export function onMail(fn) {
  const a = acct.on(fn), b = bus.on('vfs', e => { if (touchesMail(e)) fn(e); });
  return () => { a(); b(); };
}

/** Advance the "Get Mail" pool; returns the next incoming message or null. */
export function nextPooled() { const p = POOL[acct.data.pool || 0]; if (p) { acct.data.pool = (acct.data.pool || 0) + 1; acct.commit({}); } return p || null; }
export const saveAccount = () => acct.commit({});

/** Compatibility façade (Companion reads `mail.data.messages` and `mail.data.account`). */
export const mail = {
  get data() { return { account: acct.data.account, messages: allMessages(), folders: mailboxes().filter(b => b.custom) }; },
  commit: saveAccount,
  on: onMail,
};

// Incoming mail for "Get Mail" — delivered one at a time.
export const POOL = [
  [from('Quarterly Review', 'news@quarterly.example'), 'This month: interfaces that disappear', 'In this issue: why the best tools hide until you need them, a visit to a type foundry, and letters from readers.\n\nRead online at quarterly.example.'],
  [MAYA, 'Coffee later?', 'Coffee at 4? I want to show you the new icon sketches.\n\nM.'],
  [from('Calendar', 'calendar@atelier.example'), 'Reminder: Roadmap sync', 'Roadmap sync starts in 30 minutes.'],
  [TOMAS, 'Route photos', 'Found photos of the new routes. The orange one looks impossible.\n\nT.'],
];

// Canned answers for simulated replies.
export const REPLIES = [
  'Thanks, got it — I will take a proper look tonight.',
  'Sounds good to me. Let us talk tomorrow?',
  'Perfect, thank you! That is exactly what I needed.',
  'Ha, yes. Agreed on all points.',
  'Received. I will get back to you by the end of the week.',
];
