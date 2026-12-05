// Reader's readable summaries of web links. Many sites refuse to be shown in a frame, so Reader
// shows a calm summary card for a link: the seeded reading list has hand-written ones; any other
// link gets a short excerpt generated from its address and title (all fake, like the rest).
const A = {
  'https://en.wikipedia.org/wiki/Xerox_Star': {
    title: 'Xerox Star', site: 'Wikipedia', minutes: 6,
    paras: [
      'The Xerox Star, released in 1981 as the 8010 Information System, was the first commercial computer to put a desktop metaphor, icons, windows and a mouse in front of office workers rather than researchers.',
      'Its designers began not with programs but with the objects people already handled: documents, folders, file drawers, in- and out-baskets, printers. Every object on the screen could be selected and then acted on with a handful of universal keys — Move, Copy, Delete, Show Properties, Again and Undo.',
      'There was no command to start an application. To write a memo, you copied a blank memo from a stationery pad and opened it. The kind of document decided what you could do with it, which made the Star one of the purest document-centric systems ever shipped.',
      'Property sheets let you inspect and change any object — a paragraph, a character, a whole document — in the same way. The idea returned decades later in inspectors and in today’s “details” panels.',
      'The Star was expensive and slow, and it sold poorly. But Apple’s Lisa and Macintosh teams studied it closely, and much of what we now call a graphical user interface can be traced to the decisions its team wrote down in their design notes.',
    ],
  },
  'https://en.wikipedia.org/wiki/Apple_Lisa': {
    title: 'Apple Lisa', site: 'Wikipedia', minutes: 5,
    paras: [
      'The Lisa, introduced by Apple in 1983, was a personal computer for business with a graphical interface, a mouse and protected memory — remarkable for its time, and priced far beyond most buyers.',
      'Its Office System was organised around documents. Each kind of document had a stationery pad on the desktop; tearing off a sheet created a new document of that kind. People rarely had to think about which program was involved.',
      'The Lisa also pioneered ideas that later vanished: a desktop that remembered where every window had been left, documents saved continuously, and a clear sense that the user’s work, not the software, was what lived on the screen.',
      'Commercially it failed, and the cheaper Macintosh took its place. Many of its most document-centric choices were dropped on the way.',
    ],
  },
  'https://en.wikipedia.org/wiki/NeXTSTEP': {
    title: 'NeXTSTEP', site: 'Wikipedia', minutes: 5,
    paras: [
      'NeXTSTEP was the object-oriented operating system of NeXT, the company Steve Jobs founded after leaving Apple. It ran on NeXT’s own black workstations from 1989 and later on ordinary PCs.',
      'Its interface introduced the Dock, a vertical column of application icons along the edge of the screen, and the Inspector: a single floating panel that showed the properties of whatever was selected, in any application.',
      'Developers loved its frameworks, which let small teams build sophisticated applications quickly. The first web browser was written on a NeXT computer.',
      'When Apple bought NeXT in 1997, NeXTSTEP became the foundation of Mac OS X, and later of iOS. The inspector survived as a design pattern; the document-centric ambitions of the era mostly did not.',
    ],
  },
  'https://en.wikipedia.org/wiki/OpenDoc': {
    title: 'OpenDoc', site: 'Wikipedia', minutes: 4,
    paras: [
      'OpenDoc was a software component framework created by Apple, IBM and others in the mid-1990s. Its aim was to let a single document hold “parts” — text, a chart, a picture, a spreadsheet — each edited in place by a small, specialised component.',
      'Instead of buying one large application that tried to do everything, people would assemble the tools they needed, and the document would stay at the centre.',
      'The idea was elegant, but the implementation was memory-hungry and slow on the computers of the day, and few developers had a business reason to build components. Apple cancelled OpenDoc in 1997.',
    ],
  },
  'https://en.wikipedia.org/wiki/Canon_Cat': {
    title: 'Canon Cat', site: 'Wikipedia', minutes: 4,
    paras: [
      'The Canon Cat was a small text-oriented computer designed by Jef Raskin and released in 1987. It had no desktop, no files to open and no applications to launch.',
      'Everything the user wrote lived in one long continuous text. To move around, you held a “Leap” key and typed what you were looking for; the cursor jumped there instantly.',
      'Raskin argued that modes and applications were the source of most interface errors. The Cat was his attempt to remove them entirely — a radical, humane design that sold only a few thousand units.',
    ],
  },
  'https://en.wikipedia.org/wiki/Spatial_file_manager': {
    title: 'Spatial file managers', site: 'Wikipedia', minutes: 3,
    paras: [
      'A spatial file manager treats each folder as a single, persistent window: a folder always opens in the same place, at the same size, with its icons where you left them.',
      'Because there is exactly one window per folder, people can rely on spatial memory — “the invoices are in the window at the bottom left” — the way they remember where things are on a real desk.',
      'The classic Mac OS Finder worked this way. Most modern file managers are browsers instead: one window navigates between many folders, which is flexible but forgets where things were.',
    ],
  },
  'https://en.wikipedia.org/wiki/Aqua_(user_interface)': {
    title: 'Aqua', site: 'Wikipedia', minutes: 3,
    paras: [
      'Aqua is the visual theme Apple introduced with Mac OS X in 2000: translucent “lickable” buttons, pinstripes, brushed metal and a Dock that magnified its icons under the pointer.',
      'Over the following decade the look was gradually flattened. Today’s macOS keeps the name and the translucent materials, but the gloss is gone.',
    ],
  },
};

const hash = s => { let x = 2166136261; for (const c of String(s)) x = Math.imul(x ^ c.charCodeAt(0), 16777619); return x >>> 0; };
const OPENERS = [
  t => `${t} is the kind of page you save for a quiet moment: it rewards reading slowly, from the top.`,
  t => `This piece on ${t.toLowerCase()} starts with a simple observation and follows it further than you expect.`,
  t => `A long read about ${t.toLowerCase()}, with more history in it than the title suggests.`,
];
const MIDDLES = [
  'The author keeps returning to one question: what would change if the things we work on, not the programs we use, were at the centre?',
  'There are examples from old systems that most people have forgotten, and a few that are still around under other names.',
  'Halfway through, the argument turns practical: small decisions about windows, names and folders turn out to matter more than big ideas.',
  'It is generous with references, and most of them are worth following up later.',
];

/** { title, site, minutes, paras, generated } for a link node. */
export function articleFor(url, fallbackTitle = '') {
  if (A[url]) return { ...A[url], generated: false };
  let host = '';
  try { host = new URL(url).hostname.replace(/^www\./, ''); } catch { /* not a URL */ }
  const title = fallbackTitle || host || 'Saved page';
  const k = hash(url);
  return {
    title, site: host || 'the web', minutes: 3 + (k % 6), generated: true,
    paras: [OPENERS[k % OPENERS.length](title), MIDDLES[k % MIDDLES.length], MIDDLES[(k >> 3) % MIDDLES.length] === MIDDLES[k % MIDDLES.length] ? MIDDLES[(k + 1) % MIDDLES.length] : MIDDLES[(k >> 3) % MIDDLES.length],
      'Reader shows a summary here because many sites refuse to be shown inside another page. Open it in a browser tab to read the original.'],
  };
}
