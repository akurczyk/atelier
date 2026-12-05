// Music catalog: a large, made-up streaming catalog (artists, albums, songs, editorial
// playlists, genres) generated deterministically from fixed seeds, plus generated SVG artwork.
// Every song is a parametric description that lib/synth.js renders live with Web Audio:
// tempo, key, scale, chord progression and instrument layers all derive from the song's
// genre template and its seed, so every song sounds different (and the same on every load).
// The four hand-made albums and twelve songs of the first Music app are part of it.

export const SCALES = {
  major: [0, 2, 4, 5, 7, 9, 11],
  minor: [0, 2, 3, 5, 7, 8, 10],
  dorian: [0, 2, 3, 5, 7, 9, 10],
  lydian: [0, 2, 4, 6, 7, 9, 11],
  mixolydian: [0, 2, 4, 5, 7, 9, 10],
};
const NOTE_NAMES = ['C', 'C♯', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'A♭', 'A', 'B♭', 'B'];

// ---------------------------------------------------------------------------- random helpers
export const strHash = s => { let x = 2166136261; for (let i = 0; i < s.length; i++) { x ^= s.charCodeAt(i); x = Math.imul(x, 16777619); } return x >>> 0; };
export function rng(seed) {
  let a = typeof seed === 'string' ? strHash(seed) : seed >>> 0;
  return () => { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const pick = (r, a) => a[Math.floor(r() * a.length)];
const between = (r, a, b) => a + r() * (b - a);
const int = (r, a, b) => Math.floor(a + r() * (b - a + 1));
const chance = (r, p) => r() < p;
export const slug = s => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/&/g, 'and').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
function hsl2hex(hh, s, l) {
  hh = ((hh % 360) + 360) % 360; s /= 100; l /= 100;
  const k = n => (n + hh / 30) % 12, a = s * Math.min(l, 1 - l);
  const f = n => Math.round(255 * (l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1))))).toString(16).padStart(2, '0');
  return '#' + f(0) + f(8) + f(4);
}

// ---------------------------------------------------------------------------- genres
// Each genre: a hue (artwork & tiles), preferred artwork styles, and a synth template that
// turns a song's random stream into tempo, scale, progression and instrument layers.
const PROGS = {
  major: [[0, 4, 5, 3], [0, 5, 3, 4], [0, 3, 0, 4], [3, 4, 0, 5], [0, 2, 3, 4], [0, 5, 1, 4], [1, 4, 0, 5], [0, 3, 5, 4]],
  minor: [[0, 5, 2, 6], [0, 3, 4, 0], [0, 5, 3, 6], [0, 6, 5, 6], [0, 3, 6, 2], [5, 6, 0, 0], [0, 5, 3, 4]],
  dorian: [[0, 3, 0, 3], [0, 0, 3, 3, 5, 5, 4, 4], [0, 6, 3, 0], [0, 4, 3, 0], [0, 3, 4, 0]],
  lydian: [[0, 1], [0, 1, 0, 4], [0, 1, 5, 4], [0, 4, 1, 0]],
  mixolydian: [[0, 6, 3, 0], [0, 6, 0, 3], [0, 3, 6, 0], [0, 6, 3, 4]],
};
const T = {
  lofi: r => ({ bpm: int(r, 68, 90), scale: pick(r, ['major', 'minor', 'dorian']), swing: between(r, 0.12, 0.18), room: between(r, 0.3, 0.45),
    layers: { keys: { style: 'lofi', level: between(r, 0.8, 1) }, pad: chance(r, 0.5) ? { level: between(r, 0.3, 0.5) } : null, bass: { style: pick(r, ['walk', 'root']), level: 1 },
      drums: { style: 'lofi', level: between(r, 0.7, 0.95) }, bell: chance(r, 0.5) ? { density: between(r, 0.05, 0.08), level: 0.5 } : null, crackle: { level: between(r, 0.6, 1.2) },
      arp: chance(r, 0.3) ? { rate: 2, pattern: pick(r, ['updown', 'random']), wave: 'triangle', level: 0.5, from: 8 } : null } }),
  synthwave: r => ({ bpm: int(r, 100, 122), scale: pick(r, ['minor', 'dorian', 'minor']), swing: 0, room: between(r, 0.35, 0.5),
    layers: { arp: { rate: 1, pattern: pick(r, ['up', 'updown']), wave: pick(r, ['sawtooth', 'square']), level: between(r, 0.55, 0.75) }, pad: { level: between(r, 0.45, 0.6) },
      bass: { style: 'pulse', level: 0.88 }, drums: { style: 'electro', level: between(r, 0.7, 0.8) }, bell: chance(r, 0.3) ? { density: 0.05, level: 0.4 } : null } }),
  ambient: r => ({ bpm: int(r, 54, 68), scale: pick(r, ['lydian', 'major', 'minor']), chordBars: 2, swing: 0, room: between(r, 0.75, 0.85), gain: 1.7,
    layers: { pad: { level: between(r, 0.85, 1) }, bass: { style: 'long', level: 0.6 }, bell: { density: between(r, 0.06, 0.1), level: 0.6 },
      arp: chance(r, 0.4) ? { rate: 4, pattern: 'up', wave: 'sine', level: 0.75, from: 4 } : null, keys: chance(r, 0.4) ? { style: 'soft', level: 0.6 } : null } }),
  beats: r => {
    const stabs = chance(r, 0.6);
    return { bpm: int(r, 88, 104), scale: pick(r, ['mixolydian', 'dorian', 'major']), swing: between(r, 0.1, 0.14), room: between(r, 0.25, 0.35),
      layers: { drums: { style: 'funk', level: 0.95, clap: chance(r, 0.4) }, bass: { style: pick(r, ['walk', 'pulse']), level: 1 },
        keys: stabs ? { style: 'stabs', level: 0.8 } : null, arp: stabs ? null : { rate: 2, pattern: 'random', wave: 'triangle', level: 0.6, from: 4 },
        bell: chance(r, 0.3) ? { density: 0.06, level: 0.45 } : null } };
  },
  house: r => ({ bpm: int(r, 118, 124), scale: pick(r, ['minor', 'dorian']), swing: between(r, 0, 0.05), room: 0.3,
    layers: { drums: { style: 'electro', level: 0.85, clap: chance(r, 0.5) }, bass: { style: 'pulse', level: 0.9 }, keys: { style: 'stabs', level: 0.75 },
      pad: chance(r, 0.4) ? { level: 0.35 } : null } }),
  jazzhop: r => ({ bpm: int(r, 78, 92), scale: pick(r, ['dorian', 'minor', 'major']), swing: between(r, 0.16, 0.2), room: 0.35,
    layers: { keys: { style: 'lofi', level: 1 }, bass: { style: 'walk', level: 1.05 }, drums: { style: 'lofi', level: 0.8 },
      bell: chance(r, 0.4) ? { density: 0.06, level: 0.5 } : null, crackle: chance(r, 0.5) ? { level: 0.7 } : null } }),
  dreampop: r => ({ bpm: int(r, 90, 108), scale: pick(r, ['lydian', 'major']), swing: 0, room: between(r, 0.55, 0.7),
    layers: { pad: { level: 0.7 }, arp: { rate: 2, pattern: 'updown', wave: 'triangle', level: 0.6 }, drums: { style: 'light', level: 0.6 },
      bass: { style: 'root', level: 0.8 }, bell: { density: 0.06, level: 0.5 } } }),
  downtempo: r => ({ bpm: int(r, 76, 92), scale: pick(r, ['minor', 'dorian']), swing: between(r, 0.04, 0.1), room: between(r, 0.45, 0.6),
    layers: { drums: { style: 'halftime', level: 0.85 }, bass: { style: pick(r, ['long', 'root']), level: 0.9 }, keys: { style: pick(r, ['soft', 'lofi']), level: 0.7 },
      pad: { level: 0.5 }, arp: chance(r, 0.4) ? { rate: 4, pattern: 'up', wave: 'sine', level: 0.7, from: 4 } : null } }),
  neoclassical: r => ({ bpm: int(r, 60, 80), scale: pick(r, ['major', 'minor', 'lydian']), chordBars: 2, swing: 0, room: 0.7, gain: 1.6,
    layers: { keys: { style: 'soft', level: 0.8 }, arp: { rate: 2, pattern: 'updown', wave: 'sine', level: 0.8, from: 2 }, pad: { level: 0.5 },
      bell: chance(r, 0.3) ? { density: 0.05, level: 0.45 } : null } }),
  chillwave: r => ({ bpm: int(r, 96, 110), scale: pick(r, ['major', 'lydian', 'mixolydian']), swing: 0, room: 0.5,
    layers: { arp: { rate: 2, pattern: 'up', wave: 'square', level: 0.5 }, pad: { level: 0.6 }, drums: { style: pick(r, ['electro', 'light']), level: 0.6 },
      bass: { style: 'pulse', level: 0.8 }, bell: chance(r, 0.4) ? { density: 0.05, level: 0.45 } : null } }),
  citypop: r => ({ bpm: int(r, 100, 116), scale: pick(r, ['major', 'mixolydian']), swing: between(r, 0.06, 0.1), room: 0.3,
    layers: { drums: { style: 'funk', level: 0.9 }, bass: { style: 'walk', level: 1 }, keys: { style: 'stabs', level: 0.8 }, bell: { density: 0.05, level: 0.45 },
      arp: chance(r, 0.4) ? { rate: 2, pattern: 'random', wave: 'triangle', level: 0.55, from: 4 } : null } }),
  minimal: r => ({ bpm: int(r, 120, 126), scale: pick(r, ['minor', 'dorian']), swing: 0, room: 0.4,
    layers: { drums: { style: 'electro', level: 0.8 }, arp: { rate: 1, pattern: 'random', wave: 'sine', level: 0.7 }, bass: { style: 'pulse', level: 0.9 },
      pad: chance(r, 0.3) ? { level: 0.3 } : null } }),
};
export const GENRES = [
  { key: 'lofi', name: 'Lo-fi', hue: 22, styles: ['mountains', 'blobs', 'arch', 'dots', 'orb'], blurb: 'Dusty keys, lazy drums and the crackle of an old record.' },
  { key: 'synthwave', name: 'Synthwave', hue: 300, styles: ['grid', 'orb', 'mountains', 'stripes'], blurb: 'Night drives, neon arpeggios and a four-on-the-floor heart.' },
  { key: 'ambient', name: 'Ambient', hue: 185, styles: ['waves', 'blobs', 'orb', 'arch'], blurb: 'Slow pads and distant chimes for thinking, reading and drifting off.' },
  { key: 'beats', name: 'Beats', hue: 42, styles: ['rings', 'bauhaus', 'dots', 'stripes'], blurb: 'Funky kits, busy basslines and bright stabs.' },
  { key: 'house', name: 'House', hue: 265, styles: ['stripes', 'bauhaus', 'rings', 'dots'], blurb: 'Four on the floor, offbeat hats and warm chord stabs.' },
  { key: 'jazzhop', name: 'Jazz Hop', hue: 30, styles: ['dots', 'arch', 'bauhaus', 'blobs'], blurb: 'Walking bass and swung drums under smoky electric piano.' },
  { key: 'dreampop', name: 'Dream Pop', hue: 330, styles: ['blobs', 'orb', 'waves', 'arch'], blurb: 'Shimmering arpeggios and soft-focus pads.' },
  { key: 'downtempo', name: 'Downtempo', hue: 215, styles: ['mountains', 'orb', 'waves', 'blobs'], blurb: 'Half-time beats and long, low basslines.' },
  { key: 'neoclassical', name: 'Neo-Classical', hue: 45, styles: ['arch', 'waves', 'orb', 'dots'], blurb: 'Piano arpeggios and quiet strings of sine waves.' },
  { key: 'chillwave', name: 'Chillwave', hue: 165, styles: ['orb', 'grid', 'stripes', 'waves'], blurb: 'Hazy summer synths and gentle grooves.' },
  { key: 'citypop', name: 'City Pop', hue: 350, styles: ['stripes', 'rings', 'bauhaus', 'grid'], blurb: 'Glossy chords and walking bass from a city that never sleeps.' },
  { key: 'minimal', name: 'Minimal', hue: 200, styles: ['bauhaus', 'dots', 'stripes', 'rings'], blurb: 'Hypnotic sine sequences and a steady pulse.' },
].map(g => ({ ...g, id: 'g-' + g.key, colors: [hsl2hex(g.hue, 62, 52), hsl2hex(g.hue + 35, 55, 34), hsl2hex(g.hue - 15, 80, 86)] }));

// ---------------------------------------------------------------------------- the first catalog (hand-made)
const ORIGINAL_ALBUMS = [
  { id: 'paper-lanterns', title: 'Paper Lanterns', artist: 'Mori Kite', year: 2024, genre: 'lofi', colors: ['#f4a47c', '#8a3f74', '#ffd9a8'], art: 'lanterns' },
  { id: 'glass-circuit', title: 'Glass Circuit', artist: 'Neon Atlas', year: 2023, genre: 'synthwave', colors: ['#1d2257', '#d6409f', '#5ee0ff'], art: 'prism' },
  { id: 'low-tide-hours', title: 'Low Tide Hours', artist: 'Halden Sea', year: 2022, genre: 'ambient', colors: ['#0f5e6e', '#bfe3e0', '#f4f1de'], art: 'tide' },
  { id: 'backyard-machines', title: 'Backyard Machines', artist: 'The Tin Orchard', year: 2025, genre: 'beats', colors: ['#f2c14e', '#e4572e', '#2b2d42'], art: 'rings' },
];
const ORIGINAL_TRACKS = [
  { id: 'tea-at-dusk', album: 'paper-lanterns', title: 'Tea at Dusk', bpm: 76, root: 62, scale: 'major', prog: [1, 4, 0, 5], chordBars: 1, bars: 40, swing: 0.16, room: 0.35,
    sound: 'Electric piano, upright bass, brushed beat',
    layers: { keys: { style: 'lofi', level: 1 }, pad: { level: 0.35 }, bass: { style: 'walk', level: 1 }, drums: { style: 'lofi', level: 0.9 }, bell: { density: 0.06, level: 0.5 }, crackle: { level: 1 } } },
  { id: 'window-rain', album: 'paper-lanterns', title: 'Window Rain', bpm: 70, root: 57, scale: 'minor', prog: [0, 5, 2, 6], chordBars: 1, bars: 36, swing: 0.14, room: 0.45,
    sound: 'Soft keys, warm pad, lazy drums',
    layers: { keys: { style: 'lofi', level: 0.9 }, pad: { level: 0.6 }, bass: { style: 'root', level: 0.9 }, drums: { style: 'lofi', level: 0.7 }, bell: { density: 0.08, level: 0.55 }, crackle: { level: 1.2 } } },
  { id: 'slow-bicycle', album: 'paper-lanterns', title: 'Slow Bicycle', bpm: 84, root: 65, scale: 'major', prog: [0, 5, 1, 4], chordBars: 1, bars: 44, swing: 0.15, room: 0.3,
    sound: 'Keys, gentle arpeggio, boom-bap',
    layers: { keys: { style: 'lofi', level: 0.85 }, arp: { rate: 2, pattern: 'updown', wave: 'triangle', level: 0.55, from: 8 }, bass: { style: 'walk', level: 1 }, drums: { style: 'lofi', level: 0.9 }, crackle: { level: 0.8 } } },
  { id: 'prism-run', album: 'glass-circuit', title: 'Prism Run', bpm: 112, root: 64, scale: 'minor', prog: [0, 5, 3, 6], chordBars: 1, bars: 64, swing: 0, room: 0.4,
    sound: 'Sixteenth-note arpeggio, saw pad, electro kit',
    layers: { arp: { rate: 1, pattern: 'updown', wave: 'sawtooth', level: 0.75 }, pad: { level: 0.55 }, bass: { style: 'pulse', level: 0.85 }, drums: { style: 'electro', level: 0.75 } } },
  { id: 'night-transit', album: 'glass-circuit', title: 'Night Transit', bpm: 120, root: 62, scale: 'dorian', prog: [0, 0, 3, 3, 5, 5, 4, 4], chordBars: 1, bars: 72, swing: 0, room: 0.35,
    sound: 'Square arpeggio, pulsing bass, four-on-the-floor',
    layers: { arp: { rate: 1, pattern: 'up', wave: 'square', level: 0.55 }, pad: { level: 0.45 }, bass: { style: 'pulse', level: 0.9 }, drums: { style: 'electro', level: 0.8 }, bell: { density: 0.05, level: 0.4 } } },
  { id: 'signal-bloom', album: 'glass-circuit', title: 'Signal Bloom', bpm: 100, root: 67, scale: 'lydian', prog: [0, 1, 0, 4], chordBars: 1, bars: 52, swing: 0, room: 0.55,
    sound: 'Glassy plucks, wide pad, light kit',
    layers: { arp: { rate: 1, pattern: 'random', wave: 'triangle', level: 0.7 }, pad: { level: 0.7 }, bass: { style: 'root', level: 0.75 }, drums: { style: 'light', level: 0.6 } } },
  { id: 'salt-fog', album: 'low-tide-hours', gain: 1.7, title: 'Salt Fog', bpm: 60, root: 60, scale: 'lydian', prog: [0, 1], chordBars: 2, bars: 32, swing: 0, room: 0.8,
    sound: 'Slow pad, chimes, sub bass',
    layers: { pad: { level: 1 }, bass: { style: 'long', level: 0.7 }, bell: { density: 0.1, level: 0.7 } } },
  { id: 'lighthouse', album: 'low-tide-hours', gain: 1.7, title: 'Lighthouse', bpm: 56, root: 57, scale: 'minor', prog: [0, 5, 3, 4], chordBars: 2, bars: 32, swing: 0, room: 0.85,
    sound: 'Pad, quarter-note arpeggio, bells',
    layers: { pad: { level: 0.95 }, arp: { rate: 4, pattern: 'up', wave: 'sine', level: 0.8, from: 4 }, bass: { style: 'long', level: 0.6 }, bell: { density: 0.07, level: 0.6 } } },
  { id: 'drift', album: 'low-tide-hours', gain: 1.7, title: 'Drift', bpm: 66, root: 63, scale: 'major', prog: [0, 3, 5, 4], chordBars: 2, bars: 36, swing: 0, room: 0.75,
    sound: 'Pad, soft keys, chimes',
    layers: { pad: { level: 0.9 }, keys: { style: 'soft', level: 0.6 }, bass: { style: 'long', level: 0.6 }, bell: { density: 0.08, level: 0.55 } } },
  { id: 'sprinkler', album: 'backyard-machines', title: 'Sprinkler', bpm: 96, root: 55, scale: 'mixolydian', prog: [0, 6, 3, 0], chordBars: 1, bars: 48, swing: 0.12, room: 0.25,
    sound: 'Funk kit, busy bass, key stabs',
    layers: { drums: { style: 'funk', level: 1 }, bass: { style: 'walk', level: 1.05 }, keys: { style: 'stabs', level: 0.8 } } },
  { id: 'hand-clap-garden', album: 'backyard-machines', title: 'Hand Clap Garden', bpm: 104, root: 60, scale: 'dorian', prog: [0, 3, 4, 0], chordBars: 1, bars: 52, swing: 0.1, room: 0.3,
    sound: 'Claps, plucked eighths, round bass',
    layers: { drums: { style: 'funk', level: 0.95, clap: true }, bass: { style: 'pulse', level: 0.9 }, arp: { rate: 2, pattern: 'random', wave: 'triangle', level: 0.6, from: 4 }, pad: { level: 0.3 } } },
  { id: 'porch-light', album: 'backyard-machines', title: 'Porch Light', bpm: 88, root: 58, scale: 'major', prog: [0, 4, 5, 3], chordBars: 1, bars: 44, swing: 0.14, room: 0.35,
    sound: 'Lazy kit, keys, bells',
    layers: { drums: { style: 'lofi', level: 0.95 }, keys: { style: 'lofi', level: 0.85 }, bass: { style: 'root', level: 1 }, bell: { density: 0.07, level: 0.5 } } },
];

// ---------------------------------------------------------------------------- names
const ADJ = ['Velvet', 'Paper', 'Glass', 'Quiet', 'Golden', 'Hollow', 'Silver', 'Neon', 'Amber', 'Distant', 'Electric', 'Soft', 'Wild', 'Pale', 'Hidden', 'Lunar',
  'Northern', 'Slow', 'Bright', 'Faded', 'Tender', 'Static', 'Crystal', 'Endless', 'Little', 'Secret', 'Warm', 'Blue', 'Violet', 'Copper', 'Lucid', 'Gentle',
  'Restless', 'Open', 'Indigo', 'Coral', 'Weightless', 'Wandering', 'Far', 'Sleepy', 'Saffron', 'Cobalt', 'Honey', 'Lilac', 'Rosy', 'Dusty', 'Sunlit', 'Moonlit'];
const NOUN = ['Harbor', 'Lantern', 'Signal', 'Orchard', 'Comet', 'Garden', 'River', 'Window', 'Mirror', 'Satellite', 'Meadow', 'Ocean', 'Tide', 'Echo', 'Cloud',
  'Island', 'Forest', 'Tram', 'Balcony', 'Postcard', 'Engine', 'Radio', 'Horizon', 'Prism', 'Feather', 'Kite', 'Ember', 'Canyon', 'Station', 'Season', 'Polaroid',
  'Ribbon', 'Compass', 'Harvest', 'Valley', 'Bloom', 'Orbit', 'Cassette', 'Monsoon', 'Glacier', 'Lagoon', 'Arcade', 'Boulevard', 'Courtyard', 'Planet', 'Rooftop',
  'Skyline', 'Ferry', 'Dune', 'Pocket', 'Letter', 'Swallow', 'Heron', 'Fox', 'Moth', 'Whale', 'Lemon', 'Bicycle', 'Telescope', 'Paperboat', 'Greenhouse', 'Cinema',
  'Velvet', 'Marble', 'Thunder', 'Pebble', 'Lighthouse', 'Snowfall', 'Wavelength', 'Daydream', 'Afterglow', 'Moonbeam', 'Riverbank', 'Saltwater', 'Wildflower'];
const TIMES = ['Dusk', 'Dawn', 'Midnight', 'Noon', 'Twilight', 'Sunrise', '4 AM', 'Low Tide', 'First Light', 'Golden Hour', 'Sunday', 'Closing Time', 'Daybreak', 'Last Call'];
const VERBS = ['Chasing', 'Counting', 'Folding', 'Waiting for', 'Holding', 'Painting', 'Following', 'Dreaming of', 'Leaving', 'Finding', 'Catching', 'Drawing', 'Calling', 'Missing'];
const PLACES = ['Lisbon', 'Kyoto', 'Marseille', 'Oslo', 'Valparaíso', 'Tbilisi', 'Hanoi', 'Reykjavík', 'Tangier', 'Trieste', 'Montreal', 'Busan', 'Palermo', 'Hobart', 'Galway', 'Cusco'];
const FIRST = ['Mira', 'Otto', 'Juno', 'Ilse', 'Teo', 'Sana', 'Kai', 'Noor', 'Elio', 'Wren', 'Ada', 'Lior', 'Rumi', 'Yuki', 'Odile', 'Bram', 'Cass', 'Nico', 'Fen',
  'Lumi', 'Remy', 'Isla', 'Tove', 'Arlo', 'Selin', 'Hugo', 'Maren', 'Ezra', 'Leni', 'Inez', 'Paz', 'Soren'];
const LAST = ['Vale', 'Halloway', 'Ferrow', 'Quill', 'Marlo', 'Senn', 'Lindqvist', 'Ostrand', 'Brisk', 'Calder', 'Moreau', 'Oyelaran', 'Castell', 'Nyberg', 'Ashby',
  'Kestrel', 'Sorel', 'Varga', 'Achterberg', 'Pell', 'Iversen', 'Okon', 'Rivelle', 'Dunmore', 'Saari', 'Bellweather', 'Fairley', 'Montag'];
const pl = w => (/(s|x|ch|sh)$/i.test(w) ? w + 'es' : /[^aeiou]y$/i.test(w) ? w.slice(0, -1) + 'ies' : w + 's');

const artistName = r => {
  const k = r();
  if (k < 0.3) return pick(r, FIRST) + ' ' + pick(r, LAST);
  if (k < 0.45) return 'The ' + pick(r, ADJ) + ' ' + pl(pick(r, NOUN));
  if (k < 0.65) return pick(r, ADJ) + ' ' + pl(pick(r, NOUN));
  if (k < 0.8) return pick(r, NOUN) + ' ' + pick(r, NOUN);
  if (k < 0.9) return 'The ' + pl(pick(r, NOUN));
  return pick(r, FIRST) + ' & the ' + pl(pick(r, NOUN));
};
const albumTitle = r => {
  const k = r();
  if (k < 0.25) return pick(r, ADJ) + ' ' + pick(r, NOUN);
  if (k < 0.37) return pl(pick(r, NOUN)) + ' of ' + pick(r, PLACES);
  if (k < 0.52) return pick(r, NOUN) + ' ' + pick(r, NOUN);
  if (k < 0.64) return pick(r, TIMES) + ' ' + pl(pick(r, NOUN));
  if (k < 0.68) return 'Songs for ' + pl(pick(r, NOUN));
  if (k < 0.84) return pick(r, ADJ) + ' ' + pl(pick(r, NOUN));
  if (k < 0.88) return 'The ' + pick(r, NOUN) + ' Tapes';
  if (k < 0.94) return pick(r, PLACES);
  return pl(pick(r, NOUN));
};
const trackTitle = r => {
  const k = r();
  if (k < 0.22) return pick(r, ADJ) + ' ' + pick(r, NOUN);
  if (k < 0.34) return pick(r, NOUN) + ' at ' + pick(r, TIMES);
  if (k < 0.46) return pick(r, VERBS) + ' ' + pl(pick(r, NOUN));
  if (k < 0.56) return pick(r, NOUN);
  if (k < 0.63) return 'Into the ' + pick(r, NOUN);
  if (k < 0.71) return pick(r, TIMES) + ' ' + pick(r, NOUN);
  if (k < 0.78) return pick(r, NOUN) + ' & ' + pick(r, NOUN);
  if (k < 0.84) return 'Last ' + pick(r, NOUN);
  if (k < 0.9) return pick(r, ADJ);
  if (k < 0.95) return pick(r, NOUN) + ' (' + pick(r, ['Reprise', 'Interlude', 'Night Version', 'Demo', 'Slow Version']) + ')';
  return pick(r, PLACES) + ' ' + pick(r, TIMES);
};

// ---------------------------------------------------------------------------- generation
const SOUND = {
  keys: { lofi: 'electric piano', soft: 'soft keys', stabs: 'key stabs' },
  arp: { sawtooth: 'saw arpeggio', square: 'square arpeggio', triangle: 'plucked arpeggio', sine: 'glass arpeggio' },
  bass: { walk: 'walking bass', root: 'round bass', pulse: 'pulsing bass', long: 'sub bass' },
  drums: { lofi: 'lazy drums', electro: 'electro kit', funk: 'funk kit', light: 'light kit', halftime: 'half-time beat' },
};
function describe(L) {
  const out = [];
  if (L.keys) out.push(SOUND.keys[L.keys.style]);
  if (L.arp) out.push(SOUND.arp[L.arp.wave]);
  if (L.pad) out.push('warm pad');
  if (L.bass) out.push(SOUND.bass[L.bass.style]);
  if (L.drums) out.push(L.drums.clap ? 'claps' : SOUND.drums[L.drums.style]);
  if (L.bell && out.length < 4) out.push('chimes');
  if (L.crackle && out.length < 4) out.push('vinyl crackle');
  const s = out.slice(0, 4).join(', ');
  return s[0].toUpperCase() + s.slice(1);
}
function finishTrack(t) {
  t.stepDur = 60 / t.bpm / 4;
  t.duration = t.bars * 16 * t.stepDur;
  t.seed = [...t.id].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7);
  t.key = NOTE_NAMES[t.root % 12] + ' ' + t.scale;
  return t;
}

export const ARTISTS = [], ALBUMS = [], TRACKS = [];
const ARTIST_MAP = new Map(), ALBUM_MAP = new Map(), TRACK_MAP = new Map(), GENRE_MAP = new Map(GENRES.map(g => [g.id, g]));
const genreByKey = k => GENRES.find(g => g.key === k);
const usedTitles = new Set(), usedTrackIds = new Set();

function addArtist(name, gk, r) {
  const id = 'ar-' + slug(name);
  const g = genreByKey(gk);
  const a = { id, kind: 'artist', name, genre: g.id, since: int(r, 2008, 2021), pop: r() ** 1.6,
    colors: [hsl2hex(g.hue + between(r, -40, 40), between(r, 40, 70), between(r, 38, 58)), hsl2hex(g.hue + between(r, 60, 160), between(r, 35, 60), between(r, 22, 36)), hsl2hex(g.hue + between(r, -20, 20), 70, 86)],
    albums: [] };
  a.listeners = Math.round(2000 + a.pop * 2400000 + r() * 40000);
  ARTISTS.push(a); ARTIST_MAP.set(id, a);
  return a;
}
function addAlbum(a, o) {
  const al = { kind: 'album', type: 'Album', artist: a.name, artistId: a.id, genre: GENRE_MAP.get(a.genre).name, genreId: a.genre, tracks: [], ...o };
  ALBUMS.push(al); ALBUM_MAP.set(al.id, al); a.albums.push(al.id);
  return al;
}
function addTrack(al, t) {
  t.album = al.id; t.artistId = al.artistId; t.no = al.tracks.length + 1;
  finishTrack(t);
  TRACKS.push(t); TRACK_MAP.set(t.id, t); al.tracks.push(t);
  return t;
}

(function generate() {
  const R = rng('atelier-music-catalog-v1');
  // the originals and their artists
  const origByArtist = {};
  for (const o of ORIGINAL_ALBUMS) {
    const a = addArtist(o.artist, o.genre, rng(o.artist));
    a.pop = Math.max(a.pop, 0.55); a.listeners = Math.round(1200000 + R() * 900000);
    origByArtist[a.id] = a;
    const al = addAlbum(a, { id: o.id, title: o.title, year: o.year, released: o.year + '-0' + int(R, 1, 9) + '-1' + int(R, 0, 9), colors: o.colors, art: o.art, type: 'EP' });
    usedTitles.add(o.title);
    for (const t of ORIGINAL_TRACKS.filter(x => x.album === o.id)) { usedTrackIds.add(t.id); addTrack(al, { ...t, plays: Math.round(300000 + R() * 4000000) }); }
  }
  const names = new Set(ARTISTS.map(a => a.name));
  // 56 more artists, a few per genre
  const artists = [...Object.values(origByArtist)];
  for (let i = 0; i < 56; i++) {
    const g = GENRES[i % GENRES.length];
    let name; do name = artistName(R); while (names.has(name));
    names.add(name);
    artists.push(addArtist(name, g.key, rng(name)));
  }
  // albums: 1–3 per artist (the original artists get one or two more)
  for (const a of artists) {
    const g = GENRE_MAP.get(a.genre);
    const orig = !!origByArtist[a.id];
    const n = orig ? int(R, 1, 2) : R() < 0.35 ? 1 : R() < 0.7 ? 2 : 3;
    let year = a.since;
    for (let k = 0; k < n; k++) {
      year = Math.min(2026, year + int(R, 1, 4));
      if (k === n - 1 && R() < 0.28) year = 2026;
      let title, tries = 0; do title = albumTitle(rng(`${a.name}:${k}:${tries++}`)); while (usedTitles.has(title));
      usedTitles.add(title);
      const ar = rng(a.id + title);
      const hue = g.hue + between(ar, -50, 50);
      const colors = [hsl2hex(hue, between(ar, 45, 80), between(ar, 40, 62)), hsl2hex(hue + pick(ar, [40, 150, 180, 210, -60]), between(ar, 35, 70), between(ar, 20, 40)), hsl2hex(hue + between(ar, -30, 30), between(ar, 60, 90), between(ar, 80, 92))];
      const month = year === 2026 ? int(R, 1, 11) : int(R, 1, 12);
      const al = addAlbum(a, { id: 'al-' + slug(title), title, year, released: `${year}-${String(month).padStart(2, '0')}-${String(int(R, 1, 28)).padStart(2, '0')}`, colors, art: pick(ar, g.styles) });
      const count = int(R, 8, 12);
      const tpl = T[g.key];
      for (let i = 0; i < count; i++) {
        let title2, id;
        do { title2 = trackTitle(R); id = slug(title2) + '-' + slug(a.name).slice(0, 10); } while (usedTrackIds.has(id));
        usedTrackIds.add(id);
        const tr = rng(id);
        const p = tpl(tr);
        const layers = Object.fromEntries(Object.entries(p.layers).filter(([, v]) => v));
        const scale = p.scale;
        const bars = Math.max(24, Math.round((between(tr, 140, 225) * p.bpm) / 240 / 4) * 4);
        addTrack(al, { id, title: title2, bpm: p.bpm, root: int(tr, 55, 67), scale, prog: pick(tr, PROGS[scale]), chordBars: p.chordBars || (p.bpm > 110 && chance(tr, 0.3) ? 2 : 1),
          bars, swing: +p.swing.toFixed(3), room: +p.room.toFixed(2), gain: p.gain, layers, sound: describe(layers),
          plays: Math.round((a.pop * 6000000 + 20000) * (i < 3 ? 1.5 : 1) * between(tr, 0.1, 1.2)) });
      }
    }
  }
  for (const a of ARTISTS) a.albums.sort((x, y) => ALBUM_MAP.get(y).released.localeCompare(ALBUM_MAP.get(x).released));
})();

// ---------------------------------------------------------------------------- editorial playlists
const EDITORIAL = [
  ['Rainy Day Keys', ['lofi', 'jazzhop', 'neoclassical'], 'Soft piano and slow beats for grey afternoons.'],
  ['Neon Nights', ['synthwave', 'chillwave'], 'Chrome, rain and a city full of lights.'],
  ['Deep Work', ['ambient', 'minimal', 'neoclassical'], 'Nothing loud, nothing sudden. Just focus.'],
  ['Sunday Morning', ['citypop', 'dreampop', 'jazzhop'], 'Coffee, open windows, nowhere to be.'],
  ['Night Drive', ['synthwave', 'minimal', 'downtempo'], 'Empty roads and long straight lines.'],
  ['Slow Mornings', ['ambient', 'neoclassical', 'dreampop'], 'Ease into the day.'],
  ['Kitchen Groove', ['beats', 'citypop', 'house'], 'Cook something. Dance a little.'],
  ['Late Night Study', ['lofi', 'jazzhop', 'downtempo'], 'Beats to finish the chapter to.'],
  ['Floating', ['ambient', 'dreampop'], 'Weightless pads and gentle chimes.'],
  ['Warehouse Hours', ['house', 'minimal'], 'Steady kicks until the sun comes up.'],
  ['Golden Hour', ['chillwave', 'citypop', 'dreampop'], 'Warm light, long shadows.'],
  ['Piano & Rain', ['neoclassical'], 'Quiet keys and quieter thoughts.'],
  ['Basement Beats', ['beats', 'jazzhop'], 'Dusty breaks and busy basslines.'],
  ['Coastal Drive', ['chillwave', 'citypop'], 'Windows down, sea on the left.'],
  ['Low Light', ['downtempo', 'ambient'], 'Music for dimmed rooms.'],
  ['Run Club', ['house', 'synthwave', 'minimal'], 'Fast enough to keep you going.'],
];
export const PLAYLISTS = [
  { id: 'deep-focus', title: 'Deep Focus', desc: 'Calm, steady, wordless.', colors: ['#3d5afe', '#00bfa5', '#e0f7fa'], tracks: ['signal-bloom', 'salt-fog', 'window-rain', 'night-transit', 'drift'] },
  { id: 'evening-wind-down', title: 'Evening Wind-down', desc: 'Lights low, volume lower.', colors: ['#ff8a65', '#5e35b1', '#ffe0b2'], tracks: ['tea-at-dusk', 'lighthouse', 'porch-light', 'slow-bicycle', 'prism-run'] },
];
function pickTracks(seed, genreKeys, n, filter = () => true) {
  const r = rng(seed);
  const pool = TRACKS.filter(t => genreKeys.includes(GENRE_MAP.get(ALBUM_MAP.get(t.album).genreId).key) && filter(t));
  const weighted = pool.map(t => [t, Math.log10(t.plays + 10) * (0.4 + r())]).sort((a, b) => b[1] - a[1]);
  const out = [], perArtist = {};
  for (const [t] of weighted) {
    if ((perArtist[t.artistId] = (perArtist[t.artistId] || 0) + 1) > 3) continue;
    out.push(t.id);
    if (out.length >= n) break;
  }
  return out;
}
for (const [title, gks, desc] of EDITORIAL) {
  const g = genreByKey(gks[0]), r = rng(title);
  const hue = g.hue + between(r, -30, 30);
  PLAYLISTS.push({ id: 'pl-' + slug(title), title, desc, genres: gks.map(k => 'g-' + k), colors: [hsl2hex(hue, 70, 55), hsl2hex(hue + 40, 60, 28), hsl2hex(hue, 80, 88)], tracks: pickTracks(title, gks, int(r, 18, 26)), cover: 'text' });
}
for (const g of GENRES) {
  PLAYLISTS.push({ id: 'pl-' + g.key + '-essentials', title: g.name + ' Essentials', desc: `The songs that define ${g.name}.`, genres: [g.id], colors: g.colors,
    tracks: pickTracks(g.key + 'ess', [g.key], 20), cover: 'text' });
}
const PLAYLIST_MAP = new Map(PLAYLISTS.map(p => [p.id, p]));
for (const p of PLAYLISTS) { p.kind = 'playlist'; p.owner = 'Atelier Music'; }

// ---------------------------------------------------------------------------- lookups
export const trackById = id => TRACK_MAP.get(id);
export const albumById = id => ALBUM_MAP.get(id);
export const artistById = id => ARTIST_MAP.get(id);
export const genreById = id => GENRE_MAP.get(id);
export const playlistById = id => PLAYLIST_MAP.get(id);
export const artistOf = t => ARTIST_MAP.get(t.artistId);
export const genreOfTrack = t => GENRE_MAP.get(ALBUM_MAP.get(t.album).genreId);
export const topTracksOfArtist = (id, n = 10) => TRACKS.filter(t => t.artistId === id).sort((a, b) => b.plays - a.plays).slice(0, n);
export const topTracksOfGenre = (id, n = 10) => {
  const out = [], seen = {};
  for (const t of TRACKS.filter(t => ALBUM_MAP.get(t.album).genreId === id).sort((a, b) => b.plays - a.plays)) {
    if ((seen[t.artistId] = (seen[t.artistId] || 0) + 1) > 2) continue;
    out.push(t); if (out.length >= n) break;
  }
  return out;
};
export const fmtTime = s => { s = Math.max(0, Math.floor(s + 1e-6)); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); };
export const fmtCount = n => n >= 1e6 ? (n / 1e6).toFixed(1).replace(/\.0$/, '') + 'M' : n >= 1e3 ? Math.round(n / 1e3) + 'K' : String(n);

// Other modules (the user library) resolve their own ids: liked songs, user playlists, mixes.
const resolvers = [];
export const addResolver = fn => resolvers.push(fn);

/** Anything playable or showable, by id: { id, kind, title, sub, colors, tracks?: [track], … } */
export function collection(id) {
  if (!id) return null;
  const a = ALBUM_MAP.get(id);
  if (a) return { ...a, kind: 'album' };
  const p = PLAYLIST_MAP.get(id);
  if (p) return { ...p, artist: p.owner, tracks: p.tracks.map(trackById).filter(Boolean) };
  const ar = ARTIST_MAP.get(id);
  if (ar) return { ...ar, title: ar.name, tracks: topTracksOfArtist(id, 10) };
  const g = GENRE_MAP.get(id);
  if (g) return { ...g, kind: 'genre', title: g.name, tracks: topTracksOfGenre(id, 20) };
  for (const fn of resolvers) { const c = fn(id); if (c) return c; }
  return null;
}

// ---------------------------------------------------------------------------- search
const norm = s => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
const score = (text, q, words) => {
  const t = norm(text);
  if (t === q) return 100;
  if (t.startsWith(q)) return 80;
  if (t.split(/[^a-z0-9]+/).some(w => w.startsWith(q))) return 60;
  if (t.includes(q)) return 40;
  if (words.length > 1 && words.every(w => t.includes(w))) return 30;
  return 0;
};
export function search(query) {
  const q = norm(query.trim());
  if (!q) return null;
  const words = q.split(/\s+/);
  const rank = (items, fn) => items.map(x => [x, fn(x)]).filter(([, s]) => s > 0).sort((a, b) => b[1] - a[1]).map(([x]) => x);
  const artists = rank(ARTISTS, a => { const s = score(a.name, q, words); return s ? s * 1.2 + a.pop * 10 : score(GENRE_MAP.get(a.genre).name, q, words) ? 8 + a.pop : 0; });
  const albums = rank(ALBUMS, al => score(al.title, q, words) * 1.1 + (score(al.artist, q, words) ? 30 : 0) + (score(al.genre, q, words) ? 6 : 0));
  const tracks = rank(TRACKS, t => {
    const s = score(t.title, q, words) * 1.2 + (score(ARTIST_MAP.get(t.artistId).name, q, words) ? 35 : 0) + (score(ALBUM_MAP.get(t.album).title, q, words) ? 15 : 0);
    return s ? s + Math.log10(t.plays + 1) * 2 : 0;
  });
  const playlists = rank(PLAYLISTS, p => score(p.title, q, words) * 1.1 + (score(p.desc || '', q, words) ? 10 : 0) + ((p.genres || []).some(g => score(GENRE_MAP.get(g).name, q, words)) ? 20 : 0));
  const genres = rank(GENRES, g => score(g.name, q, words));
  return { artists, albums, tracks, playlists, genres };
}

// ---------------------------------------------------------------------------- artwork (SVG)
const svgURL = s => 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(s);
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const wrap = (defs, body) => svgURL(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 300 300" width="300" height="300"><defs>${defs}</defs>${body}</svg>`);
const artCache = new Map();
const gradDefs = (c1, c2, c3) => `<linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${c1}"/><stop offset="1" stop-color="${c2}"/></linearGradient>
  <radialGradient id="glow"><stop offset="0" stop-color="${c3}" stop-opacity=".95"/><stop offset=".45" stop-color="${c3}" stop-opacity=".35"/><stop offset="1" stop-color="${c3}" stop-opacity="0"/></radialGradient>`;

function coverBody(style, [c1, c2, c3], r) {
  let b = '', defs = '';
  const bg = `<rect width="300" height="300" fill="url(#g)"/>`;
  switch (style) {
    case 'lanterns':
      b += bg + `<path d="M0 230 Q75 205 150 225 T300 215 V300 H0Z" fill="#000" opacity=".18"/>`;
      [[78, 110, 34], [168, 78, 26], [226, 150, 40], [120, 176, 22]].forEach(([x, y, rr]) => {
        b += `<line x1="${x}" y1="0" x2="${x}" y2="${y - rr}" stroke="${c3}" stroke-opacity=".5" stroke-width="1.2"/><circle cx="${x}" cy="${y}" r="${rr * 2.2}" fill="url(#glow)"/>`;
        b += `<ellipse cx="${x}" cy="${y}" rx="${rr * 0.8}" ry="${rr}" fill="${c3}" opacity=".9"/><path d="M${x - rr * 0.8} ${y} h${rr * 1.6}" stroke="${c2}" stroke-opacity=".25" stroke-width="2"/>`;
      });
      break;
    case 'prism':
      b += bg;
      for (let i = 0; i <= 12; i++) b += `<path d="M${i * 25} 300 L150 190" stroke="${c3}" stroke-opacity=".22"/>`;
      for (let i = 0; i < 6; i++) { const y = 200 + i * i * 3.4; b += `<path d="M0 ${y} H300" stroke="${c3}" stroke-opacity="${0.12 + i * 0.04}"/>`; }
      b += `<circle cx="150" cy="128" r="74" fill="url(#glow)" opacity=".8"/><path d="M150 60 L212 168 H88 Z" fill="none" stroke="#fff" stroke-width="3" stroke-linejoin="round" opacity=".9"/><path d="M20 128 L130 118" stroke="#fff" stroke-width="2.5" opacity=".8"/>`;
      ['#ff5f6d', '#ffc371', '#7cf29c', '#5ee0ff', '#a78bfa'].forEach((c, i) => { b += `<path d="M176 122 L300 ${96 + i * 14}" stroke="${c}" stroke-width="4" opacity=".85"/>`; });
      break;
    case 'tide':
      b += bg + `<circle cx="206" cy="92" r="34" fill="${c3}" opacity=".92"/><circle cx="206" cy="92" r="70" fill="url(#glow)" opacity=".5"/>`;
      for (let i = 0; i < 9; i++) {
        const y = 160 + i * 16, amp = 4 + i * 0.6;
        let d = `M0 ${y}`;
        for (let x = 0; x <= 300; x += 25) d += ` Q${x + 12.5} ${y + (x / 25 % 2 ? amp : -amp)} ${x + 25} ${y}`;
        b += `<path d="${d}" fill="none" stroke="${c3}" stroke-opacity="${0.55 - i * 0.04}" stroke-width="1.6"/>`;
      }
      break;
    case 'rings': {
      const cx = 60 + r() * 120, cy = 120 + r() * 120;
      b += `<rect width="300" height="300" fill="${c1}"/>`;
      for (let i = 9; i > 0; i--) b += `<circle cx="${cx}" cy="${cy}" r="${i * 22}" fill="${i % 2 ? c2 : c1}"/>`;
      b += `<circle cx="${cx}" cy="${cy}" r="10" fill="${c3}"/>`;
      for (let i = 0; i < 26; i++) b += `<circle cx="${180 + r() * 110}" cy="${12 + r() * 110}" r="${2 + r() * 5}" fill="${c3}" opacity="${0.5 + r() * 0.5}"/>`;
      break;
    }
    case 'orb': {
      const x = 90 + r() * 120, y = 80 + r() * 120, rr = 50 + r() * 45;
      b += bg + `<circle cx="${x}" cy="${y}" r="${rr * 2}" fill="url(#glow)" opacity=".55"/><circle cx="${x}" cy="${y}" r="${rr}" fill="${c3}" opacity=".92"/>`;
      b += `<circle cx="${x - rr * 0.3}" cy="${y - rr * 0.3}" r="${rr * 0.55}" fill="#fff" opacity=".18"/>`;
      for (let i = 0; i < 7; i++) b += `<path d="M0 ${y + rr * 0.3 + i * 9} H300" stroke="${c1}" stroke-width="${2 + i * 0.6}" opacity=".85"/>`;
      break;
    }
    case 'stripes': {
      const ang = pick(r, [0, 45, -30, 90, 15]), n = int(r, 5, 9), w = 420 / n;
      b += `<rect width="300" height="300" fill="${c2}"/><g transform="rotate(${ang} 150 150)">`;
      for (let i = 0; i < n; i++) b += `<rect x="-60" y="${-60 + i * w}" width="420" height="${w * (0.35 + r() * 0.5)}" fill="${i % 3 === 0 ? c3 : c1}" opacity="${0.6 + r() * 0.4}"/>`;
      b += `</g>`;
      break;
    }
    case 'bauhaus': {
      const pal = [c1, c2, c3, '#1d1d24', '#f4efe6'];
      for (let gy = 0; gy < 3; gy++) for (let gx = 0; gx < 3; gx++) {
        const x = gx * 100, y = gy * 100, bgc = pick(r, pal); let fg = pick(r, pal); if (fg === bgc) fg = pal[(pal.indexOf(bgc) + 2) % pal.length];
        b += `<rect x="${x}" y="${y}" width="100" height="100" fill="${bgc}"/>`;
        const k = int(r, 0, 4), rot = int(r, 0, 3) * 90;
        const shape = [`<path d="M0 0 A100 100 0 0 1 100 100 L0 100Z" fill="${fg}"/>`, `<circle cx="50" cy="50" r="38" fill="${fg}"/>`, `<path d="M0 100 A50 50 0 0 1 100 100Z" fill="${fg}"/>`, `<path d="M0 0 L100 100 L0 100Z" fill="${fg}"/>`, ''][k];
        if (shape) b += `<g transform="translate(${x} ${y}) rotate(${rot} 50 50)">${shape}</g>`;
      }
      break;
    }
    case 'waves': {
      b += `<rect width="300" height="300" fill="url(#g)"/>`;
      const n = 6;
      for (let i = 0; i < n; i++) {
        const y0 = 90 + i * 38, amp = 10 + r() * 18, ph = r() * 6, f = 1 + r() * 1.5;
        let d = `M0 ${y0}`;
        for (let x = 0; x <= 300; x += 10) d += ` L${x} ${(y0 + Math.sin(x / 300 * Math.PI * 2 * f + ph) * amp).toFixed(1)}`;
        d += ` L300 300 L0 300Z`;
        b += `<path d="${d}" fill="${i % 2 ? c3 : c1}" opacity="${0.18 + i * 0.1}"/>`;
      }
      break;
    }
    case 'mountains': {
      b += bg + `<circle cx="${80 + r() * 140}" cy="${70 + r() * 50}" r="${26 + r() * 22}" fill="${c3}" opacity=".95"/>`;
      for (let i = 0; i < 4; i++) {
        let d = `M0 300 L0 ${150 + i * 30}`;
        for (let x = 0; x <= 300; x += 30 + r() * 40) d += ` L${x.toFixed(0)} ${(130 + i * 34 - r() * 50).toFixed(0)}`;
        d += ` L300 ${150 + i * 30} L300 300Z`;
        b += `<path d="${d}" fill="#0b0b14" opacity="${0.18 + i * 0.16}"/>`;
      }
      break;
    }
    case 'blobs':
      defs += `<filter id="bl" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="34"/></filter>`;
      b += `<rect width="300" height="300" fill="${c2}"/><g filter="url(#bl)">`;
      for (let i = 0; i < 5; i++) b += `<circle cx="${r() * 300}" cy="${r() * 300}" r="${60 + r() * 70}" fill="${[c1, c3, c1, '#fff', c3][i]}" opacity="${0.6 + r() * 0.4}"/>`;
      b += `</g>`;
      break;
    case 'arch': {
      const cx = 150, cy = 230 + r() * 40;
      b += `<rect width="300" height="300" fill="${c3}"/>`;
      [c1, c2, c3, c1, c2].forEach((c, i) => { const rr = 150 - i * 28; b += `<path d="M${cx - rr} ${cy} A${rr} ${rr} 0 0 1 ${cx + rr} ${cy} V300 H${cx - rr}Z" fill="${c}"/>`; });
      b += `<rect y="${cy}" width="300" height="300" fill="${c2}"/>`;
      break;
    }
    case 'dots': {
      const cx = r() * 300, cy = r() * 300;
      b += `<rect width="300" height="300" fill="${c2}"/>`;
      for (let y = 10; y < 300; y += 20) for (let x = 10; x < 300; x += 20) {
        const d = Math.hypot(x - cx, y - cy), rr = Math.max(0.6, 9 - d / 32);
        b += `<circle cx="${x}" cy="${y}" r="${rr.toFixed(1)}" fill="${c3}"/>`;
      }
      break;
    }
    default: // grid (synth horizon)
      b += bg;
      for (let i = 0; i <= 14; i++) b += `<path d="M${i * 300 / 14 * 2 - 150} 300 L150 170" stroke="${c3}" stroke-opacity=".35"/>`;
      for (let i = 0; i < 7; i++) { const y = 175 + i * i * 2.8; b += `<path d="M0 ${y} H300" stroke="${c3}" stroke-opacity="${0.2 + i * 0.08}"/>`; }
      b += `<rect y="0" width="300" height="172" fill="url(#g)"/><circle cx="150" cy="150" r="70" fill="${c3}"/>`;
      for (let i = 0; i < 5; i++) b += `<rect x="70" y="${152 + i * 10 - i * i}" width="160" height="${2 + i * 1.4}" fill="${c1}"/>`;
      b += `<path d="M0 172 H300" stroke="${c3}" stroke-width="2"/>`;
  }
  return [defs, b];
}

/** Album cover, playlist cover, artist portrait or genre picture for any catalog id. */
export function artwork(id) {
  if (artCache.has(id)) return artCache.get(id);
  let url = null;
  const al = ALBUM_MAP.get(id);
  if (al) {
    const [defs, body] = coverBody(al.art, al.colors, rng(id));
    url = wrap(gradDefs(...al.colors) + defs, body);
  } else if (PLAYLIST_MAP.has(id)) {
    const p = PLAYLIST_MAP.get(id);
    url = p.cover === 'text' ? textCover(p.title, p.colors, id, p.genres?.[0]?.slice(2)) : vinylCover(p.colors);
  } else if (ARTIST_MAP.has(id)) {
    url = artistPortrait(ARTIST_MAP.get(id));
  } else if (GENRE_MAP.has(id)) {
    const g = GENRE_MAP.get(id);
    url = textCover(g.name, g.colors, id);
  }
  if (url) artCache.set(id, url);
  return url;
}
export function vinylCover([c1, c2, c3]) {
  let b = `<rect width="300" height="300" fill="url(#g)"/><circle cx="150" cy="150" r="104" fill="#111" opacity=".82"/>`;
  for (let i = 0; i < 7; i++) b += `<circle cx="150" cy="150" r="${44 + i * 9}" fill="none" stroke="#fff" stroke-opacity=".08"/>`;
  b += `<circle cx="150" cy="150" r="34" fill="${c3}"/><circle cx="150" cy="150" r="34" fill="url(#g)" opacity=".55"/><circle cx="150" cy="150" r="4" fill="#111"/>`;
  b += `<path d="M86 96 A88 88 0 0 1 150 66" fill="none" stroke="#fff" stroke-opacity=".28" stroke-width="5" stroke-linecap="round"/>`;
  return wrap(gradDefs(c1, c2, c3), b);
}
/** Editorial cover: a gradient, a soft shape and the title set in type. */
export function textCover(title, [c1, c2, c3], seed, mark = '') {
  const r = rng(seed + 'tc');
  const words = title.split(' ');
  const lines = [];
  for (const w of words) { const last = lines[lines.length - 1]; if (last && (last + ' ' + w).length <= 11) lines[lines.length - 1] = last + ' ' + w; else lines.push(w); }
  const fs = lines.some(l => l.length > 9) ? 34 : 40;
  let b = `<rect width="300" height="300" fill="url(#g)"/>`;
  b += `<circle cx="${200 + r() * 80}" cy="${40 + r() * 60}" r="${70 + r() * 50}" fill="${c3}" opacity=".35"/><circle cx="${30 + r() * 60}" cy="${120 + r() * 60}" r="${40 + r() * 30}" fill="${c1}" opacity=".6"/>`;
  b += `<text x="22" y="${282 - (lines.length - 1) * (fs + 2)}" fill="#fff" font-family="-apple-system, 'SF Pro Display', Inter, Helvetica, Arial, sans-serif" font-weight="800" font-size="${fs}" letter-spacing="-1">`;
  lines.forEach((l, i) => { b += `<tspan x="22" dy="${i ? fs + 2 : 0}">${esc(l)}</tspan>`; });
  b += `</text>`;
  if (mark) b += `<text x="22" y="34" fill="#fff" fill-opacity=".8" font-family="-apple-system, Inter, Helvetica, Arial, sans-serif" font-weight="700" font-size="13" letter-spacing="1.5">♪ ATELIER</text>`;
  return wrap(gradDefs(c1, c2, c3), b);
}
function artistPortrait(a) {
  const r = rng(a.id + 'face'), [c1, c2, c3] = a.colors;
  const defs = gradDefs(c1, c2, c3) + `<filter id="bl" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="22"/></filter>
    <linearGradient id="sk" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${c3}"/><stop offset="1" stop-color="${c1}"/></linearGradient>`;
  let b = `<rect width="300" height="300" fill="url(#g)"/><g filter="url(#bl)"><circle cx="${r() * 300}" cy="${r() * 120}" r="90" fill="${c3}" opacity=".6"/><circle cx="${r() * 300}" cy="${200 + r() * 100}" r="80" fill="${c2}" opacity=".7"/></g>`;
  const hx = 150 + (r() - 0.5) * 30, hy = 128 + (r() - 0.5) * 20, hr = 50 + r() * 10;
  b += `<path d="M${hx - 110} 320 C${hx - 100} ${hy + 80} ${hx + 100} ${hy + 80} ${hx + 110} 320Z" fill="url(#sk)" opacity=".9"/>`;
  b += `<circle cx="${hx}" cy="${hy}" r="${hr}" fill="url(#sk)" opacity=".95"/>`;
  b += `<path d="M${hx - hr - 4} ${hy - 4} A${hr + 4} ${hr + 4} 0 0 1 ${hx + hr + 4} ${hy - 4} Q${hx + 10} ${hy - hr * 0.5} ${hx - hr - 4} ${hy - 4}Z" fill="${c2}" opacity="${0.5 + r() * 0.4}"/>`;
  return wrap(defs, b);
}
/** Liked Songs: a violet gradient with a heart. */
export function likedCover() {
  if (artCache.has('liked')) return artCache.get('liked');
  const url = wrap(gradDefs('#5b3cf5', '#b39ddb', '#ffffff'), `<rect width="300" height="300" fill="url(#g)"/><path d="M150 214 C80 168 70 132 82 112 C96 88 130 88 150 116 C170 88 204 88 218 112 C230 132 220 168 150 214Z" fill="#fff"/>`);
  artCache.set('liked', url);
  return url;
}
/** A user playlist: a 2×2 mosaic of its first albums (or a single cover / an empty note). */
export function mosaicCover(albumIds, seed = '') {
  const ids = [...new Set(albumIds)].slice(0, 4);
  const key = 'mosaic:' + (ids.join('|') || seed);
  if (artCache.has(key)) return artCache.get(key);
  let url;
  if (ids.length === 0) {
    url = wrap(gradDefs('#8e8e99', '#4a4a55', '#d6d6de'), `<rect width="300" height="300" fill="url(#g)"/><g transform="translate(96 92) scale(4.5)" fill="none" stroke="#fff" stroke-opacity=".85" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/></g>`);
  } else if (ids.length < 4) url = artwork(ids[0]);
  else url = wrap('', ids.map((id, i) => `<image href="${esc(artwork(id))}" x="${(i % 2) * 150}" y="${Math.floor(i / 2) * 150}" width="150" height="150"/>`).join(''));
  artCache.set(key, url);
  return url;
}

export const NEW_RELEASES = ALBUMS.filter(a => a.year >= 2026).sort((a, b) => b.released.localeCompare(a.released));

// ---------------------------------------------------------------------------- links
export const MUSIC_HOST = 'https://music.atelier.example';
export const trackURL = t => `${MUSIC_HOST}/track/${t.id}`;
/** A shared music link → { track } | { col } (album, artist or playlist id), or null. */
export function parseMusicURL(url) {
  const m = /^https?:\/\/music\.atelier\.example\/(track|album|artist|playlist)\/([^/?#]+)/i.exec(String(url || ''));
  if (!m) return null;
  const id = decodeURIComponent(m[2]);
  if (m[1] === 'track') return trackById(id) ? { track: id } : null;
  return collection(id) ? { col: id } : null;
}
export const collectionURL = (id, kind = 'playlist') => `${MUSIC_HOST}/${kind}/${encodeURIComponent(id)}`;

// ---------------------------------------------------------------------------- radio
/** Songs that sound like `seed`: same genre first, close tempo, same key or scale, a little
 *  of the same artist. Deterministic per seed; `exclude` ids are skipped. */
export function similarTracks(seed, n = 12, exclude = new Set(), salt = 0) {
  const g = genreOfTrack(seed)?.id;
  const r = rng(seed.id + ':radio:' + salt);
  const scored = [];
  for (const t of TRACKS) {
    if (t.id === seed.id || exclude.has(t.id)) continue;
    let s = 0;
    if (genreOfTrack(t)?.id === g) s += 3;
    s += Math.max(0, 2 - Math.abs(t.bpm - seed.bpm) / 8);
    if (t.scale === seed.scale) s += 0.6;
    if (t.root % 12 === seed.root % 12) s += 0.6;
    if (t.artistId === seed.artistId) s += 0.8;
    s += Math.log10(t.plays + 10) * 0.15 + r() * 1.6;
    scored.push([t, s]);
  }
  scored.sort((a, b) => b[1] - a[1]);
  const out = [], per = {};
  for (const [t] of scored) { if ((per[t.artistId] = (per[t.artistId] || 0) + 1) > 2) continue; out.push(t.id); if (out.length >= n) break; }
  return out;
}

// ---------------------------------------------------------------------------- lyrics
// Every song gets made-up, deterministic lyrics: verses and a chorus built from its title,
// timed to its bars (a line every two bars after a four-bar intro, instrumental gaps marked ♪).
const L_OPEN = ['I left the light on', 'We drove past midnight', 'You said it softly', 'The radio was humming', 'Streetlights in the rain', 'Counting all the windows', 'Paper boats on water', 'The kettle started singing', 'Your coat still on the chair', 'Static on the line'];
const L_MID = ['and the city held its breath', 'like a postcard from the sea', 'while the trains went slowly by', 'and nobody said a word', 'in a language made of blue', 'till the morning found us here', 'with the windows open wide', 'like we had all the time', 'under neon, under stars', 'and the river kept on turning'];
const L_TURN = ['Maybe this is where we stay', 'Hold on, hold on', 'Don’t let the colour fade', 'All the roads lead back to you', 'Turn it up, turn it low', 'We were never far away', 'Say it one more time', 'Every echo knows your name'];
export function lyricsFor(t) {
  if (!t) return [];
  const r = rng(t.id + ':lyrics');
  const words = t.title.replace(/[()]/g, '').trim();
  const pickL = a => a[Math.floor(r() * a.length)];
  const verse = () => [`${pickL(L_OPEN)} ${pickL(L_MID)}`, `${pickL(L_OPEN)}`, `${pickL(L_MID).replace(/^and /, '')}`, `${pickL(L_TURN)}`];
  const chorus = [`Oh, ${words.toLowerCase()}`, pickL(L_TURN), `${words}, ${pickL(L_MID)}`, pickL(L_TURN)];
  const parts = [verse(), chorus, ['♪'], verse(), chorus, chorus.slice(0, 2), ['♪']];
  const lines = parts.flat();
  const bar = t.stepDur * 16, step = bar * 2, start = bar * 4;
  const out = [];
  let at = start;
  for (const text of lines) {
    if (at >= t.duration - bar) break;
    out.push({ t: +at.toFixed(2), text });
    at += text === '♪' ? step * 2 : step;
  }
  return out;
}
