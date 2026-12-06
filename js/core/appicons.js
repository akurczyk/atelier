// App icons — the one place that draws an app's icon (Dock, Launcher grid, panel badge,
// title bars, All Windows filter, Dock previews).
//   appIcon(app, size = 32)   → HTMLElement  (app = an app module: { id, name, icon })
//   appIconMarkup(app, size)  → SVG string
//
// Design: a soft squircle tile (superellipse) filled with one restrained colour per app and a
// barely-there vertical shade (≈12% lighter at the top — no gloss, no shine), carrying a simple
// flat glyph drawn in white, with details knocked out in the tile colour (two-tone).
// Drawn on a 32-unit grid; the glyph sits in the middle ~18 units so it survives 16 px.
// Unknown ids get a tile whose hue is hashed from the id, with the app's line icon in white.
import { h } from './util.js';
import { iconPaths } from './icons.js';

// Superellipse tile (n = 5) — a calmer, continuous corner than a plain rounded rect.
const TILE = (() => {
  const n = 5, N = 96, c = 16, r = 16, pts = [];
  for (let i = 0; i < N; i++) {
    const t = (i / N) * Math.PI * 2, ct = Math.cos(t), st = Math.sin(t);
    const x = c + r * Math.sign(ct) * Math.abs(ct) ** (2 / n);
    const y = c + r * Math.sign(st) * Math.abs(st) ** (2 / n);
    pts.push(x.toFixed(2) + ' ' + y.toFixed(2));
  }
  return 'M' + pts.join('L') + 'Z';
})();

// Gear for Settings (8 teeth), generated once.
const GEAR = (() => {
  const cx = 16, cy = 16, teeth = 8, ro = 9.2, ri = 7.1, pts = [];
  const p = (ang, rad) => (cx + rad * Math.cos(ang)).toFixed(2) + ' ' + (cy + rad * Math.sin(ang)).toFixed(2);
  for (let i = 0; i < teeth; i++) {
    const a = (i / teeth) * Math.PI * 2, w = Math.PI / teeth;
    pts.push(p(a - w * 0.62, ri), p(a - w * 0.36, ro), p(a + w * 0.36, ro), p(a + w * 0.62, ri));
  }
  return 'M' + pts.join('L') + 'Z';
})();

const W = '#fff';
// Each glyph receives its tile colour `c` (for knock-out details) and returns SVG markup.
const GLYPHS = {
  assistant: {
    color: '#638f35',
    // a speech bubble carrying a sparkle (knocked out in the tile colour)
    glyph: c => `<path d="M9.5 7.5h13a2.5 2.5 0 0 1 2.5 2.5v9a2.5 2.5 0 0 1-2.5 2.5h-8.3l-4 3.2a.6.6 0 0 1-1-.47V21.5h-.2A2.5 2.5 0 0 1 7 19v-9a2.5 2.5 0 0 1 2.5-2.5z" fill="${W}"/>`
      + `<path d="M15.6 9.6q.55 4.25 4.8 4.9q-4.25.65-4.8 4.9q-.55-4.25-4.8-4.9q4.25-.65 4.8-4.9z" fill="${c}"/>`
      + `<path d="M21.1 8.9q.2 1.5 1.7 1.7q-1.5.2-1.7 1.7q-.2-1.5-1.7-1.7q1.5-.2 1.7-1.7z" fill="${c}" opacity=".6"/>`,
  },
  files: {
    color: '#3c78ef',
    glyph: () => `<path d="M7 11a2 2 0 0 1 2-2h4.3a2 2 0 0 1 1.4.6L16 11h7a2 2 0 0 1 2 2v1H7z" fill="${W}" opacity=".62"/>`
      + `<rect x="7" y="12.5" width="18" height="11.5" rx="2.2" fill="${W}"/>`,
  },
  browser: {
    color: '#12a1a6',
    glyph: c => `<circle cx="16" cy="16" r="9" fill="${W}"/>`
      + `<g fill="none" stroke="${c}" stroke-width="1.5" stroke-linecap="round"><ellipse cx="16" cy="16" rx="3.8" ry="9"/><path d="M7.4 13.2h17.2M7.4 18.8h17.2"/></g>`,
  },
  editor: {
    color: '#2a94e4',
    glyph: c => `<path d="M10 6.5h7.6l5.9 5.9v11.1a2 2 0 0 1-2 2H10a2 2 0 0 1-2-2v-15a2 2 0 0 1 2-2z" fill="${W}"/>`
      + `<path d="M17.4 6.5v4.4a1.5 1.5 0 0 0 1.5 1.5h4.6z" fill="${c}" opacity=".35"/>`
      + `<path d="M11.3 12h3.4M11.3 16h8.9M11.3 19.8h8.9" stroke="${c}" stroke-width="1.6" stroke-linecap="round"/>`,
  },
  draw: {
    color: '#cc4fab',
    glyph: () => `<path d="M16 7.2l4.8 8H11.2z" fill="${W}" stroke="${W}" stroke-width="1.3" stroke-linejoin="round"/>`
      + `<rect x="7.5" y="17.4" width="7.4" height="7.4" rx="1.6" fill="${W}"/>`
      + `<circle cx="20.7" cy="21.1" r="3.9" fill="${W}" opacity=".72"/>`,
  },
  viewer: {
    color: '#8b58e8',
    // Preview: a page with a folded corner, a picture laid on top of it
    glyph: c => `<path d="M13.4 5.6h7.4l4.9 4.9v10.6a1.9 1.9 0 0 1-1.9 1.9H13.4a1.9 1.9 0 0 1-1.9-1.9V7.5a1.9 1.9 0 0 1 1.9-1.9z" fill="${W}" opacity=".62"/>`
      + `<path d="M20.8 5.6v3.6a1.3 1.3 0 0 0 1.3 1.3h3.6z" fill="${W}"/>`
      + `<rect x="6" y="12.2" width="14.6" height="13.4" rx="2.3" fill="${W}"/>`
      + `<path d="M7.9 23.7l3.9-4.7a.8.8 0 0 1 1.2 0l2.3 2.8 1.3-1.5a.8.8 0 0 1 1.2 0l1.9 2.4v1z" fill="${c}"/>`
      + `<circle cx="16.4" cy="15.9" r="1.5" fill="${c}" opacity=".55"/>`,
  },
  terminal: {
    color: '#323844',
    glyph: () => `<path d="M9.2 11.5l4.5 4.5-4.5 4.5" fill="none" stroke="${W}" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>`
      + `<rect x="15.6" y="19.3" width="7.4" height="2.3" rx="1.15" fill="#7fe0a8"/>`,
  },
  settings: {
    color: '#828b9b',
    glyph: c => `<path d="${GEAR}" fill="${W}" stroke="${W}" stroke-width="1" stroke-linejoin="round"/>`
      + `<circle cx="16" cy="16" r="3.1" fill="${c}"/>`,
  },
  about: {
    color: '#2f7cf6',
    glyph: c => `<path d="M11.4 7.2H18.2L22.6 11.6V23.4A1.6 1.6 0 0 1 21 25H11.4A1.6 1.6 0 0 1 9.8 23.4V8.8A1.6 1.6 0 0 1 11.4 7.2Z" fill="${W}"/>`
      + `<path d="M18.2 7.2V10.2A1.4 1.4 0 0 0 19.6 11.6H22.6" fill="none" stroke="${c}" stroke-width="1.1" opacity=".5"/>`
      + `<circle cx="16.2" cy="14.6" r="2.3" fill="${c}"/><path d="M12.4 21.6C12.4 19.2 14.1 18 16.2 18S20 19.2 20 21.6Z" fill="${c}"/>`,
  },
  calculator: {
    color: '#ee7a30',
    glyph: c => `<rect x="8.5" y="6.5" width="15" height="19" rx="2.6" fill="${W}"/>`
      + `<rect x="10.8" y="8.9" width="10.4" height="4" rx="1" fill="${c}" opacity=".45"/>`
      + `<g fill="${c}">${[15.2, 19.9].map(y => [10.8, 14.6, 18.4].map(x => `<rect x="${x}" y="${y}" width="2.8" height="2.6" rx=".8"/>`).join('')).join('')}</g>`,
  },
  mail: {
    color: '#5f62e8',
    glyph: c => `<rect x="6.5" y="9" width="19" height="14" rx="2.4" fill="${W}"/>`
      + `<path d="M8.2 10.9l7.8 5.8 7.8-5.8" fill="none" stroke="${c}" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>`,
  },
  messages: {
    color: '#2aae66',
    glyph: c => `<path d="M16 7.5c5.1 0 9 3.3 9 7.6s-3.9 7.6-9 7.6c-1 0-2-.1-2.9-.4L9 24.4l.9-3.9C8.1 19.1 7 17.2 7 15.1 7 10.8 10.9 7.5 16 7.5z" fill="${W}"/>`
      + `<g fill="${c}"><circle cx="12.3" cy="15.1" r="1.25"/><circle cx="16" cy="15.1" r="1.25"/><circle cx="19.7" cy="15.1" r="1.25"/></g>`,
  },
  calendar: {
    color: '#e2474c',
    glyph: c => `<rect x="7" y="8" width="18" height="17" rx="2.6" fill="${W}"/>`
      + `<path d="M7 11.2h18v1.5H7z" fill="${c}" opacity=".3"/>`
      + `<g fill="${W}" stroke="${c}" stroke-width=".9"><rect x="10.5" y="5.6" width="2.4" height="5" rx="1.2"/><rect x="19.1" y="5.6" width="2.4" height="5" rx="1.2"/></g>`
      + `<g fill="${c}"><rect x="9.8" y="15" width="3" height="2.6" rx=".7"/><rect x="14.5" y="15" width="3" height="2.6" rx=".7"/><rect x="19.2" y="15" width="3" height="2.6" rx=".7"/>`
      + `<rect x="9.8" y="19.6" width="3" height="2.6" rx=".7"/><rect x="14.5" y="19.6" width="3" height="2.6" rx=".7" opacity=".4"/></g>`,
  },
  notes: {
    color: '#e9ad1c',
    glyph: c => `<path d="M9.5 7h13a2 2 0 0 1 2 2v9.5L18.5 25h-9a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2z" fill="${W}"/>`
      + `<path d="M24.5 18.5h-4.2a1.8 1.8 0 0 0-1.8 1.8V25z" fill="${c}" opacity=".5"/>`
      + `<path d="M11 11.5h10M11 15.2h10M11 18.9h5" stroke="${c}" stroke-width="1.6" stroke-linecap="round"/>`,
  },
  music: {
    color: '#e3457a',
    // a pair of beamed notes (♫); the gap between the two beams is the tile showing through
    glyph: () => `<g fill="${W}"><path d="M13.1 10.2l11.5-2.6v2.3l-11.5 2.6z"/><path d="M13.1 13.7l11.5-2.6v1.9l-11.5 2.6z" opacity=".72"/>`
      + `<rect x="13.1" y="10.4" width="1.9" height="11.4" rx=".5"/><rect x="22.7" y="8" width="1.9" height="11.4" rx=".5"/>`
      + `<ellipse cx="11.5" cy="21.6" rx="3.4" ry="2.65" transform="rotate(-20 11.5 21.6)"/><ellipse cx="21.1" cy="19.2" rx="3.4" ry="2.65" transform="rotate(-20 21.1 19.2)"/></g>`,
  },
  contacts: {
    color: '#b07e4e',
    glyph: () => `<circle cx="16" cy="12.6" r="4.2" fill="${W}"/>`
      + `<path d="M8.2 24c.6-4 3.8-6.6 7.8-6.6s7.2 2.6 7.8 6.6a.9.9 0 0 1-.9 1H9.1a.9.9 0 0 1-.9-1z" fill="${W}"/>`,
  },
  photos: {
    color: '#ec5f3f',
    // two stacked prints: a tilted one behind, and in front a landscape (hill + sun) knocked out in the tile colour
    glyph: c => `<rect x="9.4" y="6.6" width="15" height="12.6" rx="2.2" fill="${W}" opacity=".55" transform="rotate(9 16.9 12.9)"/>`
      + `<rect x="6.8" y="10.2" width="15.6" height="13" rx="2.3" fill="${W}"/>`
      + `<path d="M8.9 21.3l4.2-4.9a1 1 0 0 1 1.5 0l2.4 2.8 1.3-1.5a1 1 0 0 1 1.5 0l1.6 1.9v1.7z" fill="${c}"/>`
      + `<circle cx="17.9" cy="14" r="1.6" fill="${c}" opacity=".6"/>`,
  },
  video: {
    color: '#a8233f',
    // a rounded screen with the play triangle knocked out, and a playhead bar beneath
    glyph: c => `<rect x="6.5" y="7.5" width="19" height="13.6" rx="3.2" fill="${W}"/>`
      + `<path d="M14.1 11.3v6a.7.7 0 0 0 1.05.6l4.9-3a.7.7 0 0 0 0-1.2l-4.9-3a.7.7 0 0 0-1.05.6z" fill="${c}"/>`
      + `<rect x="6.5" y="23.4" width="19" height="1.7" rx=".85" fill="${W}" opacity=".5"/><rect x="6.5" y="23.4" width="8.6" height="1.7" rx=".85" fill="${W}"/>`,
  },
  store: {
    color: '#6d4de6',
    // a shopping bag with a sparkle knocked out of its front
    glyph: c => `<path d="M12.4 11.6V10a3.6 3.6 0 0 1 7.2 0v1.6" fill="none" stroke="${W}" stroke-width="1.9" stroke-linecap="round"/>`
      + `<path d="M8.9 11.2h14.2a1 1 0 0 1 1 .92l.9 11.3a2 2 0 0 1-2 2.18H9a2 2 0 0 1-2-2.18l.9-11.3a1 1 0 0 1 1-.92z" fill="${W}"/>`
      + `<path d="M16 14.3q.5 3.3 3.7 3.8q-3.2.5-3.7 3.8q-.5-3.3-3.7-3.8q3.2-.5 3.7-3.8z" fill="${c}"/>`,
  },
};
// Close variants of the same idea pick the designed icon.
const ALIAS = { finder: 'files', web: 'browser', text: 'editor', textedit: 'editor', image: 'viewer', preview: 'viewer', gallery: 'photos', album: 'photos',
  shell: 'terminal', console: 'terminal', prefs: 'settings', preferences: 'settings', calc: 'calculator', email: 'mail',
  chat: 'messages', im: 'messages', messenger: 'messages', agenda: 'calendar', note: 'notes', people: 'contacts', addressbook: 'contacts',
  player: 'music', audio: 'music', itunes: 'music', companion: 'assistant', ai: 'assistant', appstore: 'store', shop: 'store' };

// --- colour helpers (plain hex so the SVG also works as a standalone data: URL) ---
const hex = (r, g, b) => '#' + [r, g, b].map(v => Math.round(v).toString(16).padStart(2, '0')).join('');
const rgb = s => [1, 3, 5].map(i => parseInt(s.slice(i, i + 2), 16));
const lighten = (s, t) => hex(...rgb(s).map(v => v + (255 - v) * t));
function hslHex(hue, sat, lig) {
  const a = sat * Math.min(lig, 1 - lig);
  const f = n => { const k = (n + hue / 30) % 12; return 255 * (lig - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))); };
  return hex(f(0), f(8), f(4));
}
function hashHue(s) {
  let x = 2166136261;
  for (const ch of String(s)) x = Math.imul(x ^ ch.charCodeAt(0), 16777619);
  return (x >>> 0) % 360;
}

const specs = new Map();
function spec(app) {
  const id = String(app?.id || '').toLowerCase();
  if (app?.iconSpec) return app.iconSpec; // an app may ship its own { color, glyph: c => svg }
  const known = GLYPHS[id] || GLYPHS[ALIAS[id]];
  if (known) return known;
  const key = id + '|' + (app?.icon || '');
  if (!specs.has(key)) {
    // Generic: the app's own line icon (24-grid) scaled into the tile, in white.
    const color = hslHex(hashHue(id || app?.name || 'app'), 0.56, 0.52);
    const paths = iconPaths(app?.icon || 'file');
    specs.set(key, { color, glyph: () => `<g transform="translate(6.4 6.4) scale(.8)" fill="none" stroke="${W}" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round">${paths}</g>` });
  }
  return specs.get(key);
}

let seq = 0;
export function appIconMarkup(app, size = 32) {
  const { color, glyph } = spec(app);
  const gid = 'aig' + (++seq).toString(36); // unique per instance: a hidden first copy must not break others
  return `<svg class="appicon-svg" width="${size}" height="${size}" viewBox="0 0 32 32" aria-hidden="true">`
    + `<defs><linearGradient id="${gid}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${lighten(color, 0.12)}"/><stop offset="1" stop-color="${color}"/></linearGradient></defs>`
    + `<path d="${TILE}" fill="url(#${gid})"/>`
    + `<path class="appicon-rim" d="${TILE}" fill="none" stroke="#000" stroke-opacity=".12" stroke-width=".7" transform="translate(.35 .35) scale(.978)"/>`
    + glyph(color) + `</svg>`;
}

export function appIcon(app, size = 32) {
  return h('span', {
    class: 'appicon', dataset: { app: app?.id || '' },
    style: { width: size + 'px', height: size + 'px' }, html: appIconMarkup(app, size),
  });
}
