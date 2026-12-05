// Sample content for the virtual file system (generated SVG pictures + documents).
const W = 1600, H = 1000;
const wrap = (body, defs = '') => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}"><defs>${defs}</defs>${body}</svg>`;

export const pictures = {
  'Sunset.svg': wrap(
    `<rect width="${W}" height="${H}" fill="url(#s)"/><circle cx="800" cy="640" r="170" fill="#ffd88a" opacity=".95"/><path d="M0 700 260 560 470 660 700 520 930 690 1160 560 1400 650 1600 580V1000H0Z" fill="#3a1640"/><path d="M0 800 300 690 560 790 820 700 1100 810 1360 720 1600 790V1000H0Z" fill="#1d0b26"/>`,
    `<linearGradient id="s" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#2b1055"/><stop offset=".55" stop-color="#d53a6a"/><stop offset="1" stop-color="#ffb26b"/></linearGradient>`),
  'Alpine Lake.svg': wrap(
    `<rect width="${W}" height="${H}" fill="url(#k)"/><path d="M0 560 300 260 470 420 640 200 900 520 1100 300 1320 480 1600 330V620H0Z" fill="#5d7fa8"/><path d="M640 200 700 270 660 300 600 260Z M300 260 350 310 320 330 270 300Z" fill="#fff"/><path d="M0 620 420 520 800 600 1200 520 1600 600V640H0Z" fill="#2f5a46"/><rect y="640" width="${W}" height="360" fill="url(#w)"/><path d="M0 640 300 940 470 780 640 1000 Z" fill="#5d7fa8" opacity=".25"/>`,
    `<linearGradient id="k" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#b9dcf7"/><stop offset="1" stop-color="#eef6ff"/></linearGradient><linearGradient id="w" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#3f7fa6"/><stop offset="1" stop-color="#14405c"/></linearGradient>`),
  'Waves.svg': wrap(
    `<rect width="${W}" height="${H}" fill="#0b2a4a"/>` + Array.from({ length: 9 }, (_, i) => `<path d="M0 ${300 + i * 80}C200 ${240 + i * 80} 400 ${360 + i * 80} 800 ${300 + i * 80}S1400 ${240 + i * 80} 1600 ${300 + i * 80}V1000H0Z" fill="hsl(${195 + i * 4} 70% ${30 + i * 5}%)" opacity=".85"/>`).join('')),
  'Orbit.svg': wrap(
    `<rect width="${W}" height="${H}" fill="#0d0d18"/>` + Array.from({ length: 7 }, (_, i) => `<circle cx="800" cy="500" r="${70 + i * 62}" fill="none" stroke="hsl(${250 - i * 22} 80% 70%)" stroke-width="${2 + (i % 3)}" opacity="${0.9 - i * 0.08}"/>`).join('') + `<circle cx="800" cy="500" r="46" fill="#ffd166"/><circle cx="1110" cy="380" r="16" fill="#7bdff2"/><circle cx="460" cy="660" r="22" fill="#f28482"/><circle cx="1210" cy="720" r="10" fill="#cdb4db"/>`),
  'Bauhaus.svg': wrap(
    `<rect width="${W}" height="${H}" fill="#f3ead8"/><rect x="140" y="140" width="520" height="520" fill="#e63946"/><circle cx="1050" cy="420" r="300" fill="#1d3557"/><path d="M600 900 900 380 1200 900Z" fill="#f4a261"/><rect x="1240" y="640" width="220" height="220" fill="#2a9d8f"/><circle cx="400" cy="800" r="110" fill="#e9c46a"/>`),
  'Gradient Mesh.svg': wrap(
    `<rect width="${W}" height="${H}" fill="#fbc2eb"/><circle cx="300" cy="200" r="600" fill="url(#g1)"/><circle cx="1400" cy="900" r="700" fill="url(#g2)"/><circle cx="1300" cy="100" r="500" fill="url(#g3)"/>`,
    `<radialGradient id="g1"><stop offset="0" stop-color="#a6c1ee"/><stop offset="1" stop-color="#a6c1ee" stop-opacity="0"/></radialGradient><radialGradient id="g2"><stop offset="0" stop-color="#fda085"/><stop offset="1" stop-color="#fda085" stop-opacity="0"/></radialGradient><radialGradient id="g3"><stop offset="0" stop-color="#84fab0"/><stop offset="1" stop-color="#84fab0" stop-opacity="0"/></radialGradient>`),
};

export const welcomeDoc = `<h1>Welcome to Atelier</h1>
<p>Atelier is a <b>document-centric</b> desktop. There are no tabs: every page, folder and document is its own window. Give a window a <b>color</b> with the color chip next to the app name in the panel (or by right-clicking its title bar) — the window’s title bar takes the color, so related windows are easy to spot.</p>
<h2>Three things to try first</h2>
<ul><li>Push the pointer into the <b>bottom-left corner</b> of the screen to open the <b>Launcher</b>. Type an app, a file, a window, a setting — or a sum like <i>12*(3+4)</i>.</li><li>Push the pointer into the <b>bottom-right corner</b> for the <b>Overview</b> of all windows. Click one to go there.</li><li>Click anywhere in this text. The panel on the left — the <b>Inspector</b> — now shows paragraph style, font, alignment and spacing for the paragraph under the caret.</li></ul>
<h2>Windows</h2>
<p>Windows open as floating windows. The minimize button sends one into the Dock; click its tile there to bring it back. Drag one to an edge or a corner of the window area to snap it, or to the top edge to maximize it. The maximize button in the title bar, or a double-click on the title bar, does the same.</p>
<blockquote>Tools do not live inside windows. They live in one inspector that follows your selection.</blockquote>
<h2>Moving things between windows</h2>
<p>Drag a file onto another window to hand it over — onto a folder to move it, onto a document to insert it. Keep dragging into the bottom-right corner: the window overview opens, and hovering over a window for a moment switches to it.</p>
<p style="color:#8b8b93">Tip: ⌘/Ctrl-click a link in a document to follow it. Links to other documents open right here, in this window.</p>`;

export const briefDoc = `<h1>Project X — Brief</h1>
<p><b>Goal:</b> ship a calm, document-centric workspace prototype by the end of the quarter.</p>
<h2>Principles</h2>
<ol><li>Every object is a window. No tabs.</li><li>Windows, not apps, are what you arrange.</li><li>One inspector for every tool.</li></ol>
<h2>Open questions</h2>
<p>Should windows survive a restart? Should window colors sync across devices?</p>`;

export const roadmapDoc = `<h1>Roadmap</h1>
<h3>Stage 1 — Skeleton</h3><p>Screen layout, window manager, window colors, hot corners, overview, launcher.</p>
<h3>Stage 2 — Inspector</h3><p>Declarative inspector API, Files and Text Editor.</p>
<h3>Stage 3 — Everything else</h3><p>Browser, Image Viewer, Terminal, Settings, drag &amp; drop.</p>
<h3>Stage 4 — Polish</h3><p>Motion, typography, dark theme.</p>`;

// Notes (plain text files in Home/Notes, shown by the Notes app). [name, text, meta]
export const sampleNotes = [
  ['Ideas.txt', 'Ideas\n\n- A Dock that remembers where each window was\n- Window colors that follow a project\n- “Deliver” a file by pushing it into a corner\n- Calm notifications: one line, then gone', { pinned: true, color: '#eab308' }],
  ['Groceries.txt', 'Groceries\n\nCoffee beans\nOat milk\nLemons\nFresh basil\nParmesan', { color: '#22c55e' }],
  ['Books to read.txt', 'Books to read\n\n1. The Design of Everyday Things\n2. A Pattern Language\n3. The Humane Interface\n4. Lost in Thought', { color: '#3b82f6' }],
  ['Climbing log.txt', 'Climbing log\n\nThu — new wall, orange overhang: 2 falls, then sent it.\nMon — endurance laps, forearms gone.', {}],
  ['Wi-Fi at the studio.txt', 'Wi-Fi at the studio\n\nNetwork: atelier-guest\nPassword: on the whiteboard by the door', { pinned: true }],
];
