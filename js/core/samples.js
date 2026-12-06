// Sample content for the virtual file system: the "disk" of Alex Morgan (alex@atelier.example),
// an interaction designer at Atelier working on Project X — a document-centric workspace — and
// writing an essay about it, "Windows, not apps", for Priya Raman at the Quarterly Review.
// People come from Contacts (js/apps/lib/people.js); mail and messages refer to these files by
// name ("Project X/Roadmap.doc", "Alpine Lake.svg"), so keep names in step with them.
//
// Documents use the HTML subset the Text Editor writes: h1–h3, p, ul/ol/li, blockquote, pre, hr,
// b/i/a/img. Links between documents are `vfs:<node id>`, so files that are linked to have
// stable ids (below). Stationery uses {{date}}, filled in when Files makes a new document from it.
const W = 1600, H = 1000;
const wrap = (body, defs = '') => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}"><defs>${defs}</defs>${body}</svg>`;

export const pictures = {
  // Sam Okafor's photos from the lake trip (Mail: "Photos from the lake").
  'Alpine Lake.svg': wrap(
    `<rect width="${W}" height="${H}" fill="url(#k)"/><path d="M0 560 300 260 470 420 640 200 900 520 1100 300 1320 480 1600 330V620H0Z" fill="#5d7fa8"/><path d="M640 200 700 270 660 300 600 260Z M300 260 350 310 320 330 270 300Z" fill="#fff"/><path d="M0 620 420 520 800 600 1200 520 1600 600V640H0Z" fill="#2f5a46"/><rect y="640" width="${W}" height="360" fill="url(#w)"/><path d="M0 640 300 940 470 780 640 1000 Z" fill="#5d7fa8" opacity=".25"/>`,
    `<linearGradient id="k" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#b9dcf7"/><stop offset="1" stop-color="#eef6ff"/></linearGradient><linearGradient id="w" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#3f7fa6"/><stop offset="1" stop-color="#14405c"/></linearGradient>`),
  'Sunset.svg': wrap(
    `<rect width="${W}" height="${H}" fill="url(#s)"/><circle cx="800" cy="640" r="170" fill="#ffd88a" opacity=".95"/><path d="M0 700 260 560 470 660 700 520 930 690 1160 560 1400 650 1600 580V1000H0Z" fill="#3a1640"/><path d="M0 800 300 690 560 790 820 700 1100 810 1360 720 1600 790V1000H0Z" fill="#1d0b26"/>`,
    `<linearGradient id="s" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#2b1055"/><stop offset=".55" stop-color="#d53a6a"/><stop offset="1" stop-color="#ffb26b"/></linearGradient>`),
  // A poster for the studio wall.
  'Bauhaus.svg': wrap(
    `<rect width="${W}" height="${H}" fill="#f3ead8"/><rect x="140" y="140" width="520" height="520" fill="#e63946"/><circle cx="1050" cy="420" r="300" fill="#1d3557"/><path d="M600 900 900 380 1200 900Z" fill="#f4a261"/><rect x="1240" y="640" width="220" height="220" fill="#2a9d8f"/><circle cx="400" cy="800" r="110" fill="#e9c46a"/>`),
  // Lisbon, from the October trip home (album "Lisbon").
  'Tram 28.svg': wrap(
    `<rect width="${W}" height="${H}" fill="url(#l)"/><path d="M0 520 180 470 330 500 520 430 760 470 980 400 1220 450 1420 410 1600 440V760H0Z" fill="#f2c9a0"/>`
    + [0, 1, 2, 3, 4, 5, 6, 7].map(i => `<rect x="${40 + i * 200}" y="${430 + (i % 3) * 22}" width="150" height="${190 - (i % 3) * 22}" fill="${['#f6e3c5', '#e9a27c', '#f3d9a6', '#cfe0e8', '#f0b8a4', '#efe4d0', '#e8c07a', '#d9e6d2'][i]}"/><path d="M${30 + i * 200} ${430 + (i % 3) * 22} h170 l-20 -36 h-130Z" fill="#c4583d"/>` + [0, 1].map(j => `<rect x="${62 + i * 200 + j * 62}" y="${470 + (i % 3) * 22}" width="40" height="52" rx="4" fill="#5b6b7a" opacity=".55"/>`).join('')).join('')
    + `<rect y="760" width="${W}" height="240" fill="#9a8f84"/><path d="M0 860H1600M0 900H1600" stroke="#6d635a" stroke-width="8"/><path d="M700 300 760 380M900 300 840 380" stroke="#333" stroke-width="5"/><path d="M200 330H1500" stroke="#333" stroke-width="3"/>`
    + `<rect x="420" y="390" width="760" height="420" rx="40" fill="#f5c518"/><rect x="420" y="700" width="760" height="70" fill="#fff4cf"/><rect x="420" y="770" width="760" height="40" rx="10" fill="#3b3b3b"/>`
    + [0, 1, 2, 3, 4].map(i => `<rect x="${460 + i * 140}" y="440" width="110" height="160" rx="14" fill="#2c3e50" opacity=".85"/>`).join('')
    + `<text x="800" y="680" font-family="Inter, system-ui, sans-serif" font-size="56" font-weight="800" text-anchor="middle" fill="#3b3b3b">28  PRAZERES</text><circle cx="560" cy="830" r="36" fill="#222"/><circle cx="1040" cy="830" r="36" fill="#222"/>`,
    `<linearGradient id="l" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#7ec3f0"/><stop offset="1" stop-color="#e6f4ff"/></linearGradient>`),
  'Orbit.svg': wrap(
    `<rect width="${W}" height="${H}" fill="#0d0d18"/>` + Array.from({ length: 7 }, (_, i) => `<circle cx="800" cy="500" r="${70 + i * 62}" fill="none" stroke="hsl(${250 - i * 22} 80% 70%)" stroke-width="${2 + (i % 3)}" opacity="${0.9 - i * 0.08}"/>`).join('') + `<circle cx="800" cy="500" r="46" fill="#ffd166"/><circle cx="1110" cy="380" r="16" fill="#7bdff2"/><circle cx="460" cy="660" r="22" fill="#f28482"/><circle cx="1210" cy="720" r="10" fill="#cdb4db"/>`),
};

// Maya's inspector wireframe (Project X). Also embedded as the figure in "Inspector notes".
const F = 'font-family="Inter, system-ui, sans-serif"';
const bar = (x, y, w, c = '#d9dde5') => `<rect x="${x}" y="${y}" width="${w}" height="10" rx="5" fill="${c}"/>`;
export const wireframe = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 760" width="1200" height="760">`
  + `<rect width="1200" height="760" fill="#eef1f6"/>`
  // the left panel with its three tiers
  + `<rect x="40" y="40" width="320" height="600" rx="20" fill="#fff"/>`
  + `<rect x="64" y="64" width="40" height="40" rx="10" fill="#3b82f6"/>${bar(118, 70, 150, '#b8beca')}${bar(118, 90, 90)}`
  + `<rect x="60" y="124" width="280" height="150" rx="12" fill="#dbeafe"/><text x="78" y="154" ${F} font-size="17" font-weight="700" fill="#1d4ed8">1 · Navigation, main actions</text>${bar(78, 176, 230, '#bfd3f6')}${bar(78, 200, 190, '#bfd3f6')}${bar(78, 224, 210, '#bfd3f6')}${bar(78, 248, 120, '#bfd3f6')}`
  + `<rect x="60" y="290" width="280" height="190" rx="12" fill="#ede9fe"/><text x="78" y="320" ${F} font-size="17" font-weight="700" fill="#6d28d9">2 · The selection</text><rect x="78" y="338" width="244" height="72" rx="8" fill="#ddd6fe"/>${bar(78, 426, 200, '#d4cbf7')}${bar(78, 450, 150, '#d4cbf7')}`
  + ['Info', 'Tags', 'Settings'].map((t, i) => `<text x="78" y="${528 + i * 36}" ${F} font-size="16" fill="#8e8e93">▸  ${t}</text>`).join('')
  + `<text x="200" y="626" ${F} font-size="13" fill="#8e8e93" text-anchor="middle">3 · collapsed details</text>`
  // the window: content only
  + `<rect x="400" y="40" width="760" height="600" rx="20" fill="#fff"/><path d="M400 60a20 20 0 0 1 20-20h720a20 20 0 0 1 20 20v28H400Z" fill="#c7d7f5"/>`
  + `<circle cx="428" cy="64" r="7" fill="#ff5f57"/><circle cx="450" cy="64" r="7" fill="#febc2e"/><circle cx="472" cy="64" r="7" fill="#28c840"/><text x="780" y="70" ${F} font-size="16" font-weight="600" fill="#33405a" text-anchor="middle">Windows, not apps.doc</text>`
  + `<rect x="470" y="128" width="380" height="22" rx="6" fill="#b8beca"/>` + [0, 1, 2, 3, 4].map(i => bar(470, 178 + i * 26, [620, 590, 610, 540, 330][i])).join('')
  + [0, 1, 2, 3].map(i => bar(470, 336 + i * 26, [600, 620, 560, 410][i])).join('')
  + `<rect x="470" y="452" width="300" height="140" rx="10" fill="#eef1f6"/>` + [0, 1, 2].map(i => bar(796, 462 + i * 26, [260, 230, 180][i])).join('')
  + `<text x="600" y="700" ${F} font-size="18" fill="#55555c" text-anchor="middle">The window shows only its content. Every tool lives in the inspector.</text>`
  + `</svg>`;
const wireframeURL = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(wireframe);

// Stable ids of linked documents.
export const ID = {
  essay: 'doc-essay', brief: 'px-brief', roadmap: 'px-roadmap', inspector: 'px-inspector', kickoff: 'px-kickoff',
  wireframe: 'px-wireframe', reading: 'px-reading', invoice: 'doc-invoice', stationery: 'stationery', bookmarks: 'bookmarks',
};
const link = (id, text) => `<a href="vfs:${id}">${text}</a>`;

/** Documents/Try It.doc (node id 'welcome'): short and hands-on; Atelier.pdf has the background. */
export const tryItDoc = `<h1>Try It</h1>
<p style="color:#8b8b93"><i>Things to try in five minutes. For the ideas behind Atelier, read <a href="vfs:atelier-pdf">Atelier.pdf</a>.</i></p>
<h2>1 · Open the Launcher and do a sum</h2>
<p>Push the pointer into the <b>bottom-left corner</b> (or click the first button in the Dock) and type <i>12*(3+4)</i>. The answer appears as you type; Enter copies it.</p>
<h2>2 · Give this window a colour</h2>
<p>Click the colour chip next to “Text Editor” at the top of the panel, or right-click this window’s title bar, and pick blue. Then push the pointer into the <b>bottom-right corner</b>: All Windows can show only the blue ones.</p>
<h2>3 · Snap two windows side by side</h2>
<p>Drag this window by its title bar to the left edge of the screen until the outline appears, and let go. Open ${link('pictures', 'Pictures')} and drag it to the right edge. The top edge fills the screen.</p>
<h2>4 · Drag a file onto a window</h2>
<p>Drag a picture from the Pictures window into this text: it is inserted where you drop it. Drag one onto a folder instead, and it moves there.</p>
<h2>5 · A contact is a file</h2>
<p>Open the ${link('contacts', 'Contacts')} folder. Every person is a <i>.vcf</i> card: select one to read it in the inspector, double-click it to open it in Contacts.</p>
<h2>6 · Ask Companion</h2>
<p>Open Companion from the Dock and ask “What’s on my calendar today?” or “Summarise Try It.doc”. It works with the same windows and files you do.</p>
<blockquote>Every tool is in the inspector on the left. Click into this text and watch it change.</blockquote>`;

export const essayDoc = `<h1>Windows, not apps</h1>
<p style="color:#8b8b93"><i>Draft 2 · Alex Morgan · for Priya Raman, Quarterly Review · due on the 20th</i></p>
<p>In 1981, a secretary sitting at a Xerox Star did not open a word processor. She opened a <i>memo</i>. The memo was a little picture of a sheet of paper on a picture of a desk, and when she was done with it, she closed it, and it went back to being a sheet of paper on the desk. Nowhere on that screen was there anything called an application.</p>
<p>Forty years later we spend our days the other way round. We start an app, and then we go looking for our work inside it: in its sidebar, its tabs, its recent-files menu. The thing we care about — the letter, the drawing, the conversation — has become a guest in someone else’s house.</p>
<h2>The document is the unit</h2>
<p>A document-centric interface makes one promise: <b>everything you work on is an object you can see, name, move and keep</b>. A contact is a card. A meeting is a sheet in the calendar folder. An email is a letter in a mailbox folder. If it exists, you can find it in the file system and drag it onto something else.</p>
<ul><li>Opening an existing thing navigates where you are; asking for a new window is a deliberate act.</li><li>Making something new always makes a new window, because it is a new object.</li><li>The color of a window belongs to the work, not to the program that draws it.</li></ul>
<h2>One inspector</h2>
<p>If windows hold only content, the tools have to live somewhere. NeXTSTEP’s answer was the inspector: one panel that shows what you can do with whatever is selected. In our prototype it is ordered by how often you need it — moving around first, then the selection, then the details, folded away.</p>
<p><i>[Figure 1: Maya’s ${link(ID.wireframe, 'inspector wireframe')}, or a screenshot. Priya asked for one.]</i></p>
<h2>What we lost on the way</h2>
<p>Apple tried twice. The Lisa organised its office around stationery pads you tear documents from; OpenDoc let a single document hold parts edited by different components. Both were early, slow, and gone within a few years. The idea stayed right; the machines and the business did not.</p>
<blockquote>The question is not whether people think in documents. They always have. It is whether our software lets them.</blockquote>
<h2>Reading</h2>
<p>Notes and sources are in the ${link(ID.reading, 'Reading list')} folder: ${link('rl-star', 'Xerox Star')}, ${link('rl-lisa', 'Apple Lisa')}, ${link('rl-next', 'NeXTSTEP')}, ${link('rl-opendoc', 'OpenDoc')}.</p>`;

export const briefDoc = `<h1>Project X — Brief</h1>
<p><b>Goal:</b> a calm, document-centric workspace prototype, good enough to put in front of people by the end of the quarter.</p>
<p><b>Team:</b> Theo Martin (product), Maya Lindqvist (design, Northlight Studio), Alex Morgan (interaction and writing). Aiko Tanaka (Kumo Labs) advises on research.</p>
<h2>Principles</h2>
<ol><li>Every object is a window. No tabs.</li><li>Windows, not apps, are what you arrange.</li><li>No toolbars inside windows: one inspector for every tool.</li><li>Everything is a file — contacts, events, mail and conversations included.</li></ol>
<h2>Out of scope</h2>
<ul><li>Real sync, accounts and sharing.</li><li>Keeping windows across a restart (for now).</li></ul>
<h2>Where things are</h2>
<ul><li>${link(ID.roadmap, 'Roadmap')} — stages and the agenda for the next sync.</li><li>${link(ID.inspector, 'Inspector notes')} — Maya’s second round, with the wireframe.</li><li>${link(ID.kickoff, 'Kick-off notes')} — what we agreed on day one.</li><li>${link(ID.essay, 'Windows, not apps')} — the essay that explains the idea to outsiders.</li></ul>
<h3>Open questions</h3>
<p>Should window colors follow a project automatically? Should the Dock remember where each window was?</p>`;

export const roadmapDoc = `<h1>Roadmap</h1>
<h3>Stage 1 — Skeleton ✓</h3><p>Screen layout, window manager, window colors, hot corners, All Windows, Launcher.</p>
<h3>Stage 2 — Inspector ✓</h3><p>The declarative inspector, Files and the Text Editor.</p>
<h3>Stage 3 — Everything is a document · now</h3><p>Contacts, calendar events, mail and conversations become files. Stationery for new documents. Bookmarks as link files.</p>
<h3>Stage 4 — Polish</h3><p>Motion, typography, the dark theme, a round of user tests.</p>
<hr>
<h2>Roadmap sync — agenda</h2>
<ol><li>Stage 3: what still lives outside the file system?</li><li>Maya’s inspector round two (see ${link(ID.inspector, 'Inspector notes')}).</li><li>Week numbers in the month navigator: yes or no.</li><li>Who runs the user tests in January?</li></ol>`;

export const inspectorDoc = `<h1>Inspector notes — round two</h1>
<p><i>From Maya’s mockups. Review before Thursday.</i></p>
<img src="${wireframeURL}" alt="Inspector wireframe">
<h2>Three tiers</h2>
<ol><li><b>Always open, at the top:</b> moving around and the main actions — the path in Files, back and forward in the browser, Now Playing in Music.</li><li><b>Open:</b> the selection and what you do with it.</li><li><b>Collapsed:</b> details and settings. Each app remembers which sections you opened.</li></ol>
<h2>Decisions</h2>
<ul><li>No quick-action button may repeat a tool that is already in the inspector.</li><li>Section titles stay put while you type, so fields never lose focus.</li></ul>
<h2>Open</h2>
<ul><li>Should the calendar’s month navigator show week numbers?</li><li>Does Selection need a preview for every kind of file, or only pictures?</li></ul>`;

export const kickoffDoc = `<h1>Kick-off notes</h1>
<p><b>People:</b> Theo, Maya, Alex<br><b>Where:</b> the studio, room 3</p>
<h2>Agenda</h2>
<ol><li>What Project X is, and what it is not</li><li>How windows behave</li><li>Who does what</li></ol>
<h2>Decisions</h2>
<ul><li>Windows can wear colors; the color belongs to the work.</li><li>The inspector never lives inside a window.</li><li>Minimized windows live in the Dock, as thumbnails.</li></ul>
<h2>Next steps</h2>
<ul><li>Maya: first inspector mockups.</li><li>Alex: write the ${link(ID.brief, 'brief')}.</li><li>Theo: book the user-test room.</li></ul>`;

export const invoiceDoc = `<h1>Invoice 2026-014</h1>
<p><b>From:</b> Alex Morgan · alex@atelier.example<br><b>To:</b> Quarterly Review, attn. Priya Raman</p>
<ul><li>Essay “Windows, not apps”, 3,000 words — €900.00</li><li>Figure and image rights — €150.00</li></ul>
<p><b>Total due: €1,050.00</b> · payable within 30 days of publication.</p>
<p style="color:#8b8b93">Made from the Invoice stationery.</p>`;

// Stationery (Home/Stationery): Files' New section offers these; {{date}} becomes today's date.
export const stationery = [
  ['Letter.doc', `<p style="text-align:right">Alex Morgan<br>alex@atelier.example<br>{{date}}</p><p>Dear …,</p><p><br></p><p>Kind regards,</p><p>Alex</p>`],
  ['Meeting Notes.doc', `<h1>Meeting notes</h1><p><b>Date:</b> {{date}}<br><b>People:</b> </p><h2>Agenda</h2><ol><li><br></li></ol><h2>Decisions</h2><ul><li><br></li></ul><h2>Next steps</h2><ul><li><br></li></ul>`],
  ['Project Brief.doc', `<h1>Project — Brief</h1><p><b>Goal:</b> </p><p><b>Team:</b> </p><h2>Principles</h2><ol><li><br></li></ol><h2>Out of scope</h2><ul><li><br></li></ul><h3>Open questions</h3><p><br></p>`],
  ['Invoice.doc', `<h1>Invoice</h1><p><b>Date:</b> {{date}}<br><b>From:</b> Alex Morgan · alex@atelier.example<br><b>To:</b> </p><ul><li>Description — €0.00</li></ul><p><b>Total due: €0.00</b> · payable within 30 days.</p>`],
  ['To-do.txt', 'To do\n\n[ ] \n[ ] \n[ ] '],
];

// Notes (plain text files in Home/Notes, shown by the Notes app). [name, text, meta, colour tags]
export const sampleNotes = [
  ['Ideas.txt', 'Ideas\n\n- A Dock that remembers where each window was\n- Window colors that follow a project\n- “Deliver” a file by pushing it into a corner\n- Stationery: a template is just a document in a folder\n- Calm notifications: one line, then gone', { pinned: true }, ['yellow']],
  ['Groceries.txt', 'Groceries\n\nCoffee beans\nOat milk\nLemons\nFresh basil\nVinho verde for Sunday lunch at Mãe’s', {}, ['green']],
  ['Book club.txt', 'Book club (Lena’s list)\n\n1. The Design of Everyday Things\n2. A Pattern Language\n3. The Humane Interface — Raskin\n4. Lost in Thought\n\nJonas still has my copy of 2.', {}, ['blue']],
  ['Climbing log.txt', 'Climbing log\n\nThu — new wall with Tomás, orange overhang: 2 falls, then sent it.\nMon — endurance laps, forearms gone.', {}],
  ['Wi-Fi at the studio.txt', 'Wi-Fi at the studio\n\nNetwork: atelier-guest\nPassword: on the whiteboard by the door', { pinned: true }],
];

const readingList = [
  ['rl-star', 'Xerox Star.url', 'https://en.wikipedia.org/wiki/Xerox_Star'],
  ['rl-lisa', 'Apple Lisa.url', 'https://en.wikipedia.org/wiki/Apple_Lisa'],
  ['rl-next', 'NeXTSTEP.url', 'https://en.wikipedia.org/wiki/NeXTSTEP'],
  ['rl-opendoc', 'OpenDoc.url', 'https://en.wikipedia.org/wiki/OpenDoc'],
  ['rl-cat', 'Canon Cat.url', 'https://en.wikipedia.org/wiki/Canon_Cat'],
  ['rl-spatial', 'Spatial file managers.url', 'https://en.wikipedia.org/wiki/Spatial_file_manager'],
  ['rl-aqua', 'Aqua.url', 'https://en.wikipedia.org/wiki/Aqua_(user_interface)'],
];

// Stored properties (vfs.props): what the pictures show, and where the documents stand.
export const pictureProps = {
  'Alpine Lake.svg': { album: 'Alps', place: 'Oeschinen Lake', people: ['Sam Okafor'], rating: 5, liked: true },
  'Sunset.svg': { album: 'Lisbon', place: 'Miradouro da Senhora do Monte, Lisbon', people: ['Inês Costa'], rating: 4 },
  'Tram 28.svg': { album: 'Lisbon', place: 'Alfama, Lisbon', rating: 3 },
  'Bauhaus.svg': { album: 'Studio', place: 'Atelier studio', rating: 3 },
  'Orbit.svg': { album: 'Studio', rating: 2 },
};
const docProps = {
  [ID.essay]: { project: 'Quarterly Review', status: 'Draft', people: ['Priya Raman'] },
  [ID.brief]: { project: 'Project X', status: 'Final' },
  [ID.roadmap]: { project: 'Project X', status: 'In progress' },
  [ID.invoice]: { status: 'Sent', people: ['Priya Raman'] },
};

// Home/Smart Folders: saved queries (a folder with meta.query), listed live by the vfs.
export const smartFolders = [
  ['smart-red', 'Red Tagged', 'tag:red'],
  ['smart-unread', 'Unread Mail', 'kind:mail is:unread'],
  ['smart-lisbon', 'Pictures of Lisbon', 'kind:image album:Lisbon'],
  ['smart-week', 'This Week', 'modified:week -kind:dir'],
  ['smart-favs', 'Favourite People', 'kind:contact is:favorite'],
];
function seedSmartFolders(mk) {
  const dir = mk('root', 'Smart Folders', { type: 'dir', id: 'smart', meta: { smartHome: true } });
  smartFolders.forEach(([id, name, query]) => mk(dir.id, name, { type: 'dir', id, meta: { query } }));
}

/** Bring a file system saved by an older Atelier up to date (schema 1 → 2): add the smart
 *  folders and the stored properties of the sample pictures, without touching user changes. */
export function upgradeHome(mk, nodes) {
  if (!nodes.smart && nodes.root) seedSmartFolders(mk);
  const pics = nodes.pictures?.children || [];
  for (const id of pics) {
    const n = nodes[id];
    if (n && pictureProps[n.name] && !n.props) n.props = { ...pictureProps[n.name] };
  }
  for (const [id, props] of Object.entries(docProps)) if (nodes[id] && !nodes[id].props) nodes[id].props = { ...props };
}

const day = 864e5;
/** Fill a fresh Home. `mk(parentId, name, props)` creates a node; 'root' exists already. */
export function seedHome(mk) {
  const ago = d => { const t = Date.now() - d * day; return { created: t, modified: t }; };
  const docs = mk('root', 'Documents', { type: 'dir', id: 'documents' });
  mk('root', 'Pictures', { type: 'dir', id: 'pictures' });
  const dl = mk('root', 'Downloads', { type: 'dir', id: 'downloads' });

  mk(docs.id, 'Try It.doc', { content: tryItDoc, id: 'welcome', tags: ['blue'], ...ago(60) });
  mk(docs.id, 'Windows, not apps.doc', { content: essayDoc, id: ID.essay, tags: ['orange'], meta: { goal: 3000 }, props: docProps[ID.essay], ...ago(1) });
  mk(docs.id, 'Invoice 2026-014.doc', { content: invoiceDoc, id: ID.invoice, props: docProps[ID.invoice], ...ago(9) });

  const px = mk(docs.id, 'Project X', { type: 'dir', id: 'projectx', tags: ['purple'] });
  mk(px.id, 'Brief.doc', { content: briefDoc, id: ID.brief, tags: ['purple'], props: docProps[ID.brief], ...ago(40) });
  mk(px.id, 'Roadmap.doc', { content: roadmapDoc, id: ID.roadmap, props: docProps[ID.roadmap], ...ago(7) });
  mk(px.id, 'Inspector notes.doc', { content: inspectorDoc, id: ID.inspector, tags: ['red'], ...ago(0.4) });
  mk(px.id, 'Kick-off notes.doc', { content: kickoffDoc, id: ID.kickoff, ...ago(42) });
  mk(px.id, 'Inspector wireframe.svg', { content: wireframe, id: ID.wireframe, ...ago(0.5) });
  const rl = mk(px.id, 'Reading list', { type: 'dir', id: ID.reading });
  readingList.forEach(([id, name, url]) => mk(rl.id, name, { id, url, ...ago(20) }));

  Object.entries(pictures).forEach(([name, content], i) => mk('pictures', name, { content, props: pictureProps[name], ...ago(30 + i * 15) }));
  seedSmartFolders(mk);

  const notes = mk('root', 'Notes', { type: 'dir', id: 'notes' });
  sampleNotes.forEach(([name, content, meta, tags], i) => mk(notes.id, name, { content, tags, meta: { note: true, ...meta }, modified: Date.now() - i * 5e6 }));

  mk(dl.id, 'Ticket QX4-118.txt', { content: 'Nordic Rail — e-ticket\n\nStockholm C → Göteborg C\nDeparture 08:12, platform 14\nCar 4, seat 31 (window)\nBooking reference QX4-118\n\nPassenger: Alex Morgan', ...ago(10) });
  mk(dl.id, 'Fish stew (Mãe’s recipe).txt', { content: 'Caldeirada — Mãe’s fish stew\n\n2 onions, 3 tomatoes, 1 green pepper\n4 potatoes, in thick slices\n1 kg firm white fish, plus a few prawns\nOlive oil, white wine, bay leaf, parsley\n\nLayer everything in the pot, oil and wine over the top, lid on, low heat for 40 minutes. Do not stir — shake the pot.', ...ago(50) });
}
