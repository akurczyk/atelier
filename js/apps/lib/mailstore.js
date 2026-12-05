// Mail data: account, mailboxes and messages (local, fictional, no network).
import { makeStore, newId } from './store.js';
import { ME } from './people.js';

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
const me = from(ME.name, ME.email);

export const BOXES = [
  { id: 'inbox', name: 'Inbox', icon: 'mailbox' },
  { id: 'flagged', name: 'Flagged', icon: 'flag', smart: true },
  { id: 'drafts', name: 'Drafts', icon: 'file-text' },
  { id: 'sent', name: 'Sent', icon: 'send' },
  { id: 'archive', name: 'Archive', icon: 'archive' },
  { id: 'junk', name: 'Junk', icon: 'junk' },
  { id: 'trash', name: 'Trash', icon: 'trash' },
];

function seed() {
  const m = (box, h, f, to, subject, body, extra = {}) => ({ id: newId('m'), box, date: ago(h), from: f, to, cc: [], subject, body, read: true, flagged: false, attachments: [], ...extra });
  return {
    account: { name: ME.name, email: ME.email, signature: 'Alex\n— sent from Atelier Mail', preview: 2, markRead: true, simulate: true, sound: false },
    folders: [{ id: 'f-travel', name: 'Travel' }, { id: 'f-receipts', name: 'Receipts' }],
    pool: 0,
    messages: [
      m('inbox', 0.4, MAYA, [me], 'Inspector mockups, round two',
        'Hi Alex,\n\nI pushed the second round of inspector mockups. The big change: every disclosure section now remembers whether you opened it, per app — so Settings-like things stay out of the way until you need them.\n\nCould you have a look before Thursday? The calendar month navigator is the one I am least sure about.\n\nThanks!\nMaya',
        { read: false, flagged: true, attachments: [{ name: 'Inspector notes.txt', kind: 'text', content: 'Inspector — round two\n\n1. Navigation at the top, always open\n2. Selection in the middle\n3. Settings collapsed at the bottom\n\nOpen question: should the month navigator show week numbers?' }] }),
      m('inbox', 1.2, TOMAS, [me], 'Climbing on Thursday?',
        'Hey!\n\nAre you in for Thursday? The new wall at the gym opened and I hear the overhang routes are brutal (in a good way).\n\n7 pm as usual?\n\nT.', { read: false }),
      m('inbox', 3.5, PRIYA, [me], 'Essay draft — a few notes',
        'Dear Alex,\n\nThank you for the draft of “Windows, not apps”. It reads beautifully. Three small notes:\n\n1. The opening anecdote about the Xerox Star could be shorter.\n2. I would love one more concrete example of the inspector in use.\n3. Could we have a figure? A screenshot would do.\n\nDeadline is the 20th, as agreed.\n\nWarm regards,\nPriya Raman\nQuarterly Review', { read: false }),
      m('inbox', 7, THEO, [me], 'Roadmap sync moved to 2 pm',
        'Quick heads-up: the roadmap sync moves to 2 pm today. Same room, same coffee.\n\nAgenda is in Project X/Roadmap.doc.\n\nTheo'),
      m('inbox', 26, AIKO, [me], 'Paper on spatial file managers',
        'Hi Alex,\n\nAs promised, here is the paper I mentioned on spatial file managers and why people liked them (and why they disappeared). Section 4 is the interesting one.\n\nBest,\nAiko', { attachments: [{ name: 'Spatial notes.txt', kind: 'text', content: 'Spatial file managers — reading notes\n\n• One window per folder\n• Windows remember size and position\n• The folder IS the window\n\nWhy they faded: browsers trained people to navigate in place.' }] }),
      m('inbox', 30, SAM, [me], 'Photos from the lake',
        'Alex — the photos from the alpine lake trip are in your Pictures folder now (Alpine Lake.svg). The light that morning was unreal.\n\nPrint one for the studio?\n\nSam', { flagged: true }),
      m('inbox', 50, INES, [me], 'Sunday lunch',
        'Querido,\n\nSunday lunch at 1? I am making the fish stew. Bring Jonas if he is around.\n\nBeijinhos,\nMãe'),
      m('inbox', 75, from('Atelier Team', 'hello@atelier.example'), [me], 'Welcome to Atelier Mail',
        'Welcome!\n\nAtelier Mail works like the rest of Atelier: the mailbox is a window, every message is a document, and every tool lives in the inspector on the left.\n\n• Click a message to see its actions in the inspector.\n• Double-click to read it right here; Alt + double-click opens it in its own window.\n• New messages are documents too — drop files onto them to attach.\n\nHappy writing,\nThe Atelier Team'),
      m('inbox', 120, JONAS, [me], 'That book you lent me',
        'I finally finished it. You were right about the ending. I will bring it on Sunday — promise.\n\nJ.'),
      m('sent', 4, me, [MAYA], 'Re: Wallpaper options',
        'Love the Tiger one. Let us ship it as the default.\n\nAlex'),
      m('sent', 28, me, [PRIYA], 'Essay draft: Windows, not apps',
        'Dear Priya,\n\nPlease find the draft attached. Looking forward to your notes.\n\nBest,\nAlex'),
      m('drafts', 2, me, [THEO], 'Ideas for the Dock',
        'Theo,\n\nWhat if minimized windows showed a live thumbnail in the Dock…'),
      m('f-travel', 300, from('Nordic Rail', 'tickets@rail.example'), [me], 'Your ticket: Stockholm → Göteborg',
        'Booking reference: QX4-118\nDeparture: 08:12, platform 14\nSeat: car 4, seat 31 (window)\n\nHave a pleasant journey.'),
      m('archive', 400, THEO, [me], 'Kick-off: Project X', 'Welcome aboard Project X! Brief and roadmap are in Documents/Project X.\n\nTheo'),
      m('f-receipts', 200, from('Paper & Ink', 'orders@paperink.example'), [me], 'Order #2291 — dotted notebook',
        'Thank you for your order.\n\n1 × Dotted notebook A5 — €14.00\nShipping — €3.50\nTotal — €17.50'),
      m('junk', 10, from('Prize Department', 'win@lucky.example'), [me], 'YOU HAVE WON!!! Claim now',
        'Congratulations! You have been selected… (This is a sample junk message. Nothing to claim.)', { read: false }),
    ],
  };
}

export const mail = makeStore('mail', seed);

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
