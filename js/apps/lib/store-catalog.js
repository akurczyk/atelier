// App Store catalog — fictional apps that can't actually be installed. Everything is made up:
// names, developers, ratings, reviews and version histories. Icons are drawn in code in the same
// flat squircle style as js/core/appicons.js; screenshots are generated SVG mock-ups.
// Also holds the persisted Wish List / ratings / preferences store.
import { makeStore } from './store.js';

const W = '#fff';
export const STORE_HOST = 'https://store.atelier.example';
export const appURL = a => `${STORE_HOST}/app/${a.id}`;
export function parseAppURL(url) {
  const m = /^https?:\/\/store\.atelier\.example\/app\/([a-z0-9-]+)/i.exec(String(url || ''));
  return m && byId(m[1]) ? m[1] : null;
}

// ---------------------------------------------------------------------------- categories
export const CATEGORIES = [
  { id: 'productivity', name: 'Productivity', icon: 'check', color: '#3c78ef', blurb: 'Plan, write and get things done — calmly.' },
  { id: 'creativity', name: 'Creativity', icon: 'palette', color: '#cc4fab', blurb: 'Sketch, set type and play with colour.' },
  { id: 'photo', name: 'Photo & Video', icon: 'image', color: '#ee7a30', blurb: 'Develop, cut and frame your best shots.' },
  { id: 'music', name: 'Music', icon: 'music', color: '#e3457a', blurb: 'Make sounds, keep time, learn the chords.' },
  { id: 'games', name: 'Games', icon: 'star-shape', color: '#6d4de6', blurb: 'Small worlds to get lost in for a while.' },
  { id: 'education', name: 'Education', icon: 'bookmark', color: '#2a94e4', blurb: 'Stars, languages and numbers, made friendly.' },
  { id: 'devtools', name: 'Developer Tools', icon: 'terminal', color: '#323844', blurb: 'Sharp tools for people who build things.' },
  { id: 'utilities', name: 'Utilities', icon: 'sliders', color: '#828b9b', blurb: 'Little helpers that keep your desk tidy.' },
  { id: 'lifestyle', name: 'Lifestyle', icon: 'sun', color: '#c47a3a', blurb: 'Bread, plants and the days worth writing down.' },
  { id: 'travel', name: 'Travel', icon: 'map-pin', color: '#12a1a6', blurb: 'Pack less, wander more, never miss a call.' },
  { id: 'health', name: 'Health & Fitness', icon: 'droplet', color: '#e2474c', blurb: 'Breathe, move, drink some water.' },
];
export const catById = id => CATEGORIES.find(c => c.id === id);

// ---------------------------------------------------------------------------- glyphs
// Each glyph draws on the 32-unit tile grid; `c` is the tile colour (for knock-out details).
const aperture = c => {
  let s = `<circle cx="16" cy="16" r="9" fill="${W}"/><circle cx="16" cy="16" r="3.6" fill="${c}"/><g stroke="${c}" stroke-width="1.3" stroke-linecap="round">`;
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2, b = a + Math.PI / 3;
    s += `<path d="M${(16 + 3.6 * Math.cos(a)).toFixed(2)} ${(16 + 3.6 * Math.sin(a)).toFixed(2)}L${(16 + 9 * Math.cos(b)).toFixed(2)} ${(16 + 9 * Math.sin(b)).toFixed(2)}"/>`;
  }
  return s + '</g>';
};
const tile = (x, y, ch, c, op = 1) => `<rect x="${x}" y="${y}" width="8.2" height="8.2" rx="2" fill="${W}" opacity="${op}"/><text x="${x + 4.1}" y="${y + 6.5}" text-anchor="middle" font-family="-apple-system,Inter,system-ui,sans-serif" font-weight="800" font-size="6.6" fill="${c}">${ch}</text>`;

const GLYPH = {
  ledgerleaf: c => `<path d="M10 6.5h8.6l5 5v12a2 2 0 0 1-2 2H10a2 2 0 0 1-2-2v-15a2 2 0 0 1 2-2z" fill="${W}"/><path d="M18.4 6.5v3.6a1.5 1.5 0 0 0 1.5 1.5h3.7z" fill="${c}" opacity=".35"/>`
    + `<path d="M11.4 22.4c-.2-5.4 3.2-9 9.2-9.4.1 6-3.5 9.4-9.2 9.4z" fill="${c}"/><path d="M12.2 21.6l5.4-5.4" stroke="${W}" stroke-width="1.1" stroke-linecap="round"/>`,
  tidewater: () => `<path d="M9.6 13.2l3.8 3.8 8.8-8.6" fill="none" stroke="${W}" stroke-width="2.7" stroke-linecap="round" stroke-linejoin="round"/>`
    + `<path d="M6.8 21.4q2.3-2.1 4.6 0t4.6 0 4.6 0 4.6 0" fill="none" stroke="${W}" stroke-width="2" stroke-linecap="round" opacity=".62"/><path d="M8.6 25q1.85-1.6 3.7 0t3.7 0 3.7 0" fill="none" stroke="${W}" stroke-width="1.7" stroke-linecap="round" opacity=".35"/>`,
  weekgrid: () => [0, 1, 2].map(r => [0, 1, 2].map(k => `<rect x="${7.4 + k * 6.1}" y="${7.4 + r * 6.1}" width="5" height="5" rx="1.3" fill="${W}" opacity="${[[1, .45, .45], [.45, 1, 1], [.45, .45, 1]][r][k]}"/>`).join('')).join(''),
  inkwell: c => `<path d="M16 6.2l6.2 7.6c.4.5.4 1.2.1 1.7L16 25.8 9.7 15.5c-.3-.5-.3-1.2.1-1.7z" fill="${W}"/><path d="M16 16.6v8.6" stroke="${c}" stroke-width="1.3"/><circle cx="16" cy="15.4" r="1.7" fill="${c}"/>`,
  vellum: () => `<path d="M6.8 23.8L11.9 8.6h2.8l5.1 15.2h-3l-1.2-3.7h-5.4l-1.2 3.7zM11 17.6h4l-2-6.2z" fill="${W}"/><circle cx="22.2" cy="20.6" r="2.9" fill="none" stroke="${W}" stroke-width="1.9"/><path d="M25.1 16.8v7" stroke="${W}" stroke-width="1.9" stroke-linecap="round"/>`,
  chroma: () => `<circle cx="12.8" cy="13.4" r="5.4" fill="#ff6b81"/><circle cx="19.2" cy="13.4" r="5.4" fill="#ffd24a" opacity=".92"/><circle cx="16" cy="19" r="5.4" fill="#4cc3ff" opacity=".88"/>`,
  lumen: aperture,
  reelwright: c => `<rect x="6.5" y="8.5" width="19" height="15" rx="2.6" fill="${W}"/><g fill="${c}" opacity=".55">${[0, 1, 2, 3, 4].map(i => `<rect x="${8.6 + i * 3.4}" y="10" width="1.9" height="1.6" rx=".4"/><rect x="${8.6 + i * 3.4}" y="20.4" width="1.9" height="1.6" rx=".4"/>`).join('')}</g>`
    + `<path d="M14.4 13.2v5.6a.6.6 0 0 0 .9.5l4.5-2.8a.6.6 0 0 0 0-1l-4.5-2.8a.6.6 0 0 0-.9.5z" fill="${c}"/>`,
  horizon: () => `<circle cx="20.4" cy="11.6" r="3.4" fill="${W}" opacity=".7"/><path d="M6.4 23.6l6.3-9 4 5.2 2.8-3.4 6.1 7.2z" fill="${W}" stroke="${W}" stroke-width="1" stroke-linejoin="round"/>`,
  tonebloom: () => `<path d="M6.5 16c1.6-6 3.2-6 4.75 0s3.15 6 4.75 0 3.15-6 4.75 0 3.15 6 4.75 0" fill="none" stroke="${W}" stroke-width="2.4" stroke-linecap="round"/><circle cx="8.9" cy="24" r="1.3" fill="${W}" opacity=".5"/><circle cx="16" cy="24" r="1.3" fill="${W}" opacity=".75"/><circle cx="23.1" cy="24" r="1.3" fill="${W}"/>`,
  metrognome: c => `<path d="M13.2 7.2h5.6l4.6 17.3H8.6z" fill="${W}" stroke="${W}" stroke-width="1" stroke-linejoin="round"/><path d="M16 21.5l4.2-11" stroke="${c}" stroke-width="1.6" stroke-linecap="round"/><circle cx="18.5" cy="15" r="1.7" fill="${c}"/><rect x="10" y="21.6" width="12" height="1.4" rx=".7" fill="${c}" opacity=".35"/>`,
  chordsmith: c => `<path d="M16 25.6c-4.3-3.6-8.5-8.6-8.5-12.7 0-3.6 3.8-5.5 8.5-5.5s8.5 1.9 8.5 5.5c0 4.1-4.2 9.1-8.5 12.7z" fill="${W}"/><g fill="${c}"><circle cx="13" cy="13" r="1.5"/><circle cx="16" cy="15.6" r="1.5"/><circle cx="19" cy="13" r="1.5"/></g><path d="M16 18.6v3" stroke="${c}" stroke-width="1.3" stroke-linecap="round" opacity=".5"/>`,
  lanternfall: c => `<path d="M13.4 8.6a2.6 2.6 0 0 1 5.2 0" fill="none" stroke="${W}" stroke-width="1.6"/><rect x="11.4" y="8.8" width="9.2" height="2.2" rx="1" fill="${W}"/><rect x="10.6" y="11.6" width="10.8" height="11" rx="3" fill="${W}"/>`
    + `<path d="M16 13.6c1.9 2 2.6 3.4 2.6 4.6a2.6 2.6 0 0 1-5.2 0c0-1.2.7-2.6 2.6-4.6z" fill="#ffb84a"/><rect x="11.4" y="23" width="9.2" height="2" rx="1" fill="${W}" opacity=".7"/><path d="M10.6 14h10.8" stroke="${c}" stroke-width=".8" opacity=".3"/>`,
  orbit: () => `<ellipse cx="16" cy="16" rx="10" ry="4.2" transform="rotate(-24 16 16)" fill="none" stroke="${W}" stroke-width="1.5" opacity=".55"/><circle cx="16" cy="16" r="5.4" fill="${W}"/><circle cx="24.3" cy="11.5" r="1.9" fill="${W}"/><circle cx="8.6" cy="9.4" r=".8" fill="${W}" opacity=".7"/><circle cx="23" cy="23.8" r=".7" fill="${W}" opacity=".6"/>`,
  wordorchard: c => tile(7.2, 7.2, 'W', c) + tile(16.6, 7.2, 'O', c, .72) + tile(7.2, 16.6, 'R', c, .72) + tile(16.6, 16.6, 'D', c),
  paperfleet: () => `<path d="M6.5 18.6h19l-3.4 5.2H9.9z" fill="${W}"/><path d="M15.3 7.4v9.8H8.6z" fill="${W}"/><path d="M16.8 9.4l6.2 7.8h-6.2z" fill="${W}" opacity=".68"/>`,
  skyward: c => `<path d="M17.6 7.5a8.6 8.6 0 1 0 6.9 13.4 7 7 0 0 1-6.9-13.4z" fill="${W}"/><path d="M21.6 8.3l.7 1.6 1.6.7-1.6.7-.7 1.6-.7-1.6-1.6-.7 1.6-.7z" fill="${W}"/><circle cx="25" cy="15" r=".9" fill="${W}" opacity=".7"/><circle cx="13" cy="15" r="1.1" fill="${c}" opacity=".35"/>`,
  phrasebook: c => `<path d="M9 7.6h10a2.2 2.2 0 0 1 2.2 2.2v5.6a2.2 2.2 0 0 1-2.2 2.2h-5.6l-3.4 2.7v-2.7H9a2.2 2.2 0 0 1-2.2-2.2V9.8A2.2 2.2 0 0 1 9 7.6z" fill="${W}"/><path d="M10.2 11h7.6M10.2 14.2h5" stroke="${c}" stroke-width="1.5" stroke-linecap="round"/>`
    + `<path d="M23 14.4a2.2 2.2 0 0 1 2.2 2.2v4.6a2.2 2.2 0 0 1-2.2 2.2h-.4v2.4l-3-2.4h-4a2.2 2.2 0 0 1-2.2-2.2v-1.6h5.4a3.4 3.4 0 0 0 3.4-3.4v-1.8z" fill="${W}" opacity=".65"/>`,
  numberline: c => `<rect x="7" y="7" width="8.2" height="8.2" rx="2.2" fill="${W}"/><rect x="16.8" y="7" width="8.2" height="8.2" rx="2.2" fill="${W}" opacity=".7"/><rect x="7" y="16.8" width="8.2" height="8.2" rx="2.2" fill="${W}" opacity=".7"/><rect x="16.8" y="16.8" width="8.2" height="8.2" rx="2.2" fill="${W}"/>`
    + `<g stroke="${c}" stroke-width="1.6" stroke-linecap="round"><path d="M11.1 9.3v4.6M8.8 11.1h4.6M18.8 11.1h4.2M9.3 19.2l3.6 3.6M12.9 19.2l-3.6 3.6M18.8 20h4.2M18.8 22.6h4.2"/></g>`,
  pipewright: () => `<path d="M12.6 7.6c-2.4 0-3 1.2-3 3v2.2c0 1.4-.8 2.4-2.4 2.6v1.2c1.6.2 2.4 1.2 2.4 2.6v2.2c0 1.8.6 3 3 3M19.4 7.6c2.4 0 3 1.2 3 3v2.2c0 1.4.8 2.4 2.4 2.6v1.2c-1.6.2-2.4 1.2-2.4 2.6v2.2c0 1.8-.6 3-3 3" fill="none" stroke="${W}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/><circle cx="16" cy="16" r="1.9" fill="#7fe0a8"/>`,
  branchwise: c => `<path d="M11 9.6v12.8M11 18.2c0-4.4 10-2.6 10-8" fill="none" stroke="${W}" stroke-width="2" stroke-linecap="round"/><g fill="${W}"><circle cx="11" cy="9" r="2.8"/><circle cx="11" cy="23" r="2.8"/><circle cx="21" cy="9.6" r="2.8"/></g><g fill="${c}"><circle cx="11" cy="9" r="1.1"/><circle cx="11" cy="23" r="1.1"/><circle cx="21" cy="9.6" r="1.1"/></g>`,
  hexcellent: c => `<path d="M16 6.4l8.4 4.8v9.6L16 25.6l-8.4-4.8v-9.6z" fill="${W}" stroke="${W}" stroke-width="1" stroke-linejoin="round"/><text x="16" y="18.6" text-anchor="middle" font-family="ui-monospace,Menlo,monospace" font-weight="700" font-size="7" fill="${c}">0x</text>`,
  clipkeeper: c => `<rect x="8.6" y="8.4" width="14.8" height="17" rx="2.4" fill="${W}"/><rect x="12.4" y="6.4" width="7.2" height="4" rx="1.4" fill="${W}" stroke="${c}" stroke-width="1"/><path d="M11.6 14.6h8.8M11.6 18h8.8M11.6 21.4h5.2" stroke="${c}" stroke-width="1.5" stroke-linecap="round" opacity=".7"/>`,
  sweepstone: c => `<circle cx="16" cy="16" r="9" fill="${W}"/><path d="M16 16V7a9 9 0 0 1 8.6 6.3z" fill="${c}" opacity=".6"/><path d="M16 16l8.6-2.7a9 9 0 0 1-1.5 8.2z" fill="${c}" opacity=".3"/>`,
  keyring: c => `<path d="M11.6 14.4v-2.6a4.4 4.4 0 0 1 8.8 0v2.6" fill="none" stroke="${W}" stroke-width="2.2"/><rect x="8.6" y="14" width="14.8" height="11" rx="2.6" fill="${W}"/><circle cx="16" cy="18.6" r="1.7" fill="${c}"/><path d="M16 19.4v2.6" stroke="${c}" stroke-width="1.6" stroke-linecap="round"/>`,
  sourdough: c => `<path d="M6.6 21.4c0-6.2 4.2-10 9.4-10s9.4 3.8 9.4 10c0 1.2-.9 2-2 2H8.6c-1.1 0-2-.8-2-2z" fill="${W}"/><path d="M11.4 15.6l2.6 3M15.4 14.2l2.6 3.4M19.4 15l2.4 3" stroke="${c}" stroke-width="1.5" stroke-linecap="round" opacity=".7"/>`,
  fernwise: () => `<path d="M10.4 18.8h11.2l-1.6 6.4h-8z" fill="${W}"/><path d="M16 18.6V9.6" stroke="${W}" stroke-width="1.5" stroke-linecap="round"/><ellipse cx="12.8" cy="12.4" rx="3.6" ry="1.8" transform="rotate(30 12.8 12.4)" fill="${W}" opacity=".85"/><ellipse cx="19.4" cy="11.2" rx="3.8" ry="1.9" transform="rotate(-32 19.4 11.2)" fill="${W}"/><ellipse cx="13.4" cy="16.4" rx="2.8" ry="1.4" transform="rotate(22 13.4 16.4)" fill="${W}" opacity=".7"/>`,
  daybook: c => `<path d="M9.6 7h12.2a1.6 1.6 0 0 1 1.6 1.6v14.8a1.6 1.6 0 0 1-1.6 1.6H9.6a1.6 1.6 0 0 1-1.6-1.6V8.6A1.6 1.6 0 0 1 9.6 7z" fill="${W}"/><path d="M10.6 7v18" stroke="${c}" stroke-width="1" opacity=".3"/><path d="M17.6 7h3.4v7.4l-1.7-1.4-1.7 1.4z" fill="${c}"/>`,
  waymark: c => `<g fill="none" stroke="${W}" stroke-width="1.2" opacity=".5"><path d="M6.4 22c3.4-2.8 6.6 1.6 10-1s6.4-.6 9.2-1.6"/><path d="M6.4 25.4c3.6-2.4 7 1.2 10.6-.8s5.8-.4 8.6-1.2"/></g><path d="M16 6.4a5.6 5.6 0 0 1 5.6 5.6c0 4.2-5.6 9.4-5.6 9.4s-5.6-5.2-5.6-9.4A5.6 5.6 0 0 1 16 6.4z" fill="${W}"/><circle cx="16" cy="12" r="2.1" fill="${c}"/>`,
  timezone: c => `<circle cx="16" cy="16" r="9" fill="${W}"/><g fill="none" stroke="${c}" stroke-width="1" opacity=".3"><ellipse cx="16" cy="16" rx="3.8" ry="9"/><path d="M7.4 13h17.2M7.4 19h17.2"/></g><path d="M16 10.6V16l3.6 2.4" fill="none" stroke="${c}" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/>`,
  packlight: c => `<path d="M13 11V9.4a1.6 1.6 0 0 1 1.6-1.6h2.8A1.6 1.6 0 0 1 19 9.4V11" fill="none" stroke="${W}" stroke-width="1.8"/><rect x="7.6" y="11" width="16.8" height="13.4" rx="2.8" fill="${W}"/><path d="M12.2 11v13.4M19.8 11v13.4" stroke="${c}" stroke-width="1.5" opacity=".55"/>`,
  stillwater: () => `<circle cx="16" cy="16" r="2.4" fill="${W}"/><circle cx="16" cy="16" r="5.4" fill="none" stroke="${W}" stroke-width="1.6" opacity=".8"/><circle cx="16" cy="16" r="8.4" fill="none" stroke="${W}" stroke-width="1.4" opacity=".45"/>`,
  pulseline: c => `<path d="M16 24.6S7 19 7 12.8A4.6 4.6 0 0 1 16 11a4.6 4.6 0 0 1 9 1.8C25 19 16 24.6 16 24.6z" fill="${W}"/><path d="M8.8 16h3.8l1.6-3 2.4 6 1.8-3h4.8" fill="none" stroke="${c}" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>`,
  sipwell: c => `<path d="M16 6.6s7 7.2 7 11.8a7 7 0 0 1-14 0c0-4.6 7-11.8 7-11.8z" fill="${W}"/><path d="M10.2 18.6q1.45-1.3 2.9 0t2.9 0 2.9 0 2.9 0" fill="none" stroke="${c}" stroke-width="1.5" stroke-linecap="round"/><path d="M12.6 20.8a3.6 3.6 0 0 0 2.6 2.4" fill="none" stroke="${c}" stroke-width="1.3" stroke-linecap="round" opacity=".45"/>`,
};

// ---------------------------------------------------------------------------- the apps
// shots: [layout, caption] × 3. reviews: [stars, title, text, author].
const RAW = [
  { id: 'ledgerleaf', name: 'Ledgerleaf', sub: 'Notes that file themselves', dev: 'Quiet Orchard Software', cat: 'productivity', color: '#3f9a5b', price: 0, iap: true, rating: 4.8, count: 12840, size: 38.2, ver: '4.2.1', upd: 3, age: '4+', choice: true,
    desc: 'Ledgerleaf is a notebook that tidies up after you. Write anything — a recipe, a meeting, half a thought — and it quietly suggests where it belongs, links it to related notes and keeps a gentle index you never have to maintain.\n\nEverything stays in plain text, works offline and opens instantly. Tags are optional; search is not.',
    news: 'Smart folders now understand dates (“notes from last spring”). Faster sync on large notebooks and a calmer dark theme.',
    shots: [['doc', 'Write first. Organize never.'], ['list', 'Folders that fill themselves'], ['cards', 'Every note, one glance away']],
    reviews: [[5, 'Finally stopped losing things', 'I used to have notes in six places. Now I just write and Ledgerleaf figures out where it goes. Uncanny, in the nicest way.', 'mossbank'], [4, 'Lovely, wish it had handwriting', 'Gorgeous and fast. My only wish is stylus support for the occasional diagram.', 'quillandcrumb']] },
  { id: 'tidewater', name: 'Tidewater Tasks', sub: 'To-dos that ebb and flow', dev: 'Harbor & Pine', cat: 'productivity', color: '#2b7fb8', price: 6.99, rating: 4.6, count: 5320, size: 24.6, ver: '2.8.0', upd: 11, age: '4+',
    desc: 'Tidewater treats your list like the sea: tasks rise when they matter and drift back when they don’t. Give a task a tide (today, this week, someday) and it floats to the surface at the right time.\n\nPlan the morning in a single swipe, review the week on Sundays and let the rest wait without guilt.',
    news: 'New “Low Tide” review for Sunday evenings. Recurring tasks can now skip holidays.',
    shots: [['list', 'Only what matters today'], ['board', 'Plan the week by tide'], ['chart', 'See how your week went']],
    reviews: [[5, 'Guilt-free to-do list', 'The idea that tasks can just drift away for a while changed how I work. Highly recommended.', 'lighthouse_kate'], [4, 'Great, pricey', 'Beautiful app. A little expensive but I use it every day.', 'r.ostrowski']] },
  { id: 'weekgrid', name: 'Weekgrid', sub: 'Plan your week in blocks', dev: 'Small Hours Co.', cat: 'productivity', color: '#e0663a', price: 0, iap: true, rating: 4.5, count: 8810, size: 19.4, ver: '3.1.4', upd: 26, age: '4+',
    desc: 'Drag your week into shape. Weekgrid turns intentions into colourful time blocks — deep work, errands, a long lunch — and shows the whole week as one honest grid.\n\nIt reads your calendar, never writes to it without asking, and nudges you when a day is quietly overbooked.',
    news: 'Half-hour snapping, a new “focus” colour palette and better keyboard shortcuts.',
    shots: [['calendar', 'Your week, honestly'], ['board', 'Drag time into shape'], ['chart', 'Where did the hours go?']],
    reviews: [[5, 'Time blocking done right', 'Simple, colourful and it never gets in the way. The weekly review chart is a treat.', 'deepworkdan'], [4, 'Almost perfect', 'Would love a shared family view, but for one person it is perfect.', 'hanna.k']] },

  { id: 'inkwell', name: 'Inkwell Studio', sub: 'Sketch like it’s paper', dev: 'Paperkite Labs', cat: 'creativity', color: '#26314f', price: 12.99, rating: 4.9, count: 21400, size: 142, ver: '6.0.2', upd: 6, age: '4+', choice: true,
    desc: 'Inkwell Studio brings the feel of a good sketchbook to your screen: brushes that respond like real ink, paper that soaks it up and an infinite canvas that never runs out of pages.\n\nLayers, symmetry guides and a time-lapse of every drawing are all one gesture away — and then out of the way again.',
    news: 'Version 6: watercolour bleed that reacts to paper grain, new gouache brushes and a redesigned colour wheel.',
    shots: [['canvas', 'Ink that behaves like ink'], ['canvas', 'An infinite sketchbook'], ['cards', 'Every sketch, replayable']],
    reviews: [[5, 'The brushes are magic', 'The ink actually pools at the end of a stroke. I have filled three “sketchbooks” this month.', 'linework.lou'], [5, 'Worth every penny', 'No subscription, no nagging, just a superb drawing app.', 'paperplanes']] },
  { id: 'vellum', name: 'Vellum Type', sub: 'Typography for posters & zines', dev: 'Foundry Nine', cat: 'creativity', color: '#b8452f', price: 0, iap: true, rating: 4.4, count: 3120, size: 88.5, ver: '1.9.0', upd: 18, age: '4+',
    desc: 'Set type the way printers used to — with care. Vellum Type gives you a generous grid, real kerning controls and a library of original typefaces made for posters, zines and gig flyers.\n\nExport print-ready files with bleed and crop marks, or share a crisp image in one tap.',
    news: 'Twelve new display typefaces, variable-weight sliders and risograph-style export.',
    shots: [['doc', 'Type, set with care'], ['canvas', 'Posters in minutes'], ['cards', 'Twelve new typefaces']],
    reviews: [[5, 'A typographer’s toy box', 'The kerning tools alone are worth it. My zine has never looked better.', 'sans_serif_sam'], [3, 'Fonts behind a paywall', 'Great tool, but the nicest fonts are in-app purchases.', 'mia.design']] },
  { id: 'chroma', name: 'Chroma Field', sub: 'Palettes from anything', dev: 'Paperkite Labs', cat: 'creativity', color: '#2f2f3a', price: 2.99, rating: 4.7, count: 6720, size: 14.1, ver: '2.3.3', upd: 40, age: '4+',
    desc: 'Point Chroma Field at a photo, a painting or the view from your window and it pulls out a harmonious palette. Nudge hues on a living colour field, check contrast for accessibility, and export swatches anywhere.',
    news: 'Accessibility checks for text on colour, and palettes can now be shared as links.',
    shots: [['chart', 'Palettes from any picture'], ['cards', 'Harmonies you can tweak'], ['list', 'Contrast, checked for you']],
    reviews: [[5, 'Daily driver for designers', 'I pull palettes from my morning walk photos. Contrast checker is a lifesaver.', 'hue.and.cry'], [4, 'Small and perfect', 'Does one thing extremely well.', 'okonkwo.art']] },

  { id: 'lumen', name: 'Lumen Darkroom', sub: 'Develop RAW photos beautifully', dev: 'Silver Halide Works', cat: 'photo', color: '#3b3f4a', price: 29.99, rating: 4.8, count: 9930, size: 312, ver: '5.4.0', upd: 9, age: '4+', choice: true,
    desc: 'A darkroom without the chemicals. Lumen develops RAW files with a colour engine tuned by film photographers, local adjustments you paint with a fingertip and film simulations that feel grainy in all the right places.\n\nNon-destructive, private and fast even on enormous files.',
    news: 'New film stocks (Harbor 400, Orchard 160), smarter masks for skies and a faster export queue.',
    shots: [['photo', 'Develop like it’s film'], ['photo', 'Paint light where you want it'], ['cards', 'Sixteen film stocks']],
    reviews: [[5, 'Finally ditched my subscription editor', 'Film looks are gorgeous and the sky mask is scarily good.', 'grain_and_glow'], [4, 'Pro tool, pro price', 'Expensive but it replaced two apps for me.', 'm.tanaka']] },
  { id: 'reelwright', name: 'Reelwright', sub: 'Cut videos on a timeline', dev: 'Splice & Sparrow', cat: 'photo', color: '#d9434f', price: 0, iap: true, rating: 4.3, count: 15200, size: 205, ver: '3.7.2', upd: 14, age: '4+',
    desc: 'Reelwright is a friendly video editor with a real timeline. Trim, split and arrange clips, add titles and music, and colour-match shots with one click. Templates for travel films and birthday montages help when you’re in a hurry.',
    news: 'Beat-synced cuts: drop a song and Reelwright lines clips up with the rhythm.',
    shots: [['media', 'A real timeline, made friendly'], ['photo', 'Colour-match in one click'], ['media', 'Cuts that follow the beat']],
    reviews: [[4, 'Beat sync is fun', 'Made a holiday video in ten minutes. A bit slow on long projects.', 'cliphanger'], [5, 'Best free editor I have tried', 'The free tier is generous and there are no watermarks.', 'joanna.films']] },
  { id: 'horizon', name: 'Pocket Horizon', sub: 'Panoramas that stitch themselves', dev: 'Silver Halide Works', cat: 'photo', color: '#f0904a', price: 3.99, rating: 4.5, count: 2410, size: 46.8, ver: '2.0.1', upd: 63, age: '4+',
    desc: 'Sweep your camera across a view and Pocket Horizon stitches it into a seamless panorama — no tripod, no ghosting, no wobbly horizons. Tiny planets, vertical panoramas and gigapixel zoom included.',
    news: 'Tiny Planet mode and improved stitching for moving water.',
    shots: [['photo', 'Wide views, stitched clean'], ['photo', 'Tiny planets, one tap'], ['map', 'Remember where you stood']],
    reviews: [[5, 'Tiny planets!', 'I have made a tiny planet of every hill I have climbed this year.', 'peakbagger_pat'], [4, 'Great results', 'Occasional seam on busy streets but mostly flawless.', 'luis.f']] },

  { id: 'tonebloom', name: 'Tonebloom', sub: 'A synthesizer that grows', dev: 'Moth & Modular', cat: 'music', color: '#c04fd0', price: 9.99, rating: 4.7, count: 4410, size: 96.3, ver: '2.5.0', upd: 21, age: '4+', choice: true,
    desc: 'Tonebloom is a modular synthesizer that starts as a single seed of sound. Patch oscillators, filters and gentle randomness together and watch your patch grow into evolving ambient textures.\n\nPlay it with a keyboard, a MIDI controller or let it bloom on its own.',
    news: 'New “Pollen” granular module, MPE support and twenty new seed patches.',
    shots: [['media', 'Patch sounds like a garden'], ['chart', 'Watch your sound evolve'], ['cards', 'Twenty seed patches']],
    reviews: [[5, 'Endless ambient bliss', 'I leave it blooming while I work. It never repeats.', 'drone.ranger'], [4, 'Deep and beautiful', 'Learning curve, but the tutorials help.', 'nils.audio']] },
  { id: 'metrognome', name: 'Metrognome', sub: 'A metronome with a tiny friend', dev: 'Tempo Garden', cat: 'music', color: '#7a5c3e', price: 0, rating: 4.8, count: 18600, size: 11.2, ver: '1.12.0', upd: 33, age: '4+',
    desc: 'Keep time with Metrognome, a precise metronome with a small gnome who taps along. Odd time signatures, accent patterns, gradual tempo ramps and practice logs — and the gnome dances faster as you do.',
    news: 'Polyrhythm mode (3 against 4, 5 against 3…) and a new sleepy gnome for slow practice.',
    shots: [['player', 'Rock-solid timing'], ['list', 'Practice logs that motivate'], ['chart', 'Watch your tempo climb']],
    reviews: [[5, 'My kids practise now', 'The gnome is the best music teacher we have ever had.', 'parent_of_drummers'], [5, 'Accurate and free', 'Sample-accurate clicks, no ads. Wonderful.', 'tempo.tony']] },
  { id: 'chordsmith', name: 'Chordsmith', sub: 'Learn guitar chords by ear', dev: 'Tempo Garden', cat: 'music', color: '#e2a03a', price: 0, iap: true, rating: 4.4, count: 7230, size: 58.9, ver: '3.0.5', upd: 8, age: '4+',
    desc: 'Chordsmith listens while you play and shows exactly which string buzzed. Start with three chords and a campfire song; finish with barre chords and your own progressions.',
    news: 'Left-handed mode, ukulele lessons and a new “campfire classics” song pack.',
    shots: [['player', 'It hears every string'], ['cards', 'Songs you actually want to play'], ['chart', 'Progress you can feel']],
    reviews: [[5, 'Learned my first song in a weekend', 'The string-by-string feedback is brilliant.', 'six.strings.sara'], [3, 'Good but nags', 'Asks you to upgrade a little too often.', 'ben.w']] },

  { id: 'lanternfall', name: 'Lanternfall', sub: 'A puzzle adventure in the dark', dev: 'Owlbear Games', cat: 'games', color: '#253a6b', price: 7.99, rating: 4.9, count: 32500, size: 1240, ver: '1.6.0', upd: 12, age: '9+', choice: true, game: true,
    desc: 'Carry a small lantern through a sleeping city where light changes everything: shadows become bridges, reflections open doors and moths follow you home. Lanternfall is a hand-painted puzzle adventure with no combat, no timers and a soundtrack recorded with real music boxes.',
    news: 'New chapter: “The Moth Market”. Photo mode and improved controller support.',
    shots: [['game', 'Light changes everything'], ['game', 'Shadows become bridges'], ['map', 'A city to wander']],
    reviews: [[5, 'Game of the year for me', 'Every puzzle made me grin. The music box soundtrack is stunning.', 'mothlight'], [5, 'Gentle and clever', 'Perfect for evenings. My partner and I play it together.', 'puzzle.piet']] },
  { id: 'orbit', name: 'Tiny Orbit', sub: 'Slingshot moons around planets', dev: 'Pebble Physics', cat: 'games', color: '#3a2f8a', price: 0, iap: true, rating: 4.6, count: 41800, size: 182, ver: '2.9.1', upd: 5, age: '4+', game: true,
    desc: 'Fling a little moon into orbit and keep it there. Tiny Orbit is a relaxing physics game about gravity: chain slingshots between planets, collect stardust and build your own solar system, one wobbly ellipse at a time.',
    news: 'Comet season! Limited-time comets, ring planets and a calmer “zen” mode.',
    shots: [['game', 'Gravity is your friend'], ['sky', 'Build your own solar system'], ['game', 'Zen mode for slow evenings']],
    reviews: [[5, 'So relaxing', 'Zen mode is my bedtime ritual now.', 'stardust.sam'], [4, 'Fun physics', 'Some levels are tough, but fair.', 'aleks.g']] },
  { id: 'wordorchard', name: 'Word Orchard', sub: 'Grow words, harvest points', dev: 'Owlbear Games', cat: 'games', color: '#4f9d3a', price: 0, rating: 4.5, count: 26100, size: 76.4, ver: '4.4.0', upd: 2, age: '4+', game: true,
    desc: 'Plant letters, grow words and harvest them before the season turns. Word Orchard is a cosy word puzzle with a new orchard every day, a seasonal story and a small owl who is very proud of you.',
    news: 'Winter orchard: snow letters, a hot-cocoa power-up and the new daily “frost” puzzle.',
    shots: [['grid', 'A new orchard every day'], ['cards', 'Seasons full of puzzles'], ['chart', 'Your harvest, tallied']],
    reviews: [[5, 'Daily ritual', 'Coffee, Word Orchard, then the day can start.', 'lexi.con'], [4, 'Charming', 'The owl is adorable. I want more puzzles per day!', 'h.marsh']] },
  { id: 'paperfleet', name: 'Paper Fleet', sub: 'Sail folded boats across the map', dev: 'Foldline Studio', cat: 'games', color: '#2a9bb5', price: 4.99, rating: 4.4, count: 5900, size: 640, ver: '1.3.2', upd: 29, age: '9+', game: true,
    desc: 'Fold a fleet of paper boats and sail them across a hand-drawn archipelago. Read the wind, trade origami for supplies and chart islands nobody has drawn before. A strategy game for patient captains.',
    news: 'Two new islands, a crane-boat that can fly short hops, and a map-sharing feature.',
    shots: [['map', 'Chart the paper seas'], ['game', 'Read the wind'], ['cards', 'Fold a better boat']],
    reviews: [[5, 'Beautiful strategy', 'The paper art style is so charming. Deep but approachable.', 'captain.crease'], [3, 'Slow start', 'The first hour drags but it gets great after that.', 'nordic.nora']] },

  { id: 'skyward', name: 'Skyward Atlas', sub: 'The night sky, explained', dev: 'Northlight Learning', cat: 'education', color: '#1d2b5a', price: 0, iap: true, rating: 4.8, count: 14300, size: 410, ver: '7.1.0', upd: 7, age: '4+', choice: true,
    desc: 'Hold up your screen and Skyward Atlas names every star, planet and satellite above you. Travel through time to see tonight’s sky in the year 1500, follow the planets across the zodiac and learn the stories behind the constellations.',
    news: 'Meteor shower calendar, red-light night mode and 2,000 new deep-sky objects.',
    shots: [['sky', 'Name every star above you'], ['sky', 'Travel through time'], ['cards', 'Stories behind the constellations']],
    reviews: [[5, 'Wonder in your pocket', 'Showed my kids Saturn last night. They still talk about it.', 'stargazer_jo'], [5, 'Accurate and beautiful', 'Amateur astronomer here: the catalogue is excellent.', 'dob.telescope']] },
  { id: 'phrasebook', name: 'Phrasebook Fox', sub: 'Speak a new language in 10 minutes a day', dev: 'Kestrel Learning', cat: 'education', color: '#e8743b', price: 0, iap: true, rating: 4.6, count: 52400, size: 128, ver: '9.3.0', upd: 1, age: '4+',
    desc: 'Learn the phrases you’ll actually use with a clever fox who remembers what you forget. Short daily lessons, real conversations with native speakers and speaking practice that listens back. Twenty-two languages and counting.',
    news: 'New courses: Welsh and Swahili. Conversation mode now works offline.',
    shots: [['list', 'Ten minutes a day'], ['cards', 'Phrases you’ll really use'], ['chart', 'A streak worth keeping']],
    reviews: [[5, 'Ordered dinner in Portuguese!', 'After three months I had a real conversation in Lisbon. Obrigada, fox.', 'travelling.tess'], [4, 'Great, bit gamey', 'Streaks motivate but sometimes feel like pressure.', 'k.ivanova']] },
  { id: 'numberline', name: 'Numberline', sub: 'Maths that finally clicks', dev: 'Northlight Learning', cat: 'education', color: '#2f8fd8', price: 4.99, rating: 4.7, count: 3870, size: 64.7, ver: '2.2.0', upd: 45, age: '4+',
    desc: 'Numberline teaches maths with things you can move: blocks that split into fractions, number lines you can stretch and equations that balance like scales. Built with teachers for curious kids (and grown-ups who were never quite sure).',
    news: 'New fractions workshop and a parent dashboard.',
    shots: [['grid', 'Maths you can touch'], ['chart', 'Fractions that make sense'], ['list', 'Built with teachers']],
    reviews: [[5, 'My daughter loves fractions now', 'I never thought I would write that sentence.', 'mum.of.three'], [4, 'Solid', 'Wish there were more lessons for older kids.', 'mr.adeyemi']] },

  { id: 'pipewright', name: 'Pipewright', sub: 'Talk to any API', dev: 'Bytewise Collective', cat: 'devtools', color: '#1e2a38', price: 0, iap: true, rating: 4.7, count: 6210, size: 72.3, ver: '5.0.0', upd: 4, age: '4+', choice: true,
    desc: 'Pipewright is a fast, native API client. Compose requests, chain responses into the next call, mock servers locally and keep collections in plain files that live happily in your repository.\n\nNo account required. Your secrets stay on your machine.',
    news: 'Version 5: request chaining with a visual pipeline editor, GraphQL schema explorer and gRPC support.',
    shots: [['code', 'Requests, piped together'], ['code', 'Responses you can read'], ['list', 'Collections in plain files']],
    reviews: [[5, 'Fast and offline-first', 'Finally an API client that does not want me to sign in.', 'curl_is_love'], [5, 'Pipelines are genius', 'Chaining auth into the next request saved me hours.', 'backend.betty']] },
  { id: 'branchwise', name: 'Branchwise', sub: 'Version control you can see', dev: 'Bytewise Collective', cat: 'devtools', color: '#e05d2a', price: 19.99, rating: 4.6, count: 4480, size: 96.1, ver: '3.3.1', upd: 16, age: '4+',
    desc: 'Branchwise draws your history as a calm, readable graph. Stage lines with a click, untangle merges by dragging, and undo almost anything — even that rebase.',
    news: 'Interactive rebase by drag and drop, and a much faster graph for huge repositories.',
    shots: [['code', 'History you can read'], ['board', 'Untangle merges by dragging'], ['code', 'Undo almost anything']],
    reviews: [[5, 'Undo saved my job', 'Rebased the wrong branch. Pressed undo. Kept my job.', 'merge.conflict.mo'], [4, 'Pretty and powerful', 'A bit pricey but the graph is the best I have used.', 't.lindqvist']] },
  { id: 'hexcellent', name: 'Hexcellent', sub: 'A hex editor with manners', dev: 'Lowlevel & Sons', cat: 'devtools', color: '#5a6b7d', price: 8.99, rating: 4.5, count: 1210, size: 9.8, ver: '1.4.0', upd: 88, age: '4+',
    desc: 'Open files of any size instantly, see structure with templates for common formats and diff two binaries side by side. Hexcellent is small, fast and polite about your memory.',
    news: 'Templates for fonts and archives, plus a new inspector for floating-point values.',
    shots: [['code', 'Any file, instantly'], ['code', 'Structure, highlighted'], ['list', 'Diff two binaries']],
    reviews: [[5, 'Tiny and mighty', 'Opened a 40 GB disk image without breaking a sweat.', 'byte.order.mark'], [4, 'Does the job', 'Exactly what a hex editor should be.', 'reverse.rita']] },

  { id: 'clipkeeper', name: 'Clipkeeper', sub: 'Never lose a copied thing', dev: 'Tidy Desk Utilities', cat: 'utilities', color: '#3e8e7e', price: 3.99, rating: 4.7, count: 9100, size: 6.4, ver: '2.6.0', upd: 19, age: '4+',
    desc: 'Clipkeeper remembers everything you copy — text, links, pictures, colours — and brings it back with a keystroke. Pin favourites, paste as plain text and let passwords disappear after a minute.',
    news: 'Snippets with placeholders and a new compact list style.',
    shots: [['list', 'Everything you copied'], ['cards', 'Pin what you paste often'], ['list', 'Private by default']],
    reviews: [[5, 'Can’t work without it', 'Changed how I write emails and code.', 'cmd.v.vera'], [5, 'Small and reliable', 'Never crashed once in two years.', 'p.novak']] },
  { id: 'sweepstone', name: 'Sweepstone', sub: 'See what fills your disk', dev: 'Tidy Desk Utilities', cat: 'utilities', color: '#d6a21e', price: 0, iap: true, rating: 4.4, count: 6650, size: 12.7, ver: '1.8.3', upd: 37, age: '4+',
    desc: 'Sweepstone draws your disk as a map of colourful stones — the bigger the stone, the bigger the folder. Find forgotten downloads, duplicate photos and old caches, then sweep them away safely.',
    news: 'Duplicate photo finder and a “safe to delete” badge on caches.',
    shots: [['chart', 'Your disk, as a map'], ['list', 'Find what you forgot'], ['cards', 'Sweep safely']],
    reviews: [[5, 'Freed 80 GB', 'Turns out I had four copies of the same video course.', 'tidy.tim'], [4, 'Clear and fast', 'Love the visual map.', 'agnieszka.b']] },
  { id: 'keyring', name: 'Keyring Vault', sub: 'Passwords, kept close', dev: 'Halfmoon Security', cat: 'utilities', color: '#2d3a4a', price: 0, iap: true, rating: 4.6, count: 11200, size: 34.5, ver: '8.2.0', upd: 10, age: '4+',
    desc: 'Keyring Vault stores passwords, passkeys and secure notes in an encrypted vault only you can open. Autofill everywhere, share safely with family and get gentle warnings about reused passwords.',
    news: 'Passkey sharing for families and a new travel mode that hides selected vaults at borders.',
    shots: [['list', 'Every key, one vault'], ['cards', 'Share safely with family'], ['chart', 'Spot weak passwords']],
    reviews: [[5, 'Peace of mind', 'Set it up for my parents in ten minutes.', 'security.sue'], [4, 'Solid', 'Wish the free tier allowed two devices.', 'j.okafor']] },

  { id: 'sourdough', name: 'Sourdough Diary', sub: 'Bake better bread, loaf by loaf', dev: 'Crumb & Co.', cat: 'lifestyle', color: '#c47a3a', price: 2.99, rating: 4.9, count: 4020, size: 21.3, ver: '2.1.0', upd: 24, age: '4+',
    desc: 'Track your starter, schedule folds and learn from every loaf. Sourdough Diary reminds you when to feed, times your bulk ferment by kitchen temperature and keeps a photo diary of every crumb.',
    news: 'Starter health chart and reminders that adapt to your kitchen’s temperature.',
    shots: [['list', 'Never forget a feed'], ['chart', 'Timing by temperature'], ['cards', 'A diary of every crumb']],
    reviews: [[5, 'My loaves finally rise', 'The temperature-aware timing fixed my flat bread problem.', 'crumbshot'], [5, 'Lovely little app', 'My starter, Doughlores, thanks you.', 'flour.power']] },
  { id: 'fernwise', name: 'Fernwise', sub: 'Plant care, without the guesswork', dev: 'Greenhouse Digital', cat: 'lifestyle', color: '#3a8a4a', price: 0, iap: true, rating: 4.5, count: 19800, size: 48.2, ver: '3.5.0', upd: 15, age: '4+',
    desc: 'Snap a photo and Fernwise names your plant, then builds a care schedule based on your windows, season and how often you actually remember to water.',
    news: 'Winter mode adjusts watering, and you can now share care duties with housemates.',
    shots: [['cards', 'Know every leaf'], ['calendar', 'Care that fits your week'], ['list', 'Share watering duties']],
    reviews: [[5, 'Nothing has died since', 'A miracle for a serial plant killer.', 'brown.thumb'], [4, 'Very helpful', 'Identification is usually spot on.', 'greenhouse.gil']] },
  { id: 'daybook', name: 'Daybook', sub: 'A journal that asks good questions', dev: 'Small Hours Co.', cat: 'lifestyle', color: '#a2486a', price: 0, iap: true, rating: 4.7, count: 8700, size: 27.9, ver: '2.4.2', upd: 30, age: '4+',
    desc: 'Daybook asks one thoughtful question each evening and makes it easy to answer — in words, a photo or a quick voice note. Look back a year later and find a quiet record of a life.',
    news: '“On this day” memories and a new set of winter prompts.',
    shots: [['doc', 'One good question a day'], ['calendar', 'A year at a glance'], ['cards', 'Memories that return']],
    reviews: [[5, 'Gentle and thoughtful', 'The prompts are never cheesy. I look forward to them.', 'evening.pages'], [4, 'Lovely habit', 'Would like export to PDF.', 'r.chen']] },

  { id: 'waymark', name: 'Waymark', sub: 'Offline maps for wild places', dev: 'Contour Collective', cat: 'travel', color: '#3d7f6f', price: 0, iap: true, rating: 4.8, count: 13300, size: 96.6, ver: '6.3.0', upd: 13, age: '4+', choice: true,
    desc: 'Waymark draws beautiful topographic maps that work without a signal. Plan routes on contours, record your track and drop waymarks for springs, viewpoints and the place you nearly took a wrong turn.',
    news: 'Hillshading in 3D, live weather along your route and battery-saving tracking.',
    shots: [['map', 'Maps that work offline'], ['chart', 'Every climb, charted'], ['map', 'Mark what matters']],
    reviews: [[5, 'Saved me in the fog', 'No signal, thick fog, and Waymark knew exactly where I was.', 'ridge.runner'], [5, 'Gorgeous maps', 'The contour style is art.', 'trail.tomasz']] },
  { id: 'timezone', name: 'Timezone Tern', sub: 'Every friend’s time at a glance', dev: 'Migratory Apps', cat: 'travel', color: '#3a6fd0', price: 1.99, rating: 4.6, count: 2980, size: 8.1, ver: '1.7.0', upd: 50, age: '4+',
    desc: 'Add the people and places you care about and Timezone Tern shows their time on one sliding ribbon. Find a meeting time that works for everyone, and never call someone at 3 a.m. again.',
    news: 'Meeting finder now suggests the least-painful slot for big groups.',
    shots: [['chart', 'Everyone’s time, one ribbon'], ['list', 'Never call at 3 a.m.'], ['map', 'Friends around the world']],
    reviews: [[5, 'Remote team essential', 'Our team spans nine zones. This app keeps us sane.', 'distributed.dee'], [4, 'Simple', 'Does what it says, beautifully.', 'f.moreau']] },
  { id: 'packlight', name: 'Packlight', sub: 'Packing lists that learn', dev: 'Migratory Apps', cat: 'travel', color: '#d04a5a', price: 0, rating: 4.5, count: 4370, size: 15.5, ver: '2.0.4', upd: 22, age: '4+',
    desc: 'Tell Packlight where you’re going and for how long, and it drafts a packing list based on the weather and what you actually used last time. Tick things off, share lists with travel companions, and pack lighter every trip.',
    news: 'Shared lists for group trips and a “didn’t use it” check at the end of each journey.',
    shots: [['list', 'Lists that learn'], ['cards', 'Weather-aware packing'], ['chart', 'Pack lighter every trip']],
    reviews: [[5, 'Never forgot a charger since', 'The weather-aware list is brilliant.', 'carry.on.only'], [4, 'Handy', 'Simple and free. Love it.', 'm.rossi']] },

  { id: 'stillwater', name: 'Stillwater', sub: 'Meditation without the jargon', dev: 'Calm Current', cat: 'health', color: '#4aa0b8', price: 0, iap: true, rating: 4.8, count: 28700, size: 154, ver: '5.6.0', upd: 6, age: '4+',
    desc: 'Short, plain-spoken meditations for busy minds. Stillwater offers three-minute resets, sleep stories narrated by calm voices and breathing exercises that follow gentle ripples on screen.',
    news: 'New winter sleep stories and a breathing timer that works with your eyes closed.',
    shots: [['player', 'Three minutes of calm'], ['cards', 'Stories for sleep'], ['chart', 'Notice the quiet add up']],
    reviews: [[5, 'No woo, just calm', 'Exactly the tone I wanted. The three-minute resets are perfect.', 'quiet.quinn'], [4, 'Lovely voices', 'Sleep stories work every time.', 'a.lindgren']] },
  { id: 'pulseline', name: 'Pulseline', sub: 'Heart-rate training made simple', dev: 'Footfall Labs', cat: 'health', color: '#e0445e', price: 4.99, rating: 4.4, count: 3560, size: 41.2, ver: '3.2.0', upd: 27, age: '4+',
    desc: 'Train by heart rate without a sports-science degree. Pulseline sets your zones, plans easy and hard days, and shows how your resting heart rate improves over the months.',
    news: 'Recovery score in the morning and support for more chest straps.',
    shots: [['chart', 'Train in the right zone'], ['calendar', 'Easy days, hard days'], ['chart', 'Watch your heart get fitter']],
    reviews: [[5, 'Finally understand zones', 'Clear explanations and a sensible plan.', 'zone2.zara'], [3, 'Strap pairing fiddly', 'Great once connected, but pairing took a while.', 'o.nkemelu']] },
  { id: 'sipwell', name: 'Sipwell', sub: 'Drink water, gently reminded', dev: 'Calm Current', cat: 'health', color: '#2f9fe0', price: 0, rating: 4.6, count: 22100, size: 9.6, ver: '2.9.0', upd: 17, age: '4+',
    desc: 'A water tracker with a light touch. Tap the droplet when you drink, and Sipwell spaces reminders through your day based on weather and activity — never nagging, always kind.',
    news: 'Herbal tea counts now (as it should) and the droplet does a tiny dance at your goal.',
    shots: [['player', 'One tap per glass'], ['chart', 'A kinder kind of reminder'], ['calendar', 'Streaks that flow']],
    reviews: [[5, 'The dancing droplet', 'Silly, but it gets me to my goal every day.', 'h2o.hannah'], [4, 'Simple and kind', 'No ads, no nagging.', 'd.kowalski']] },
];

// ---------------------------------------------------------------------------- derived data
const MONTH = 864e5 * 30;
const hash = s => { let x = 2166136261; for (const ch of String(s)) x = Math.imul(x ^ ch.charCodeAt(0), 16777619); return x >>> 0; };
function rng(seed) { let s = hash(seed) || 1; return () => ((s = Math.imul(s ^ (s >>> 15), 2246822507) ^ Math.imul(s ^ (s >>> 13), 3266489909), (s >>>= 0) % 10000) / 10000); }

const LANGS = ['English', 'German', 'French', 'Spanish', 'Japanese', 'Polish', 'Italian', 'Portuguese', 'Korean', 'Dutch', 'Swedish', 'Chinese (Simplified)'];
const OLD_NOTES = [
  'Bug fixes and performance improvements.', 'A brand-new dark theme and sharper icons.', 'Keyboard shortcuts for everything you do often.',
  'Improved accessibility with VoiceOver-style labels and larger text.', 'Faster startup and lower memory use.', 'Sync is now end-to-end encrypted.',
  'Widgets for the desktop.', 'New onboarding that gets you started in a minute.', 'Fixed a crash when opening very large files.',
  'Export to more formats.', 'Smoother animations and a refreshed settings screen.', 'Localized into six new languages.',
];
const GENERIC_REVIEWS = [
  [5, 'Just works', 'Opens fast, never crashes, and looks right at home on my desktop.', 'quietdesk'],
  [4, 'Really good', 'A couple of small things I would change, but I use it all the time.', 'oliver.p'],
  [5, 'Thoughtful details', 'You can tell the developers care. Every little animation is just right.', 'detail.oriented'],
  [3, 'Nice, needs more', 'A solid start. Looking forward to what comes next.', 'cautious.carla'],
  [5, 'Support is great', 'Emailed a question and got a friendly answer from a real person the same day.', 'grateful.greg'],
  [4, 'Replaced an older app', 'Moved over from something clunkier and haven’t looked back.', 'switcher.sia'],
];

function versionHistory(a) {
  const r = rng(a.id + 'v');
  let [maj, min, pat] = a.ver.split('.').map(Number);
  const out = [{ ver: a.ver, t: Date.now() - a.upd * 864e5, notes: a.news }];
  let t = out[0].t;
  for (let i = 0; i < 6; i++) {
    if (pat > 0) pat -= 1; else if (min > 0) { min -= 1; pat = Math.floor(r() * 3); } else if (maj > 1) { maj -= 1; min = 4 + Math.floor(r() * 4); pat = 0; } else break;
    t -= MONTH * (0.6 + r() * 1.6);
    out.push({ ver: `${maj}.${min}.${pat}`, t, notes: OLD_NOTES[Math.floor(r() * OLD_NOTES.length)] });
  }
  return out;
}
function histogram(rating) {
  // star share 5..1 that roughly averages to `rating`
  const five = Math.max(0.3, Math.min(0.92, (rating - 3.6) / 1.45));
  const rest = 1 - five, four = rest * 0.55, three = rest * 0.22, two = rest * 0.1, one = rest - four - three - two;
  return [five, four, three, two, one];
}

export const APPS = RAW.map((a, i) => {
  const r = rng(a.id);
  const langs = LANGS.filter((_, k) => k === 0 || r() < 0.45);
  const extra = [0, 1].map(k => GENERIC_REVIEWS[(hash(a.id) + k * 3) % GENERIC_REVIEWS.length]);
  const relDays = 200 + Math.floor(r() * 1800);
  return {
    ...a, idx: i, langs, history: versionHistory(a), hist: histogram(a.rating),
    reviews: [...a.reviews, ...extra].map(([stars, title, text, who], k) => ({ stars, title, text, who, days: 2 + Math.floor(rng(a.id + k)() * 90) })),
    released: Date.now() - relDays * 864e5,
    privacy: a.cat === 'utilities' || a.cat === 'devtools' ? 'none' : a.iap ? 'notlinked' : r() < 0.5 ? 'none' : 'notlinked',
    rank: 0, color2: shade(a.color, a.game || a.cat === 'devtools' ? -0.35 : 0.35, a.id),
  };
});
// category ranks by "popularity"
for (const c of CATEGORIES) APPS.filter(a => a.cat === c.id).sort((x, y) => y.count * y.rating - x.count * x.rating).forEach((a, k) => { a.rank = k + 1; });

export const byId = id => APPS.find(a => a.id === id) || null;
export const appsIn = cat => APPS.filter(a => a.cat === cat);
export const priceLabel = a => (a.price ? '$' + a.price.toFixed(2) : 'Free');
export const fmtCount = n => (n >= 1e6 ? (n / 1e6).toFixed(1).replace(/\.0$/, '') + 'M' : n >= 1e3 ? (n / 1e3).toFixed(1).replace(/\.0$/, '') + 'K' : String(n));
export const fmtSize = mb => (mb >= 1000 ? (mb / 1000).toFixed(2) + ' GB' : mb.toFixed(1) + ' MB');
export const fmtDate = t => new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
export function fmtAgo(days) {
  if (days < 1) return 'Today';
  if (days < 2) return 'Yesterday';
  if (days < 7) return days + ' days ago';
  if (days < 30) return Math.round(days / 7) + (Math.round(days / 7) === 1 ? ' week ago' : ' weeks ago');
  return Math.round(days / 30) + (Math.round(days / 30) === 1 ? ' month ago' : ' months ago');
}
export const PRIVACY = {
  none: ['Data Not Collected', 'The developer does not collect any data from this app.'],
  notlinked: ['Data Not Linked to You', 'Usage data and diagnostics may be collected, but are not linked to your identity.'],
};

export function search(q) {
  q = q.trim().toLowerCase(); if (!q) return [];
  const words = q.split(/\s+/);
  return APPS.map(a => {
    const hay = [a.name, a.sub, a.dev, catById(a.cat).name, a.desc].join(' ').toLowerCase();
    let score = 0;
    for (const w of words) {
      if (!hay.includes(w)) return null;
      if (a.name.toLowerCase().includes(w)) score += 10;
      if (a.sub.toLowerCase().includes(w)) score += 4;
      if (a.dev.toLowerCase().includes(w)) score += 3;
      score += 1;
    }
    return { a, score: score + a.rating / 5 };
  }).filter(Boolean).sort((x, y) => y.score - x.score).map(x => x.a);
}
export const related = (a, n = 8) => APPS.filter(x => x !== a && (x.cat === a.cat || x.dev === a.dev)).concat(APPS.filter(x => x !== a && x.cat !== a.cat && x.dev !== a.dev).sort((x, y) => hash(a.id + x.id) - hash(a.id + y.id))).slice(0, n);
export const byDeveloper = dev => APPS.filter(a => a.dev === dev);
export const topCharts = (kind = 'free', cat = '') => APPS.filter(a => (kind === 'free' ? !a.price : a.price) && (!cat || a.cat === cat)).sort((x, y) => y.count * (y.rating - 3) - x.count * (x.rating - 3));

// Editorial stories for Today.
export const STORIES = [
  { id: 'cosy-december', kicker: 'Collection', title: 'Apps for a cosy December', blurb: 'Bake, journal, stargaze and slow down as the year winds down.', apps: ['sourdough', 'daybook', 'skyward', 'stillwater', 'wordorchard'], color: '#a2486a', color2: '#e8743b',
    intro: 'The nights are long and the kettle is always on. These are the apps we reach for when the year gets quiet — for baking something warm, writing a few lines before bed and looking up at a very clear winter sky.' },
  { id: 'make-things', kicker: 'Get Started', title: 'Make something this weekend', blurb: 'Sketch, set type, cut a video or grow a synth patch.', apps: ['inkwell', 'vellum', 'reelwright', 'tonebloom', 'chroma'], color: '#26314f', color2: '#cc4fab',
    intro: 'You don’t need a studio, just an afternoon. Each of these makes the first five minutes delightful, which is usually all it takes to keep going.' },
  { id: 'meet-owlbear', kicker: 'Meet the Developer', title: 'Owlbear Games, two people and a lantern', blurb: 'How a tiny studio made one of the year’s gentlest puzzle games.', apps: ['lanternfall', 'wordorchard'], color: '#253a6b', color2: '#4f9d3a',
    intro: 'Owlbear Games is two friends in a converted bakery. Their rule: no timers, no combat, no shouting. Lanternfall took four years and a lot of music boxes; Word Orchard started as a birthday present.' },
];
export const storyById = id => STORIES.find(s => s.id === id) || null;
export const APP_OF_DAY = 'inkwell';
export const GAME_OF_DAY = 'lanternfall';

// ---------------------------------------------------------------------------- colour helpers
function hexToRgb(s) { return [1, 3, 5].map(i => parseInt(s.slice(i, i + 2), 16)); }
function rgbToHex(r, g, b) { return '#' + [r, g, b].map(v => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join(''); }
export function lighten(s, t) { return rgbToHex(...hexToRgb(s).map(v => (t >= 0 ? v + (255 - v) * t : v * (1 + t)))); }
function shade(s, t, seed) {
  // a companion colour: hue-shifted and lightened/darkened, for hero gradients
  const [r, g, b] = hexToRgb(s).map(v => v / 255);
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2, d = mx - mn;
  let hh = 0, ss = 0;
  if (d) { ss = d / (1 - Math.abs(2 * l - 1)); hh = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4; hh *= 60; }
  hh = (hh + 25 + (hash(seed) % 30) + 360) % 360;
  const L = Math.max(0.12, Math.min(0.82, l + t * 0.5)), S = Math.min(1, ss * 1.05 + 0.08);
  const a = S * Math.min(L, 1 - L), f = n => { const k = (n + hh / 30) % 12; return 255 * (L - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))); };
  return rgbToHex(f(0), f(8), f(4));
}

// ---------------------------------------------------------------------------- icons
const TILE = (() => {
  const n = 5, N = 96, pts = [];
  for (let i = 0; i < N; i++) {
    const t = (i / N) * Math.PI * 2, ct = Math.cos(t), st = Math.sin(t);
    pts.push((16 + 16 * Math.sign(ct) * Math.abs(ct) ** (2 / n)).toFixed(2) + ' ' + (16 + 16 * Math.sign(st) * Math.abs(st) ** (2 / n)).toFixed(2));
  }
  return 'M' + pts.join('L') + 'Z';
})();
let gseq = 0;
export function iconMarkup(a, size = 64) {
  const gid = 'sti' + (++gseq).toString(36);
  return `<svg class="st-svg" width="${size}" height="${size}" viewBox="0 0 32 32" aria-hidden="true">`
    + `<defs><linearGradient id="${gid}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${lighten(a.color, 0.14)}"/><stop offset="1" stop-color="${a.color}"/></linearGradient></defs>`
    + `<path d="${TILE}" fill="url(#${gid})"/><path d="${TILE}" fill="none" stroke="#000" stroke-opacity=".12" stroke-width=".6" transform="translate(.32 .32) scale(.98)"/>`
    + (GLYPH[a.id] || GLYPH.ledgerleaf)(a.color) + '</svg>';
}
const iconURLs = new Map();
/** The icon as a data: URL (for <img>, cached). */
export function iconURL(a) {
  if (!iconURLs.has(a.id)) iconURLs.set(a.id, 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(iconMarkup(a, 128).replace(/sti[0-9a-z]+/g, 'g').replace('<svg ', '<svg xmlns="http://www.w3.org/2000/svg" ')));
  return iconURLs.get(a.id);
}

// ---------------------------------------------------------------------------- screenshots
const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;');
const DARK_LAYOUTS = new Set(['game', 'code', 'sky', 'photo', 'media', 'player']);
function layout(kind, a, x, y, w, hgt, r, dark) {
  const acc = a.color, acc2 = a.color2, ink = dark ? '#ffffff' : '#1c1c1e', soft = dark ? 'rgba(255,255,255,.12)' : 'rgba(0,0,0,.07)', mid = dark ? 'rgba(255,255,255,.28)' : 'rgba(0,0,0,.16)';
  const R = (rx, ry, rw, rh, fill, rr = 4, op = 1) => `<rect x="${rx.toFixed(1)}" y="${ry.toFixed(1)}" width="${Math.max(0, rw).toFixed(1)}" height="${Math.max(0, rh).toFixed(1)}" rx="${rr}" fill="${fill}" opacity="${op}"/>`;
  let s = '';
  switch (kind) {
    case 'doc': {
      s += R(x + 40, y + 34, w * 0.42, 18, ink, 4, 0.85);
      for (let i = 0; i < 11; i++) { const lw = (0.55 + r() * 0.4) * (w - 80); s += R(x + 40, y + 74 + i * 22, lw, 8, i === 4 ? acc : mid, 4, i === 4 ? 0.55 : 1); }
      s += R(x + w - 190, y + 74, 150, 110, acc, 10, 0.18) + R(x + w - 174, y + 92, 90, 9, acc, 4, 0.8) + R(x + w - 174, y + 112, 118, 7, mid) + R(x + w - 174, y + 128, 100, 7, mid);
      break;
    }
    case 'list': {
      for (let i = 0; i < 9; i++) {
        const yy = y + 26 + i * 40, done = r() < 0.35;
        s += `<circle cx="${x + 46}" cy="${yy + 12}" r="9" fill="${done ? acc : 'none'}" stroke="${done ? acc : mid}" stroke-width="2"/>`;
        s += R(x + 68, yy + 6, (0.3 + r() * 0.45) * (w - 160), 9, done ? mid : ink, 4, done ? 1 : 0.75);
        if (r() < 0.4) s += R(x + w - 110, yy + 3, 60, 16, i % 2 ? acc2 : acc, 8, 0.25);
        s += R(x + 30, yy + 32, w - 60, 1, soft, 0);
      }
      break;
    }
    case 'cards': {
      const cw = (w - 80) / 3;
      for (let i = 0; i < 6; i++) {
        const cx = x + 25 + (i % 3) * (cw + 15), cy = y + 22 + Math.floor(i / 3) * 175;
        s += R(cx, cy, cw, 160, dark ? 'rgba(255,255,255,.06)' : '#fff', 10) + `<rect x="${cx}" y="${cy}" width="${cw}" height="160" rx="10" fill="none" stroke="${soft}"/>`;
        s += R(cx + 8, cy + 8, cw - 16, 90, i % 2 ? acc2 : acc, 7, 0.35 + r() * 0.5);
        s += R(cx + 10, cy + 110, cw * 0.6, 9, ink, 4, 0.75) + R(cx + 10, cy + 128, cw * 0.8, 7, mid);
      }
      break;
    }
    case 'board': case 'calendar': {
      const cols = kind === 'calendar' ? 7 : 4, cw = (w - 40) / cols;
      for (let c = 0; c < cols; c++) {
        const cx = x + 20 + c * cw;
        s += R(cx + 6, y + 20, cw * 0.5, 9, ink, 4, 0.6) + R(cx, y + 40, 1, hgt, soft, 0);
        let yy = y + 50 + r() * 30;
        for (let k = 0; k < 3; k++) { const bh = 40 + r() * 70; if (yy + bh > y + hgt) break; s += R(cx + 6, yy, cw - 12, bh, [acc, acc2, mid][Math.floor(r() * 3)], 7, 0.32 + r() * 0.45); yy += bh + 12 + r() * 30; }
      }
      break;
    }
    case 'chart': {
      const n = 12, bw = (w - 120) / n;
      for (let i = 0; i < n; i++) { const bh = 40 + r() * 180; s += R(x + 40 + i * bw, y + 270 - bh, bw - 10, bh, i === n - 3 ? acc2 : acc, 5, i === n - 3 ? 0.9 : 0.55); }
      s += R(x + 30, y + 272, w - 80, 2, mid, 0);
      s += `<circle cx="${x + w - 110}" cy="${y + 80}" r="42" fill="none" stroke="${soft}" stroke-width="14"/><circle cx="${x + w - 110}" cy="${y + 80}" r="42" fill="none" stroke="${acc}" stroke-width="14" stroke-dasharray="${(180 + r() * 60).toFixed(0)} 400" transform="rotate(-90 ${x + w - 110} ${y + 80})" stroke-linecap="round"/>`;
      s += R(x + 40, y + 300, 160, 12, ink, 5, 0.7) + R(x + 40, y + 322, 230, 8, mid);
      break;
    }
    case 'canvas': {
      s += R(x, y, w, hgt, dark ? '#24252b' : '#fbf8f2', 0);
      for (let i = 0; i < 7; i++) {
        const px = x + 60 + r() * (w - 120), py = y + 50 + r() * (hgt - 100);
        s += `<path d="M${px} ${py}c${40 + r() * 80} ${-30 - r() * 60} ${120 + r() * 80} ${20 + r() * 50} ${180 + r() * 100} ${-10 + r() * 40}" fill="none" stroke="${[acc, acc2, ink][i % 3]}" stroke-width="${3 + r() * 9}" stroke-linecap="round" opacity="${0.45 + r() * 0.45}"/>`;
      }
      s += `<circle cx="${x + w * 0.35}" cy="${y + hgt * 0.45}" r="${50 + r() * 30}" fill="${acc2}" opacity=".28"/>`;
      s += R(x + 18, y + 18, 40, 170, dark ? 'rgba(255,255,255,.1)' : '#fff', 12) + [acc, acc2, ink, mid].map((c, i) => `<circle cx="${x + 38}" cy="${y + 42 + i * 38}" r="11" fill="${c}"/>`).join('');
      break;
    }
    case 'photo': {
      const gid = 'ph' + Math.floor(r() * 1e6);
      s += `<defs><linearGradient id="${gid}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${lighten(acc2, 0.3)}"/><stop offset="1" stop-color="${lighten(acc, 0.1)}"/></linearGradient></defs>`;
      s += `<rect x="${x + 20}" y="${y + 20}" width="${w - 220}" height="${hgt - 60}" rx="6" fill="url(#${gid})"/>`;
      s += `<circle cx="${x + w * 0.5}" cy="${y + 100}" r="34" fill="#fff" opacity=".7"/>`;
      s += `<path d="M${x + 20} ${y + hgt - 40}L${x + 20} ${y + 230}l90-80 70 60 110-110 120 120 ${w - 530} 60V${y + hgt - 40}z" fill="${lighten(acc, -0.45)}" opacity=".85"/>`;
      for (let i = 0; i < 4; i++) s += R(x + w - 180, y + 30 + i * 46, 160, 8, 'rgba(255,255,255,.18)', 4) + R(x + w - 180, y + 30 + i * 46, 40 + r() * 110, 8, i % 2 ? acc2 : acc, 4) + `<circle cx="${x + w - 140 + r() * 100}" cy="${y + 34 + i * 46}" r="7" fill="#fff"/>`;
      let d = `M${x + w - 180} ${y + 250}`;
      for (let i = 0; i <= 32; i++) d += `L${x + w - 180 + i * 5} ${y + 250 - 15 - Math.sin(i / 5) * 25 - r() * 25}`;
      s += `<path d="${d}L${x + w - 20} ${y + 250}z" fill="${acc}" opacity=".6"/>`;
      break;
    }
    case 'media': {
      s += R(x + 20, y + 16, w - 40, 160, '#000', 8, 0.5) + `<circle cx="${x + w / 2}" cy="${y + 96}" r="26" fill="${acc}" opacity=".85"/><path d="M${x + w / 2 - 8} ${y + 82}v28l22-14z" fill="#fff"/>`;
      for (let t = 0; t < 4; t++) {
        let cx = x + 30; const ty = y + 196 + t * 42;
        while (cx < x + w - 60) { const cw = 50 + r() * 140; s += R(cx, ty, Math.min(cw, x + w - 30 - cx), 32, [acc, acc2, '#8b8b93', lighten(acc, 0.3)][t], 6, 0.75); cx += cw + 6 + r() * 30; }
      }
      s += R(x + w * 0.42, y + 186, 2, 180, '#fff', 0);
      break;
    }
    case 'player': {
      s += `<circle cx="${x + w / 2}" cy="${y + 150}" r="104" fill="${acc}" opacity=".18"/><circle cx="${x + w / 2}" cy="${y + 150}" r="74" fill="${acc}" opacity=".35"/><circle cx="${x + w / 2}" cy="${y + 150}" r="44" fill="${acc2}"/>`;
      s += R(x + w / 2 - 150, y + 292, 300, 6, 'rgba(255,255,255,.2)', 3) + R(x + w / 2 - 150, y + 292, 120, 6, acc, 3);
      s += [-60, 0, 60].map((dx, i) => `<circle cx="${x + w / 2 + dx}" cy="${y + 336}" r="${i === 1 ? 20 : 13}" fill="${i === 1 ? '#fff' : 'rgba(255,255,255,.3)'}"/>`).join('');
      break;
    }
    case 'game': {
      s += R(x, y, w, hgt, lighten(acc, -0.55), 0);
      for (let i = 0; i < 40; i++) s += `<circle cx="${x + r() * w}" cy="${y + r() * hgt * 0.6}" r="${0.6 + r() * 1.8}" fill="#fff" opacity="${0.3 + r() * 0.6}"/>`;
      s += `<path d="M${x} ${y + hgt}V${y + 260}q90-50 180-10t200-20 ${w - 380} 30V${y + hgt}z" fill="${lighten(acc, -0.3)}"/>`;
      s += `<path d="M${x} ${y + hgt}V${y + 300}q120-40 240 0t260-10 ${w - 500} 20V${y + hgt}z" fill="${acc}" opacity=".9"/>`;
      const gx = x + w * (0.25 + r() * 0.5), gy = y + 90 + r() * 110;
      s += `<circle cx="${gx}" cy="${gy}" r="60" fill="#ffb84a" opacity=".22"/><circle cx="${gx}" cy="${gy}" r="22" fill="#ffd27a"/>`;
      s += R(x + 22, y + 18, 120, 26, 'rgba(255,255,255,.18)', 13) + R(x + 36, y + 27, 70, 8, '#fff', 4, 0.8);
      break;
    }
    case 'code': {
      s += R(x, y, 150, hgt, 'rgba(255,255,255,.04)', 0);
      for (let i = 0; i < 9; i++) s += R(x + 18, y + 22 + i * 26, 60 + r() * 60, 8, i === 2 ? acc : 'rgba(255,255,255,.22)', 4);
      for (let i = 0; i < 14; i++) {
        let cx = x + 180 + (i % 4 ? 24 : 0) + (r() < 0.3 ? 24 : 0); const yy = y + 24 + i * 22;
        s += `<text x="${x + 162}" y="${yy + 8}" font-size="10" font-family="ui-monospace,Menlo,monospace" fill="rgba(255,255,255,.25)">${i + 1}</text>`;
        const parts = 1 + Math.floor(r() * 4);
        for (let k = 0; k < parts; k++) { const cw = 24 + r() * 90; s += R(cx, yy, cw, 9, ['#7fe0a8', '#ffb86c', '#8be9fd', '#ff79c6', 'rgba(255,255,255,.5)', acc][Math.floor(r() * 6)], 4, 0.85); cx += cw + 8; }
      }
      break;
    }
    case 'map': {
      s += R(x, y, w, hgt, dark ? '#20302b' : '#eef2e6', 0);
      for (let i = 0; i < 9; i++) {
        const cx = x + w * (0.3 + r() * 0.4), cy = y + hgt * (0.3 + r() * 0.4), rr = 30 + i * 26;
        s += `<ellipse cx="${cx}" cy="${cy}" rx="${rr * 1.4}" ry="${rr}" fill="none" stroke="${acc}" stroke-width="1.2" opacity="${0.18 + (i % 3 === 0 ? 0.2 : 0)}"/>`;
      }
      let d = `M${x + 60} ${y + hgt - 50}`;
      for (let i = 1; i <= 6; i++) d += ` Q${x + 60 + i * (w - 140) / 6 - 40} ${y + hgt - 50 - r() * 260} ${x + 60 + i * (w - 140) / 6} ${y + hgt - 60 - r() * 220}`;
      s += `<path d="${d}" fill="none" stroke="${acc2}" stroke-width="5" stroke-linecap="round" stroke-dasharray="1 10"/>`;
      s += `<path d="M${x + w - 140} ${y + 70}a18 18 0 0 1 18 18c0 14-18 30-18 30s-18-16-18-30a18 18 0 0 1 18-18z" fill="${acc}"/><circle cx="${x + w - 140}" cy="${y + 88}" r="6" fill="#fff"/>`;
      break;
    }
    case 'sky': {
      s += R(x, y, w, hgt, '#0b1230', 0);
      const pts = [];
      for (let i = 0; i < 70; i++) { const px = x + r() * w, py = y + r() * hgt; if (i < 7) pts.push([px, py]); s += `<circle cx="${px.toFixed(1)}" cy="${py.toFixed(1)}" r="${(0.5 + r() * 1.6).toFixed(1)}" fill="#fff" opacity="${(0.35 + r() * 0.6).toFixed(2)}"/>`; }
      pts.sort((p, q) => p[0] - q[0]);
      s += `<path d="M${pts.map(p => p.map(v => v.toFixed(1)).join(' ')).join('L')}" fill="none" stroke="${lighten(acc2, 0.4)}" stroke-width="1.2" opacity=".7"/>` + pts.map(p => `<circle cx="${p[0]}" cy="${p[1]}" r="3" fill="#fff"/>`).join('');
      s += `<circle cx="${x + w - 120}" cy="${y + 90}" r="30" fill="#f6d28a"/><ellipse cx="${x + w - 120}" cy="${y + 90}" rx="52" ry="10" fill="none" stroke="#f6d28a" stroke-width="3" transform="rotate(-18 ${x + w - 120} ${y + 90})" opacity=".8"/>`;
      break;
    }
    case 'grid': default: {
      const n = 5, cs = Math.min(56, (hgt - 80) / n);
      const ox = x + (w - cs * n - 8 * (n - 1)) / 2;
      for (let i = 0; i < n * n; i++) {
        const cx = ox + (i % n) * (cs + 8), cy = y + 30 + Math.floor(i / n) * (cs + 8), on = r() < 0.35;
        s += R(cx, cy, cs, cs, on ? acc : soft, 10, on ? 0.85 : 1) + `<text x="${cx + cs / 2}" y="${cy + cs / 2 + 7}" text-anchor="middle" font-size="20" font-weight="700" font-family="-apple-system,Inter,sans-serif" fill="${on ? '#fff' : ink}" opacity="${on ? 1 : 0.7}">${String.fromCharCode(65 + Math.floor(r() * 26))}</text>`;
      }
      break;
    }
  }
  return s;
}
const shotCache = new Map();
/** A generated screenshot (800×500) for app `a`, index `i`: a data: URL. */
export function screenshot(a, i) {
  const k = a.id + i;
  if (shotCache.has(k)) return shotCache.get(k);
  const [kind, caption] = a.shots[i % a.shots.length];
  const r = rng(a.id + 'shot' + i), dark = DARK_LAYOUTS.has(kind);
  const x = 80, y = 104, w = 640, hh = 420;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="500" viewBox="0 0 800 500">`
    + `<defs><linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${lighten(a.color, 0.08)}"/><stop offset="1" stop-color="${a.color2}"/></linearGradient>`
    + `<clipPath id="win"><rect x="${x}" y="${y}" width="${w}" height="${hh}" rx="14"/></clipPath>`
    + `<filter id="sh" x="-10%" y="-10%" width="120%" height="130%"><feDropShadow dx="0" dy="10" stdDeviation="14" flood-color="#000" flood-opacity=".28"/></filter></defs>`
    + `<rect width="800" height="500" fill="url(#bg)"/>`
    + `<circle cx="${700 - r() * 100}" cy="${40 + r() * 60}" r="${120 + r() * 80}" fill="#fff" opacity=".07"/><circle cx="${60 + r() * 80}" cy="${420}" r="${100 + r() * 60}" fill="#000" opacity=".06"/>`
    + `<text x="400" y="62" text-anchor="middle" font-family="-apple-system,BlinkMacSystemFont,Inter,system-ui,sans-serif" font-size="30" font-weight="700" letter-spacing="-.5" fill="#fff">${esc(caption)}</text>`
    + `<g filter="url(#sh)"><rect x="${x}" y="${y}" width="${w}" height="${hh}" rx="14" fill="${dark ? '#1d1e23' : '#ffffff'}"/></g>`
    + `<g clip-path="url(#win)"><rect x="${x}" y="${y}" width="${w}" height="30" fill="${dark ? '#26272d' : '#f3f3f5'}"/>`
    + ['#ff5f57', '#febc2e', '#28c840'].map((c, k) => `<circle cx="${x + 18 + k * 18}" cy="${y + 15}" r="5.5" fill="${c}"/>`).join('')
    + `<text x="${x + w / 2}" y="${y + 19.5}" text-anchor="middle" font-family="-apple-system,Inter,sans-serif" font-size="11.5" font-weight="600" fill="${dark ? 'rgba(255,255,255,.6)' : 'rgba(0,0,0,.5)'}">${esc(a.name)}</text>`
    + layout(kind, a, x, y + 30, w, hh - 30, r, dark) + `</g></svg>`;
  const url = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
  shotCache.set(k, url);
  return url;
}

// ---------------------------------------------------------------------------- persisted state
export const shop = makeStore('appstore', () => ({ wish: [], ratings: {}, reviews: {}, prefs: { hidePaid: false, ageLimit: '17+', autoWish: true, showPrices: true } }));
export const isWished = id => shop.data.wish.some(w => w.id === id);
export function toggleWish(id, on = !isWished(id)) {
  const d = shop.data;
  if (on && !isWished(id)) d.wish.unshift({ id, t: Date.now() });
  if (!on) d.wish = d.wish.filter(w => w.id !== id);
  shop.commit({ wish: id });
  return on;
}
const AGE = { '4+': 4, '9+': 9, '12+': 12, '17+': 17 };
/** Apps visible under the current Store Settings. */
export const visible = list => list.filter(a => (!shop.data.prefs.hidePaid || !a.price) && AGE[a.age] <= AGE[shop.data.prefs.ageLimit || '17+']);
