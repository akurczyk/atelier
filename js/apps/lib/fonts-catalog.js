// The fonts Atelier knows, mounted read-only as Home/Fonts (a file drawer of kind 'font' objects
// with properties: family, classification, styles, glyphs, designer, year, available). Font Book
// opens them; collections are queries over the drawer (`kind:font classification:Serif`).
import { vfs } from '../../core/vfs.js';

vfs.registerKind({ ext: ['ttf', 'otf', 'woff', 'woff2'], kind: 'font', label: 'Font', app: 'fontbook', icon: 'type' });
vfs.describeProp('family', { label: 'Family' });
vfs.describeProp('classification', { label: 'Classification', values: ['Serif', 'Sans Serif', 'Monospaced', 'Rounded', 'Display', 'Script'] });
vfs.describeProp('styles', { label: 'Styles', type: 'list' });
vfs.describeProp('glyphs', { label: 'Glyphs', type: 'number' });
vfs.describeProp('designer', { label: 'Designer' });
vfs.describeProp('available', { label: 'Available', type: 'bool' });

const R = ['Regular', 'Italic', 'Bold', 'Bold Italic'];
// [family, css stack, classification, styles, glyphs, designer, year, note]
const RAW = [
  ['System UI', 'var(--font)', 'Sans Serif', ['Ultralight', 'Light', 'Regular', 'Medium', 'Semibold', 'Bold', 'Heavy'], 2860, 'Apple / Rasmus Andersson (Inter)', 2015, 'Atelier’s interface font: SF Pro where available, Inter or the system font elsewhere.'],
  ['System Display', 'var(--font-display)', 'Sans Serif', ['Thin', 'Light', 'Regular', 'Medium', 'Bold'], 2860, 'Apple', 2015, 'Large titles and big numbers (clocks, weather).'],
  ['New York', 'var(--font-serif)', 'Serif', R, 1830, 'Apple', 2019, 'Atelier’s serif: New York, Iowan Old Style, Charter or Georgia.'],
  ['System Mono', 'var(--font-mono)', 'Monospaced', ['Light', 'Regular', 'Medium', 'Bold'], 1340, 'Apple / JetBrains', 2016, 'Terminal and code: SF Mono, JetBrains Mono, Menlo or Consolas.'],
  ['System Rounded', 'ui-rounded, "SF Pro Rounded", "Nunito", var(--font)', 'Rounded', ['Light', 'Regular', 'Medium', 'Bold'], 2100, 'Apple', 2016, 'Friendly rounded terminals.'],
  ['Helvetica Neue', '"Helvetica Neue", Helvetica, Arial, sans-serif', 'Sans Serif', ['Light', 'Regular', 'Italic', 'Medium', 'Bold'], 1290, 'Max Miedinger / Linotype', 1983],
  ['Arial', 'Arial, "Liberation Sans", sans-serif', 'Sans Serif', R, 3381, 'Robin Nicholas, Patricia Saunders', 1982],
  ['Verdana', 'Verdana, "DejaVu Sans", sans-serif', 'Sans Serif', R, 1265, 'Matthew Carter', 1996],
  ['Trebuchet MS', '"Trebuchet MS", sans-serif', 'Sans Serif', R, 583, 'Vincent Connare', 1996],
  ['Gill Sans', '"Gill Sans", "Gill Sans MT", sans-serif', 'Sans Serif', ['Light', 'Regular', 'Italic', 'SemiBold', 'Bold'], 680, 'Eric Gill', 1928],
  ['Futura', 'Futura, "Century Gothic", sans-serif', 'Sans Serif', ['Medium', 'Medium Italic', 'Bold', 'Condensed'], 496, 'Paul Renner', 1927],
  ['Avenir Next', '"Avenir Next", Avenir, sans-serif', 'Sans Serif', ['Ultralight', 'Regular', 'Medium', 'Demi Bold', 'Bold', 'Heavy'], 742, 'Adrian Frutiger, Akira Kobayashi', 2004],
  ['Optima', 'Optima, Candara, sans-serif', 'Sans Serif', R, 524, 'Hermann Zapf', 1958],
  ['Georgia', 'Georgia, serif', 'Serif', R, 1076, 'Matthew Carter', 1993],
  ['Times New Roman', '"Times New Roman", Times, serif', 'Serif', R, 3381, 'Stanley Morison, Victor Lardent', 1932],
  ['Palatino', 'Palatino, "Palatino Linotype", "Book Antiqua", serif', 'Serif', R, 1450, 'Hermann Zapf', 1949],
  ['Baskerville', 'Baskerville, "Baskerville Old Face", serif', 'Serif', ['Regular', 'Italic', 'SemiBold', 'Bold'], 620, 'John Baskerville', 1757],
  ['Charter', 'Charter, "Bitstream Charter", serif', 'Serif', R, 520, 'Matthew Carter', 1987],
  ['Iowan Old Style', '"Iowan Old Style", serif', 'Serif', ['Roman', 'Italic', 'Bold', 'Black'], 900, 'John Downer', 1991],
  ['Didot', 'Didot, "Bodoni 72", serif', 'Display', ['Regular', 'Italic', 'Bold'], 480, 'Firmin Didot / Adrian Frutiger', 1784],
  ['Rockwell', 'Rockwell, "Roboto Slab", serif', 'Display', R, 360, 'Monotype', 1934],
  ['American Typewriter', '"American Typewriter", "Courier New", serif', 'Display', ['Light', 'Regular', 'Semibold', 'Bold'], 560, 'Joel Kaden, Tony Stan', 1974],
  ['Impact', 'Impact, Haettenschweiler, sans-serif', 'Display', ['Regular'], 760, 'Geoffrey Lee', 1965],
  ['Menlo', 'Menlo, Monaco, monospace', 'Monospaced', R, 1250, 'Jim Lyles (Bitstream Vera)', 2009],
  ['Courier New', '"Courier New", Courier, monospace', 'Monospaced', R, 2950, 'Howard Kettler', 1955],
  ['Monaco', 'Monaco, monospace', 'Monospaced', ['Regular'], 590, 'Susan Kare, Kris Holmes', 1984],
  ['Marker Felt', '"Marker Felt", "Comic Sans MS", cursive', 'Script', ['Thin', 'Wide'], 340, 'Pat Snyder', 1992],
  ['Snell Roundhand', '"Snell Roundhand", "Brush Script MT", cursive', 'Script', ['Regular', 'Bold', 'Black'], 310, 'Matthew Carter', 1965],
  ['Comic Sans MS', '"Comic Sans MS", "Comic Neue", cursive', 'Rounded', R, 590, 'Vincent Connare', 1994],
];
const slug = s => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
export const FONTS = RAW.map(([family, css, classification, styles, glyphs, designer, year, note]) => ({ id: slug(family), family, css, classification, styles, glyphs, designer, year, note: note || '' }));
export const fontById = id => FONTS.find(f => f.id === id) || null;

/** Is the family's first named font installed? (width test against two generic fallbacks) */
const availCache = new Map();
export function isAvailable(f) {
  if (f.css.startsWith('var(') || f.css.startsWith('ui-')) return true;
  if (availCache.has(f.id)) return availCache.get(f.id);
  let ok = false;
  try {
    const first = f.css.split(',')[0].trim();
    const c = document.createElement('canvas').getContext('2d'), s = 'mmmmmmmmmlliWW@#0123456789';
    ok = ['monospace', 'serif'].some(base => { c.font = `72px ${base}`; const a = c.measureText(s).width; c.font = `72px ${first}, ${base}`; return c.measureText(s).width !== a; });
  } catch { /* no canvas */ }
  availCache.set(f.id, ok);
  return ok;
}

export const COLLECTIONS = [
  { id: 'all', label: 'All Fonts', icon: 'type', query: 'kind:font' },
  { id: 'serif', label: 'Serif', icon: 'type', query: 'kind:font classification="Serif"' },
  { id: 'sans', label: 'Sans Serif', icon: 'type', query: 'kind:font classification="Sans Serif"' },
  { id: 'mono', label: 'Monospaced', icon: 'terminal', query: 'kind:font classification:Monospaced' },
  { id: 'rounded', label: 'Rounded', icon: 'circle', query: 'kind:font classification:Rounded' },
  { id: 'display', label: 'Display & Script', icon: 'pen-tool', query: 'kind:font classification:Display|Script' },
  { id: 'installed', label: 'On This Computer', icon: 'monitor', query: 'kind:font is:available' },
];

let mounted = null;
export const MOUNT_ID = 'mnt:fonts';
export const vid = id => `mnt:fonts:${id}`;
export function mountFonts() {
  if (mounted) return mounted;
  mounted = vfs.mount({
    id: 'fonts', name: 'Fonts', parent: 'root', icon: 'type', searchable: true, description: 'The fonts Atelier uses and knows (read-only)',
    list: path => path ? [] : FONTS.map(f => ({
      id: f.id, name: f.family, kind: 'font', icon: 'type',
      props: { family: f.family, classification: f.classification, styles: f.styles, glyphs: f.glyphs, designer: f.designer, year: f.year, available: isAvailable(f) },
      text: `${f.family} ${f.classification} ${f.designer} ${f.note}`,
      open: { app: 'fontbook', params: { font: f.id } },
    })),
  });
  return mounted;
}
// Mount once the shell has booted (Files, search and the Launcher see Home/Fonts from then on).
(function whenBooted() { if (window.__atelierBooted) mountFonts(); else setTimeout(whenBooted, 150); })();
