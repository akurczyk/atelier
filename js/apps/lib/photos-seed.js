// Photos' sample content: a few generated SVG "photos" with properties (album, place, people,
// rating, liked, taken), in Home/Pictures/Holiday in Lisbon and Home/Pictures/Weekend in
// Stockholm, and Home/Pictures/Albums: albums are smart folders (saved queries). Everything here
// is ordinary files + stored properties; Photos keeps no database of its own.
import { vfs } from '../../core/vfs.js';

export const ALBUMS = 'photo-albums';
export const LISBON = 'photos-lisbon';
export const STOCKHOLM = 'photos-stockholm';
export const IMPORTS = 'photo-imports';

/** The query of a property album: `album="Name"` (exact list member). */
export const albumQuery = name => `album="${String(name).replace(/"/g, '')}"`;

const W = 1200, H = 800;
const svg = (body, defs = '') => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}"><defs>${defs}</defs>${body}</svg>`;
const sky = (id, a, b) => `<linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient>`;
/** A person: head and shoulders, seen from a distance. */
const person = (x, y, s, body, skin = '#e8b994', hair = '#3b2a20') =>
  `<path d="M${x - 46 * s} ${y + 120 * s}q0-${78 * s} ${46 * s}-${78 * s}t${46 * s} ${78 * s}Z" fill="${body}"/><circle cx="${x}" cy="${y}" r="${26 * s}" fill="${skin}"/><path d="M${x - 27 * s} ${y - 2 * s}a${27 * s} ${27 * s} 0 0 1 ${54 * s} 0q-${12 * s}-${14 * s}-${27 * s}-${12 * s}t-${27 * s} ${12 * s}Z" fill="${hair}"/>`;
const houses = (y, cols, roof = '#c4583d') => cols.map((c, i) => {
  const x = i * (W / cols.length), w = W / cols.length - 8, hh = 150 + ((i * 53) % 90);
  return `<rect x="${x + 4}" y="${y - hh}" width="${w}" height="${hh + 200}" fill="${c}"/><path d="M${x} ${y - hh}h${w + 8}l-14-26h-${w - 20}Z" fill="${roof}"/>`
    + [0, 1].map(j => `<rect x="${x + 18 + j * (w / 2 - 6)}" y="${y - hh + 30}" width="${w / 2 - 30}" height="40" rx="3" fill="#4b5a68" opacity=".5"/>`).join('');
}).join('');

const SCENES = {
  'Alfama Rooftops.svg': svg(`<rect width="${W}" height="${H}" fill="url(#a)"/><circle cx="950" cy="170" r="70" fill="#fff3c4"/>${houses(520, ['#f6e3c5', '#e9a27c', '#f3d9a6', '#cfe0e8', '#f0b8a4', '#efe4d0', '#e8c07a'])}<rect y="620" width="${W}" height="180" fill="#3f7fa6"/><path d="M0 650H${W}M0 700H${W}" stroke="#a9d3ec" stroke-width="3" opacity=".5"/><path d="M820 600h220l-20 30h-180Z" fill="#fff"/>`, sky('a', '#7ec3f0', '#fbe9d7')),
  'Lunch at Mãe’s.svg': svg(`<rect width="${W}" height="${H}" fill="#f1e2c8"/><rect y="520" width="${W}" height="280" fill="#b8734a"/><rect x="80" y="80" width="300" height="260" rx="8" fill="#9fd0ea"/><path d="M80 210h300M230 80v260" stroke="#f1e2c8" stroke-width="10"/>${person(420, 330, 1.5, '#2f6f9f')}${person(760, 340, 1.4, '#c0392b', '#d9a47c', '#bdbdbd')}<ellipse cx="600" cy="610" rx="230" ry="60" fill="#f7f3ea"/><ellipse cx="600" cy="600" rx="150" ry="36" fill="#d9643a"/><circle cx="560" cy="592" r="14" fill="#f4a261"/><circle cx="640" cy="598" r="12" fill="#e9c46a"/><rect x="880" y="470" width="40" height="120" rx="8" fill="#6aa86a" opacity=".85"/>`),
  'Belém Tower.svg': svg(`<rect width="${W}" height="${H}" fill="url(#b)"/><rect y="560" width="${W}" height="240" fill="#4f8fb3"/><rect x="520" y="230" width="160" height="360" fill="#efe6d2"/><rect x="490" y="420" width="220" height="170" fill="#e6dcc4"/><path d="M520 230l20-40h120l20 40Z" fill="#d9ceb4"/>${[0, 1, 2].map(i => `<rect x="${548 + i * 44}" y="280" width="20" height="44" rx="10" fill="#7a6f5c"/>`).join('')}<rect x="575" y="500" width="50" height="90" rx="25" fill="#7a6f5c"/><path d="M0 600q300-30 600 0t600 0" stroke="#bfe2f3" stroke-width="4" fill="none" opacity=".6"/>`, sky('b', '#9ccff0', '#f4f7fb')),
  'Azulejos.svg': svg(`<rect width="${W}" height="${H}" fill="#f4f6fb"/>` + Array.from({ length: 6 * 9 }, (_, i) => { const x = (i % 9) * 134, y = Math.floor(i / 9) * 134; return `<g transform="translate(${x} ${y})"><rect width="130" height="130" fill="#fbfcff"/><circle cx="65" cy="65" r="40" fill="none" stroke="#1d4f9c" stroke-width="10"/><path d="M65 0v30M65 100v30M0 65h30M100 65h30" stroke="#1d4f9c" stroke-width="10"/><circle cx="65" cy="65" r="12" fill="#e2a83b"/></g>`; }).join('')),
  'Tomás on the Ferry.svg': svg(`<rect width="${W}" height="${H}" fill="url(#c)"/><path d="M0 420l200-30 300 20 300-40 400 30v100H0Z" fill="#c9b8a3"/><rect y="480" width="${W}" height="320" fill="#2f6c8f"/><rect x="0" y="600" width="${W}" height="30" fill="#e9e4dc"/><rect x="0" y="630" width="${W}" height="170" fill="#c8c1b6"/>${person(640, 420, 1.6, '#e07a2f', '#c98e66', '#1f1a17')}<path d="M560 330q80-40 160 0" stroke="#1f1a17" stroke-width="0"/>`, sky('c', '#f7c59f', '#fce7d6')),
  'Porto Riverside.svg': svg(`<rect width="${W}" height="${H}" fill="url(#d)"/>${houses(470, ['#e9c46a', '#f4a261', '#e76f51', '#f6e3c5', '#2a9d8f', '#f0b8a4', '#e9a27c', '#cfe0e8'], '#9c3d26')}<rect y="560" width="${W}" height="240" fill="#55708a"/><path d="M80 600c240-200 800-200 1040 0" stroke="#3b3b3b" stroke-width="18" fill="none"/><path d="M80 520h1040" stroke="#3b3b3b" stroke-width="14"/>${person(980, 610, 0.9, '#2f6f9f', '#c98e66', '#1f1a17')}`, sky('d', '#a6c8e0', '#f8efe2')),
  'Gamla Stan.svg': svg(`<rect width="${W}" height="${H}" fill="url(#e)"/>${houses(560, ['#e3a64a', '#c6553b', '#e9c46a', '#7e9c6c', '#d98b5f', '#f0d9a6'], '#3c3c3c')}<rect y="640" width="${W}" height="160" fill="#8d8a86"/><path d="M0 700H${W}M0 750H${W}" stroke="#77736e" stroke-width="6"/><path d="M560 120l40-100 40 100Z" fill="#2c4f4a"/><rect x="570" y="120" width="60" height="240" fill="#c6553b"/>`, sky('e', '#c7dcef', '#eef3f8')),
  'Fika with Maya.svg': svg(`<rect width="${W}" height="${H}" fill="#efe7dc"/><rect x="760" y="60" width="380" height="300" rx="10" fill="#cfe3ee"/><path d="M760 210h380M950 60v300" stroke="#efe7dc" stroke-width="12"/>${person(560, 300, 1.7, '#5b7553', '#f0c8a8', '#e3c27a')}<rect y="540" width="${W}" height="260" fill="#8a5a3c"/><circle cx="420" cy="600" r="70" fill="#f7f3ea"/><circle cx="420" cy="600" r="46" fill="#6b3f22"/><ellipse cx="760" cy="620" rx="110" ry="40" fill="#f7f3ea"/><path d="M700 610q60-50 120 0Z" fill="#d9a35b"/><circle cx="760" cy="590" r="8" fill="#fff"/>`),
  'Archipelago Ferry.svg': svg(`<rect width="${W}" height="${H}" fill="url(#f)"/><path d="M0 430q200-60 400-10t400-20 400 10v60H0Z" fill="#3e6b4f"/><rect y="460" width="${W}" height="340" fill="#2d5f7c"/><path d="M180 520h840l-60 90H260Z" fill="#f4f4f4"/><rect x="380" y="450" width="420" height="70" rx="10" fill="#e8e8e8"/><rect x="560" y="390" width="60" height="70" fill="#c6553b"/>${person(470, 360, 0.8, '#5b7553', '#f0c8a8', '#e3c27a')}${person(700, 355, 0.85, '#2d3a4a', '#e8b994', '#7a5230')}`, sky('f', '#b5d4ea', '#f2f6fa')),
};

const day = 864e5;
const isoAgo = d => { const t = new Date(Date.now() - d * day); t.setHours(11 + (d % 6), 20, 0, 0); const p = n => String(n).padStart(2, '0'); return `${t.getFullYear()}-${p(t.getMonth() + 1)}-${p(t.getDate())}T${p(t.getHours())}:${p(t.getMinutes())}`; };

export const SEED = {
  [LISBON]: [
    ['Alfama Rooftops.svg', 58, { album: ['Lisbon'], place: 'Alfama, Lisbon', rating: 4, liked: true }],
    ['Lunch at Mãe’s.svg', 57, { album: ['Lisbon'], place: 'Campo de Ourique, Lisbon', people: ['Inês Costa', 'Tomás Ferreira'], rating: 5, liked: true, caption: 'Caldeirada, as promised. Do not stir — shake the pot.' }],
    ['Belém Tower.svg', 56, { album: ['Lisbon'], place: 'Belém, Lisbon', rating: 3 }],
    ['Azulejos.svg', 56, { album: ['Lisbon'], place: 'Mouraria, Lisbon', rating: 4 }],
    ['Tomás on the Ferry.svg', 55, { album: ['Lisbon'], place: 'Cacilhas, Lisbon', people: ['Tomás Ferreira'], rating: 4 }],
    ['Porto Riverside.svg', 54, { album: ['Porto'], place: 'Ribeira, Porto', people: ['Tomás Ferreira'], rating: 4, caption: 'Day trip to see Tomás.' }],
  ],
  [STOCKHOLM]: [
    ['Gamla Stan.svg', 19, { album: ['Stockholm'], place: 'Gamla Stan, Stockholm', rating: 4 }],
    ['Fika with Maya.svg', 18, { album: ['Stockholm'], place: 'Södermalm, Stockholm', people: ['Maya Lindqvist'], rating: 5, liked: true }],
    ['Archipelago Ferry.svg', 17, { album: ['Stockholm'], place: 'Djurgården, Stockholm', people: ['Maya Lindqvist', 'Jonas Weber'], rating: 4 }],
  ],
};

const fill = id => (dir, add) => SEED[id].forEach(([name, d, props]) => {
  const t = Date.now() - d * day;
  add(dir, name, { content: SCENES[name], props: { ...props, taken: isoAgo(d) }, created: t, modified: t });
});

vfs.registerFolder({ id: LISBON, name: 'Holiday in Lisbon', parent: 'pictures', fill: fill(LISBON) });
vfs.registerFolder({ id: STOCKHOLM, name: 'Weekend in Stockholm', parent: 'pictures', fill: fill(STOCKHOLM) });
vfs.registerFolder({
  id: ALBUMS, name: 'Albums', parent: 'pictures',
  fill(dir, add) {
    for (const name of ['Lisbon', 'Porto', 'Stockholm', 'Alps', 'Studio']) add(dir, name, { type: 'dir', meta: { query: albumQuery(name) } });
    add(dir, 'Five Stars', { type: 'dir', meta: { query: 'rating>=5' } });
    add(dir, 'Best of Lisbon', { type: 'dir', meta: { query: 'place:Lisbon rating>=4' } });
  },
});
