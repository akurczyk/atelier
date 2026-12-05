// Watch — the catalog, the generative "footage" and the soundtrack.
// Nothing is streamed: every video is a procedural scene drawn on a <canvas> as a pure function
// of (time, palette, seed), so seeking, thumbnails and replays are exact. The soundtrack is a
// soft Web Audio pad (+ plucks, rain/surf noise or a soft kick, depending on the scene).
// All channels, people, numbers and comments are made up.
import { load, save } from '../../core/storage.js';

const TAU = Math.PI * 2;
export function rng(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const hash = (a, b = 0, c = 0) => {
  let x = Math.imul(a ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul((b + 0x632be5ab) | 0, 0xc2b2ae35) ^ Math.imul((c + 0x1b873593) | 0, 0x27d4eb2f);
  x ^= x >>> 13; x = Math.imul(x, 0x27d4eb2f); x ^= x >>> 16;
  return (x >>> 0) / 4294967296;
};
const rgba = (hex, a) => { const n = parseInt(hex.slice(1), 16); return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${a})`; };
const mod = (a, n) => ((a % n) + n) % n;
const fract = x => x - Math.floor(x);

// ------------------------------------------------------------------ catalog
export const CHANNELS = [
  { id: 'slowcoast', name: 'Slow Coast', color: '#2f8fb5', topic: 'Nature', subs: 412000, scene: 'waves', palette: ['#f6b27a', '#f9d9a8', '#ffe8b0', '#2d5f86', '#173a5c'], about: 'Unhurried footage of the shoreline. A new tide every Sunday — no music, no talking, just water.' },
  { id: 'pineridge', name: 'Pine & Ridge', color: '#3f8a4f', topic: 'Nature', subs: 238000, scene: 'forest', palette: ['#9cc9e6', '#e9f1e4', '#ffe9a8', '#6f8f86', '#2f4f45'], about: 'Long walks, short sentences. Trails and valleys filmed at walking pace.' },
  { id: 'orbital', name: 'Orbital Notes', color: '#5b4fd1', topic: 'Science', subs: 1270000, scene: 'space', palette: ['#0b0d24', '#1c1446', '#e9a86b', '#b0567a', '#9ab8ff'], about: 'Astronomy explained slowly, with diagrams and a lot of patience. Questions answered on Thursdays.' },
  { id: 'lumen', name: 'Lumen Studio', color: '#d0569a', topic: 'Design', subs: 96400, scene: 'drift', palette: ['#ffd4c2', '#c9c4ff', '#ff8fb1', '#8fd3ff', '#ffe28a'], about: 'A two-person motion studio. Loops, breakdowns and the occasional tutorial about colour.' },
  { id: 'nighttransit', name: 'Night Transit', color: '#3c4f8f', topic: 'Music', subs: 2050000, scene: 'city', palette: ['#0e1430', '#2b2457', '#ffcf7a', '#ff7a8a', '#7ad7ff'], about: 'Lofi for late trains, empty platforms and the walk home. Streams every night.' },
  { id: 'patient', name: 'The Patient Kitchen', color: '#d98a2b', topic: 'Food', subs: 684000, scene: 'slides', palette: ['#f4e2c8', '#e9b77c', '#7a3d1d', '#c4572a', '#fff6e8'], about: 'Recipes that take their time so you don’t have to rush. Weekly, from a small kitchen.' },
  { id: 'deeptank', name: 'Deep Tank', color: '#178a8a', topic: 'Nature', subs: 151000, scene: 'aquarium', palette: ['#0e6c8a', '#062b45', '#ffb347', '#ff6f61', '#9be7ff'], about: 'Calm aquarium footage from a public reef tank. Feeding times, night shifts, small dramas.' },
  { id: 'hum', name: 'Hum Collective', color: '#a23fd1', topic: 'Music', subs: 532000, scene: 'bars', palette: ['#1a0b2e', '#3d1361', '#ff5fa2', '#ffb86b', '#6be4ff'], about: 'An audio-visual collective. Every set is generated live — no two plays are the same.' },
  { id: 'margin', name: 'Margin Notes', color: '#6b6f7a', topic: 'Technology', subs: 318000, scene: 'slides', palette: ['#eef0f4', '#d5dae4', '#2f3a52', '#4f7cff', '#ffffff'], about: 'Short essays on the history of interfaces: windows, documents and the ideas we lost along the way.' },
];
export const channelById = id => CHANNELS.find(c => c.id === id) || null;
export const TOPICS = ['All', 'Nature', 'Music', 'Science', 'Design', 'Food', 'Technology'];

const V = (id, ch, title, scene, dur, views, days, extra = {}) => ({ id, ch, title, scene, dur, views, days, ...extra });
export const VIDEOS = [
  V('tidegold', 'slowcoast', 'Low tide at golden hour — waves for focus', 'waves', 708, 3840211, 14, {
    desc: 'Filmed from the dunes as the tide went out. The sun sets around 8:40.\n\nNo music. Turn it up and let the room fill with surf.',
    captions: ['[waves rolling in]', '[distant gulls]', '[surf on wet sand]', '[wind through the dune grass]'] }),
  V('boathouse', 'slowcoast', 'Rain on the boathouse window (night)', 'rain', 1120, 1203448, 61, {
    palette: ['#0b1a2a', '#1e3346', '#ffb86b', '#6fb7ff', '#ff7aa8'], desc: 'A storm came in over the bay just after midnight. The lamps on the pier are the only light.',
    captions: ['[steady rain]', '[rain on glass]', '[a boat creaks somewhere]', '[thunder, far away]'] }),
  V('cliffsdusk', 'slowcoast', 'Ocean cliffs at dusk', 'waves', 534, 655902, 120, {
    palette: ['#5a4b8f', '#e38fa4', '#ffd3a1', '#2a3b6b', '#151d3d'], desc: 'The last twenty minutes of light over the western cliffs.', captions: ['[swell against the rocks]', '[wind]'] }),
  V('ridgedawn', 'pineridge', 'Walking the ridge before sunrise', 'forest', 896, 882114, 6, {
    desc: 'Six kilometres along the north ridge, starting at 5 a.m. Filmed at walking pace — no cuts.',
    captions: ['[footsteps on gravel]', '[birdsong begins]', 'Almost at the top.', '[wind over the pass]'] }),
  V('autumnvalley', 'pineridge', 'A whole autumn in one valley', 'forest', 612, 1530220, 33, {
    palette: ['#f2c38b', '#fbe6c9', '#fff0c2', '#b4683a', '#5a2e1f'], desc: 'One valley, filmed every weekend from September to November.',
    captions: ['September.', 'October — the larches turn first.', 'November.', '[leaves underfoot]'] }),
  V('rings', 'orbital', 'How rings form around a planet', 'space', 742, 4120773, 9, {
    desc: 'Why do some planets get rings and others don’t? It’s about tides, ice, and a boundary called the Roche limit.\n\nChapters\n0:00 The question\n2:10 Tidal forces\n5:30 Where the ice goes\n9:45 Rings don’t last',
    captions: ['Every ring is a moon that came too close.', 'Inside the Roche limit, tides pull bodies apart.', 'The fragments spread into a thin, flat disk.', 'Ice reflects sunlight — that’s why rings shine.', 'And on cosmic timescales, rings are temporary.'] }),
  V('spacedark', 'orbital', 'Why is space dark? (in six minutes)', 'slides', 368, 2210345, 48, {
    palette: ['#141a3a', '#2e1f5e', '#ffd18a', '#9ab8ff', '#ffffff'],
    slides: [['Why is space dark?', 'A question older than telescopes'], ['Olbers’ paradox', 'Infinite stars should make the sky bright'], ['The universe has an age', 'Light from far away hasn’t reached us yet'], ['Space is stretching', 'Old light is shifted out of sight'], ['So the night is dark', 'because the universe had a beginning']],
    desc: 'If the universe is full of stars, every line of sight should end on one. So why isn’t the night sky bright? A short history of Olbers’ paradox.' }),
  V('moon', 'orbital', 'A tour of an imaginary moon', 'space', 1004, 734011, 140, {
    palette: ['#08121f', '#122c3d', '#8fd1c2', '#3c7f8f', '#ffe5a0'], desc: 'What would it be like to stand on a moon orbiting a ringed giant? A slow, speculative tour.',
    captions: ['The giant fills a third of the sky.', 'A day here lasts forty hours.', 'The rings cast a shadow across the equator.'] }),
  V('stargazing', 'orbital', 'Stargazing for complete beginners', 'space', 486, 1802333, 260, {
    palette: ['#05070f', '#151b33', '#ffd28a', '#5e7fd6', '#d6e2ff'], desc: 'No telescope needed. Ten minutes outside, eyes adjusted, and a few things to look for.',
    captions: ['Give your eyes twenty minutes.', 'Find the brightest point first.', 'Planets don’t twinkle — stars do.'] }),
  V('softshapes', 'lumen', 'Soft shapes — a calm motion loop', 'drift', 420, 512004, 3, {
    desc: 'Twelve shapes, one gradient, no deadline. Made for second screens.', captions: ['[soft synth pad]'] }),
  V('gradients', 'lumen', 'Designing with gradients: a breakdown', 'slides', 655, 214877, 27, {
    palette: ['#ffe3d6', '#d9d2ff', '#ff6f9f', '#6f8dff', '#ffffff'],
    slides: [['Designing with gradients', 'A breakdown of our last loop'], ['Pick two neighbours', 'Hues close on the wheel blend calmly'], ['Add a quiet third', 'A light tint keeps the middle from going muddy'], ['Move slowly', 'Motion should feel like breathing'], ['Leave space', 'Let the colour do the work']],
    desc: 'How we choose colours for loops: neighbouring hues, a quiet third and very slow motion.' }),
  V('neonhorizon', 'lumen', 'Neon horizon (seamless loop)', 'synthwave', 300, 960112, 75, {
    palette: ['#1b0a35', '#5b1a68', '#ffcc66', '#ff4f9a', '#3ee6ff'], desc: 'A five-minute seamless loop. Free to use as a background — credit appreciated.' }),
  V('latetrain', 'nighttransit', 'Late train lofi — the city at 2 a.m.', 'city', 1680, 12403556, 2, {
    desc: 'Beats to ride the last train to. Tracklist in the pinned comment.', captions: ['♪ soft piano loop ♪', '[train passing]', '♪ lofi drums ♪'] }),
  V('rooftop', 'nighttransit', 'Rainy rooftop beats', 'rain', 1440, 5309871, 19, {
    palette: ['#120f2a', '#2c2350', '#ffcf7a', '#ff7a8a', '#7ad7ff'], desc: 'Rain, a warm lamp and a slow beat.', captions: ['♪ mellow keys ♪', '[rain on the roof]'] }),
  V('lastbus', 'nighttransit', 'Last bus home', 'city', 1260, 3311009, 90, {
    palette: ['#1d0f2e', '#4a1f4f', '#ffd27a', '#ff6f91', '#7affd4'], desc: 'Neon, wet streets and a bus that is always five minutes away.', captions: ['♪ tape-saturated chords ♪'] }),
  V('tomatosoup', 'patient', 'The 20-minute tomato soup that tastes like two hours', 'slides', 724, 2087340, 11, {
    slides: [['Tomato soup', '20 minutes · serves 4'], ['Start with butter', 'and one sliced onion, low heat'], ['Two tins of tomatoes', 'plus a pinch of sugar and salt'], ['Simmer 12 minutes', 'stir now and then, don’t rush it'], ['Blend with cream', 'finish with basil and black pepper']],
    desc: 'Our most-requested recipe.\n\n0:00 Intro\n1:25 Butter and onion\n3:40 The tomatoes\n6:15 Simmering\n9:30 Blend and serve\n\nIngredients:\n• 50 g butter\n• 1 onion\n• 2 tins of tomatoes\n• 150 ml cream\n• basil, salt, pepper',
    captions: ['Low heat — the onion should go soft, not brown.', 'A pinch of sugar balances the acidity.', 'Taste before you salt again.'] }),
  V('sourdough', 'patient', 'Sourdough without stress', 'slides', 1395, 1460098, 54, {
    palette: ['#f3ead8', '#d9c09a', '#5a3a1e', '#a0642f', '#fffaf0'],
    slides: [['Sourdough without stress', 'A forgiving schedule'], ['Feed the starter', 'the night before, 1:1:1'], ['Mix and rest', 'one hour — that’s all autolyse means'], ['Fold, don’t knead', 'four sets of folds, thirty minutes apart'], ['Bake hot', '250 °C with the lid on, then 20 minutes off']],
    desc: 'You don’t need a spreadsheet to bake good bread. A relaxed weekend schedule that works.' }),
  V('sauces', 'patient', 'Three sauces every kitchen should know', 'slides', 960, 802556, 180, {
    palette: ['#fdf0e0', '#f0c9a0', '#6b2d1a', '#3f7d4a', '#fffaf2'],
    slides: [['Three sauces', 'that go with almost everything'], ['Green herb sauce', 'parsley, garlic, lemon, good oil'], ['Brown butter', 'cook until it smells like hazelnuts'], ['Quick tomato', 'garlic, chilli, tomatoes, ten minutes']],
    desc: 'Learn these three and dinner is always fifteen minutes away.' }),
  V('reeffeed', 'deeptank', 'Reef tank, morning feeding', 'aquarium', 840, 990412, 8, {
    desc: 'The 9 a.m. feeding at the big reef tank. Watch the yellow tang take charge.', captions: ['[filter hum]', '[bubbles]', 'Here comes breakfast.'] }),
  V('seahorses', 'deeptank', 'Seahorses don’t hurry', 'aquarium', 600, 401225, 97, {
    palette: ['#2a8f8a', '#0b3b3f', '#ffd36b', '#ff9e6b', '#c9fff4'], desc: 'Twenty minutes in the seagrass tank. Nothing happens, beautifully.' }),
  V('pulse', 'hum', 'Pulse — live visual set', 'bars', 1980, 2760301, 5, {
    desc: 'Recorded live at the warehouse. 33 minutes, one take. Headphones on.', captions: ['♪ kick and pad ♪', '♪ the bass comes in ♪'] }),
  V('drivedusk', 'hum', 'Drive at dusk (full EP visualizer)', 'synthwave', 1312, 4122876, 41, {
    desc: 'The full EP with its visualizer.\n\n0:00 Exit Ramp\n4:05 Sodium Lights\n8:40 Dusk Mode\n13:10 Overpass\n18:02 Home Stretch' }),
  V('bloom', 'hum', 'Ambient bloom', 'drift', 1800, 690118, 152, {
    palette: ['#1b1530', '#3a2a5e', '#ff9ec4', '#a3a0ff', '#ffd59e'], desc: 'Thirty minutes of slow ambient for winding down.' }),
  V('windows', 'margin', 'Every document is a window — a short history', 'slides', 811, 640233, 4, {
    slides: [['Every document is a window', 'A short history of a forgotten idea'], ['1981: the Star', 'documents first, applications second'], ['1988: workspaces', 'one window per thing you are working on'], ['Then came tabs', 'and the window became a container'], ['What if we went back?', 'controls in one place, content everywhere else']],
    desc: 'Before applications swallowed documents, the document was the thing you opened. What happened, and what we could take back.\n\n0:00 Every document is a window\n2:40 1981: the Star\n5:05 Workspaces\n8:10 Then came tabs\n11:20 What if we went back?',
    captions: ['The Star treated a document as the object, not the program.', 'You didn’t launch an editor. You opened a letter.', 'Tabs turned windows into containers.', 'Maybe the window should be the document again.'] }),
  V('inspector', 'margin', 'The inspector: one panel for every control', 'slides', 590, 288109, 23, {
    palette: ['#f2f4f8', '#dde3ee', '#263250', '#e0583b', '#ffffff'],
    slides: [['The inspector', 'one panel for every control'], ['Toolbars repeat', 'every window draws its own buttons'], ['One panel follows you', 'it shows what the active document needs'], ['Order by frequency', 'often-used on top, settings folded away'], ['Content stays clean', 'the window is just the work']],
    desc: 'If every window carries its own toolbar, the screen fills with buttons you aren’t using. A case for one shared panel.' }),
  V('notabs', 'margin', 'Why we stopped using tabs', 'slides', 702, 1033870, 210, {
    palette: ['#eef2ee', '#d3ded5', '#233a2c', '#2f8f62', '#ffffff'],
    slides: [['Why we stopped using tabs', 'a month-long experiment'], ['Tabs hide things', 'out of sight, out of mind'], ['Windows can be coloured', 'related work shares a colour'], ['One overview', 'every window side by side'], ['Result', 'fewer things open, more finished']],
    desc: 'We spent a month without tabs. Here’s what changed.' }),
];
for (const v of VIDEOS) {
  const ch = channelById(v.ch);
  v.palette ||= ch.palette;
  v.seed = [...v.id].reduce((a, c) => Math.imul(a ^ c.charCodeAt(0), 16777619), 2166136261) >>> 0;
  v.topic = ch.topic;
  v.likes = Math.round(v.views * (0.018 + hash(v.seed, 1) * 0.03));
  v.commentCount = Math.round(v.views * (0.0006 + hash(v.seed, 2) * 0.001));
  v.captions ||= v.slides ? v.slides.map(s => `${s[0]} — ${s[1]}.`) : ['[music]'];
}
export const videoById = id => VIDEOS.find(v => v.id === id) || null;
export const videosOf = chId => VIDEOS.filter(v => v.ch === chId);
export const videoURL = (v, t = 0) => `https://watch.example/v/${v.id}${t >= 1 ? '?t=' + Math.floor(t) : ''}`;
export function parseVideoURL(url) {
  const m = /watch\.example\/v\/([\w-]+)(?:\?t=(\d+))?/.exec(url || '');
  return m && videoById(m[1]) ? { v: m[1], t: +(m[2] || 0) } : null;
}

/** Chapters from the timestamps at the start of description lines ("2:10 Tidal forces"). */
export function chaptersOf(v) {
  const out = [];
  for (const line of String(v?.desc || '').split('\n')) {
    const m = /^\s*(\d{1,2}:\d{2}(?::\d{2})?)\s+[-–—]?\s*(.+)$/.exec(line);
    if (!m) continue;
    const t = m[1].split(':').reduce((a, x) => a * 60 + +x, 0);
    if (t < v.dur && (!out.length || t > out[out.length - 1].t)) out.push({ t, title: m[2].trim() });
  }
  return out.length >= 2 ? out : [];
}
export const chapterAt = (chs, t) => { let i = -1; chs.forEach((c, k) => { if (c.t <= t + 0.01) i = k; }); return i; };
export const publishedOf = v => { const d = new Date(Date.now() - v.days * 864e5); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

// ------------------------------------------------------------------ offline copies (.reel files)
// "Download" saves a small readable document that names the video; it opens in Watch.
export function reelText(v) {
  const ch = channelById(v.ch);
  return ['Atelier Video', `Video: ${v.id}`, `Title: ${v.title}`, `Channel: ${ch.name}`, `Duration: ${fmtTime(v.dur)}`, `Topic: ${v.topic}`,
    `Published: ${publishedOf(v)}`, `URL: ${videoURL(v)}`, `Downloaded: ${new Date().toISOString().slice(0, 16).replace('T', ' ')}`, '', v.desc || ''].join('\n');
}
export function parseReel(text) {
  const id = /^Video:\s*([\w-]+)/m.exec(String(text || ''))?.[1];
  return id && videoById(id) ? videoById(id) : null;
}

/** Related videos: same channel first, then same topic, then the rest, rotated by seed. */
export function related(v, n = 8) {
  const score = x => (x.ch === v.ch ? 2 : 0) + (x.topic === v.topic ? 1 : 0) + hash(v.seed, x.seed) * 0.9;
  return VIDEOS.filter(x => x.id !== v.id).sort((a, b) => score(b) - score(a)).slice(0, n);
}
export function search(q) {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  return VIDEOS.map(v => {
    const ch = channelById(v.ch);
    const hay = [v.title, ch.name, v.topic, v.desc || '', (v.slides || []).flat().join(' ')].join(' ').toLowerCase();
    let s = 0;
    for (const w of words) { if (!hay.includes(w)) return null; s += v.title.toLowerCase().includes(w) ? 3 : ch.name.toLowerCase().includes(w) ? 2 : 1; }
    return { v, s };
  }).filter(Boolean).sort((a, b) => b.s - a.s).map(x => x.v);
}

// ------------------------------------------------------------------ comments (deterministic)
const HANDLES = ['quietharbor', 'mila.draws', 'tidewatcher', 'paperplane_42', 'the_long_walk', 'nora_k', 'byte_garden', 'kettle_on', 'lowlight', 'juniper.fm', 'second_breakfast', 'marginalia', 'sol_and_salt', 'ferncloud', 'atlas.ok', 'tinyorbit', 'oatmilk_otto', 'greyheron'];
const GENERIC = ['I put this on while working and three hours vanished.', 'The part at {ts} is unreal.', 'This is the internet I signed up for.', 'Saving this for the next rainy day.', 'Every time I come back to this, it hits different.', 'Watching this from a very loud office. Thank you.', 'The colours at {ts} could be a painting.', 'Who else is here after midnight?'];
const BY_TOPIC = {
  Nature: ['My cat is watching this with me and she is mesmerised.', 'I can almost smell the air.', 'Went to sleep at {ts}, woke up calmer.'],
  Music: ['The transition at {ts} — chills.', 'Studying for finals with this on repeat.', 'Tracklist please!', 'This got me through a whole night shift.'],
  Science: ['Finally an explanation that doesn’t rush.', 'The diagram at {ts} made it click for me.', 'My kid asked me this last week. Sending it to her.'],
  Design: ['Using this as my second-screen background, hope that’s ok.', 'The easing on these is so good.', 'Would love a tutorial on the loop at {ts}.'],
  Food: ['Made this tonight. My partner asked for seconds.', 'The tip at {ts} saved my soup.', 'Patient Kitchen never misses.'],
  Technology: ['I miss computers that worked like this.', 'The point at {ts} is underrated.', 'Showed this to my whole team.'],
};
export function commentsFor(v) {
  const r = rng(v.seed ^ 0xc0ffee), pool = [...GENERIC, ...(BY_TOPIC[v.topic] || [])], out = [];
  const n = 5 + Math.floor(r() * 3), used = new Set();
  for (let i = 0; i < n; i++) {
    let k = Math.floor(r() * pool.length); while (used.has(k)) k = (k + 1) % pool.length; used.add(k);
    const ts = Math.floor(v.dur * (0.15 + r() * 0.7));
    out.push({ id: v.id + '-c' + i, who: HANDLES[Math.floor(r() * HANDLES.length)], text: pool[k].replace('{ts}', fmtTime(ts)), likes: Math.round(r() ** 3 * v.views * 0.002), days: Math.max(0, Math.floor(r() * v.days)) });
  }
  return out.sort((a, b) => b.likes - a.likes);
}

// ------------------------------------------------------------------ formatting
export function fmtTime(s) {
  s = Math.max(0, Math.floor(s));
  const hh = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), ss = String(s % 60).padStart(2, '0');
  return hh ? `${hh}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}
export function fmtCount(n) {
  if (n < 1000) return String(n);
  const [d, u] = n < 1e6 ? [1e3, 'K'] : n < 1e9 ? [1e6, 'M'] : [1e9, 'B'];
  const x = n / d;
  return (x < 10 ? Math.floor(x * 10) / 10 : Math.floor(x)) + u;
}
export function fmtAgo(days) {
  if (days <= 0) return 'today';
  if (days === 1) return 'yesterday';
  if (days < 7) return `${days} days ago`;
  if (days < 30) { const w = Math.floor(days / 7); return w === 1 ? '1 week ago' : `${w} weeks ago`; }
  if (days < 365) { const m = Math.floor(days / 30); return m === 1 ? '1 month ago' : `${m} months ago`; }
  const y = Math.floor(days / 365); return y === 1 ? '1 year ago' : `${y} years ago`;
}
export const initials = name => name.split(/\s+/).filter(w => /^[A-Za-z]/.test(w)).slice(0, 2).map(w => w[0]).join('').toUpperCase();

// ------------------------------------------------------------------ library (persisted)
const DEFAULT_LIB = () => ({
  liked: ['rings'], later: ['sourdough', 'windows'], history: [], progress: {},
  subs: ['nighttransit', 'orbital', 'margin'],
  playlists: [{ id: 'pl-focus', name: 'Focus', items: ['tidegold', 'latetrain', 'softshapes'] }],
  comments: {},
  prefs: { volume: 60, speed: 1, captions: false, autoplay: true, quality: 'auto', loop: false, historyOn: true },
});
const lib = Object.assign(DEFAULT_LIB(), load('video-lib', {}));
lib.prefs = { ...DEFAULT_LIB().prefs, ...lib.prefs };
const listeners = new Set();
export const library = {
  get data() { return lib; },
  on(fn) { listeners.add(fn); return () => listeners.delete(fn); },
  commit(kind) { save('video-lib', lib); for (const fn of listeners) fn(kind); },
  has(list, id) { return lib[list].includes(id); },
  toggle(list, id) {
    const a = lib[list], i = a.indexOf(id);
    if (i >= 0) a.splice(i, 1); else a.unshift(id);
    this.commit(list);
    return i < 0;
  },
  watched(v, t) {
    if (!lib.prefs.historyOn) return;
    lib.history = [{ v: v.id, at: Date.now() }, ...lib.history.filter(x => x.v !== v.id)].slice(0, 50);
    this.setProgress(v, t);
  },
  setProgress(v, t) {
    if (!lib.prefs.historyOn) return;
    if (t > 5 && t < v.dur - 8) lib.progress[v.id] = Math.floor(t); else delete lib.progress[v.id];
    this.commit('progress');
  },
};

// ------------------------------------------------------------------ scenes
// Each scene: init(rand) → data (precomputed objects), draw(g, W, H, t, P, data, video).
const SCENES = {
  drift: {
    init: r => Array.from({ length: 16 }, (_, i) => ({ x: r(), y: r(), r: 0.12 + r() * 0.26, vx: (r() - 0.5) * 0.9, f: 0.1 + r() * 0.25, ph: r() * TAU, c: 2 + (i % 3), sq: r() < 0.3, rot: r() * TAU })),
    draw(g, W, H, t, P, d) {
      const a = t * 0.05, gr = g.createLinearGradient(W / 2 - Math.cos(a) * W, H / 2 - Math.sin(a) * H, W / 2 + Math.cos(a) * W, H / 2 + Math.sin(a) * H);
      gr.addColorStop(0, P[0]); gr.addColorStop(1, P[1]);
      g.fillStyle = gr; g.fillRect(0, 0, W, H);
      for (const s of d) {
        const x = (mod(s.x + s.vx * t * 0.012, 1.4) - 0.2) * W, y = (s.y + Math.sin(t * s.f + s.ph) * 0.08) * H, R = s.r * H;
        if (s.sq) {
          g.save(); g.translate(x, y); g.rotate(s.rot + t * s.f * 0.3);
          g.fillStyle = rgba(P[s.c], 0.32); g.beginPath(); g.roundRect(-R * 0.5, -R * 0.5, R, R, R * 0.22); g.fill(); g.restore();
        } else {
          const rg = g.createRadialGradient(x, y, 0, x, y, R);
          rg.addColorStop(0, rgba(P[s.c], 0.75)); rg.addColorStop(1, rgba(P[s.c], 0));
          g.fillStyle = rg; g.beginPath(); g.arc(x, y, R, 0, TAU); g.fill();
        }
      }
    },
  },
  waves: {
    init: r => ({ glints: Array.from({ length: 40 }, () => ({ x: r(), y: r(), ph: r() * TAU })) }),
    draw(g, W, H, t, P, d, v) {
      const hz = H * 0.56, k = t / v.dur;
      let gr = g.createLinearGradient(0, 0, 0, hz); gr.addColorStop(0, P[0]); gr.addColorStop(1, P[1]);
      g.fillStyle = gr; g.fillRect(0, 0, W, hz + 2);
      const sx = W * 0.62, sy = H * (0.3 + 0.22 * k), sr = H * 0.085;
      const glow = g.createRadialGradient(sx, sy, sr * 0.5, sx, sy, sr * 5);
      glow.addColorStop(0, rgba(P[2], 0.55)); glow.addColorStop(1, rgba(P[2], 0));
      g.fillStyle = glow; g.fillRect(0, 0, W, hz);
      g.fillStyle = P[2]; g.beginPath(); g.arc(sx, sy, sr, 0, TAU); g.fill();
      gr = g.createLinearGradient(0, hz, 0, H); gr.addColorStop(0, P[3]); gr.addColorStop(1, P[4]);
      g.fillStyle = gr; g.fillRect(0, hz, W, H - hz);
      // sun path on the water
      for (const s of d.glints) {
        const y = hz + s.y * (H - hz) * 0.9, w = (0.02 + 0.06 * (1 - s.y)) * W * (0.5 + 0.5 * Math.sin(t * 2 + s.ph));
        g.fillStyle = rgba(P[2], 0.35 * (1 - s.y)); g.fillRect(sx - w / 2 + (s.x - 0.5) * W * 0.08 * (1 + s.y), y, w, Math.max(1, H * 0.004));
      }
      for (let L = 0; L < 5; L++) {
        const base = hz + (H - hz) * (0.18 + L * 0.2), amp = H * (0.008 + L * 0.007);
        g.beginPath(); g.moveTo(0, H);
        for (let i = 0; i <= 64; i++) {
          const x = (i / 64) * W, u = i / 64;
          g.lineTo(x, base + amp * Math.sin(u * TAU * (1.6 + L * 0.5) + t * (0.5 + L * 0.22) + L) + amp * 0.5 * Math.sin(u * TAU * 4.3 - t * 0.9 + L * 2));
        }
        g.lineTo(W, H); g.closePath();
        g.fillStyle = rgba(P[4], 0.18 + L * 0.12); g.fill();
        g.strokeStyle = rgba('#ffffff', 0.08 + L * 0.03); g.lineWidth = Math.max(1, H * 0.003); g.stroke();
      }
    },
  },
  forest: {
    init: r => ({ clouds: Array.from({ length: 6 }, () => ({ x: r(), y: 0.08 + r() * 0.25, s: 0.6 + r() * 0.8, v: 0.004 + r() * 0.006 })), birds: Array.from({ length: 5 }, () => ({ x: r(), y: 0.15 + r() * 0.2, v: 0.02 + r() * 0.015, ph: r() * TAU })), p: Array.from({ length: 9 }, () => r() * TAU) }),
    draw(g, W, H, t, P, d, v) {
      let gr = g.createLinearGradient(0, 0, 0, H * 0.7); gr.addColorStop(0, P[0]); gr.addColorStop(1, P[1]);
      g.fillStyle = gr; g.fillRect(0, 0, W, H);
      const k = t / v.dur, sx = W * 0.3, sy = H * (0.45 - 0.2 * k);
      const glow = g.createRadialGradient(sx, sy, 0, sx, sy, H * 0.5); glow.addColorStop(0, rgba(P[2], 0.9)); glow.addColorStop(0.12, rgba(P[2], 0.5)); glow.addColorStop(1, rgba(P[2], 0));
      g.fillStyle = glow; g.fillRect(0, 0, W, H);
      g.fillStyle = 'rgba(255,255,255,0.75)';
      for (const c of d.clouds) {
        const x = (mod(c.x + t * c.v, 1.4) - 0.2) * W, y = c.y * H, s = c.s * H * 0.06;
        g.beginPath(); g.ellipse(x, y, s * 2.2, s * 0.7, 0, 0, TAU); g.ellipse(x + s, y - s * 0.4, s * 1.2, s * 0.8, 0, 0, TAU); g.ellipse(x - s * 0.9, y - s * 0.2, s, s * 0.6, 0, 0, TAU); g.fill();
      }
      const ridge = (L, x) => { const o = t * (0.004 + L * 0.01) * W + L * 400; let y = 0; for (let i = 0; i < 3; i++) y += Math.sin((x + o) / W * TAU * (0.6 + i * 0.9 + L * 0.3) + d.p[L * 3 + i]) / (i + 1); return y; };
      const cols = [rgba(P[3], 0.55), rgba(P[3], 0.85), P[4]];
      for (let L = 0; L < 3; L++) {
        const base = H * (0.55 + L * 0.13), amp = H * (0.09 - L * 0.018);
        g.beginPath(); g.moveTo(0, H);
        for (let i = 0; i <= 80; i++) { const x = (i / 80) * W; g.lineTo(x, base - amp * ridge(L, x)); }
        g.lineTo(W, H); g.closePath(); g.fillStyle = cols[L]; g.fill();
        if (L === 2) {
          const sp = W / 16, off = t * (0.004 + L * 0.01) * W, first = Math.floor(off / sp) - 1;
          for (let i = first; i < first + 19; i++) {
            const x = i * sp - off + hash(i, 7) * sp * 0.6, th = H * (0.08 + hash(i, 9) * 0.09), y = base - amp * ridge(L, x) + H * 0.02;
            g.beginPath(); g.moveTo(x, y - th); g.lineTo(x + th * 0.28, y); g.lineTo(x - th * 0.28, y); g.closePath(); g.fill();
          }
        }
      }
      g.strokeStyle = rgba(P[4], 0.7); g.lineWidth = Math.max(1, H * 0.004); g.lineCap = 'round';
      for (const b of d.birds) {
        const x = (mod(b.x + t * b.v, 1.3) - 0.15) * W, y = b.y * H + Math.sin(t * 0.7 + b.ph) * H * 0.02, s = H * 0.014, f = Math.sin(t * 7 + b.ph) * s * 0.6;
        g.beginPath(); g.moveTo(x - s, y - f); g.quadraticCurveTo(x - s * 0.4, y - s * 0.2, x, y); g.quadraticCurveTo(x + s * 0.4, y - s * 0.2, x + s, y - f); g.stroke();
      }
    },
  },
  space: {
    init: r => ({ stars: Array.from({ length: 180 }, () => ({ x: r(), y: r(), s: r() ** 3, ph: r() * TAU })), tilt: -0.25 - r() * 0.2 }),
    draw(g, W, H, t, P, d) {
      const bg = g.createRadialGradient(W * 0.6, H * 0.5, 0, W * 0.6, H * 0.5, W * 0.8); bg.addColorStop(0, P[1]); bg.addColorStop(1, P[0]);
      g.fillStyle = bg; g.fillRect(0, 0, W, H);
      for (const s of d.stars) {
        g.fillStyle = `rgba(255,255,255,${0.25 + 0.75 * s.s * (0.6 + 0.4 * Math.sin(t * 1.5 + s.ph))})`;
        const r = Math.max(0.6, H * 0.0035 * (0.4 + s.s * 1.6)); g.beginPath(); g.arc(((s.x + t * 0.002) % 1) * W, s.y * H, r, 0, TAU); g.fill();
      }
      const cx = W * 0.58, cy = H * 0.52, R = H * 0.2, ang = t * 0.25;
      const moon = () => { const mx = cx + Math.cos(ang) * R * 2.4, my = cy + Math.sin(ang) * R * 0.55; const mg = g.createRadialGradient(mx - R * 0.05, my - R * 0.05, 0, mx, my, R * 0.16); mg.addColorStop(0, '#f2efe8'); mg.addColorStop(1, '#8c8a96'); g.fillStyle = mg; g.beginPath(); g.arc(mx, my, R * 0.15, 0, TAU); g.fill(); };
      const ring = front => { g.save(); g.translate(cx, cy); g.rotate(d.tilt); g.beginPath(); g.rect(-R * 3, front ? 0 : -R * 3, R * 6, R * 3); g.clip(); for (let i = 0; i < 4; i++) { g.strokeStyle = rgba(i % 2 ? P[4] : P[2], 0.32 - i * 0.05); g.lineWidth = R * 0.09; g.beginPath(); g.ellipse(0, 0, R * (1.5 + i * 0.16), R * (0.36 + i * 0.04), 0, 0, TAU); g.stroke(); } g.restore(); };
      if (Math.sin(ang) < 0) moon();
      ring(false);
      const pg = g.createRadialGradient(cx - R * 0.4, cy - R * 0.4, R * 0.1, cx, cy, R); pg.addColorStop(0, P[2]); pg.addColorStop(1, P[3]);
      g.fillStyle = pg; g.beginPath(); g.arc(cx, cy, R, 0, TAU); g.fill();
      g.save(); g.beginPath(); g.arc(cx, cy, R, 0, TAU); g.clip();
      for (let i = 0; i < 5; i++) { g.fillStyle = rgba(i % 2 ? P[3] : P[2], 0.25); g.fillRect(cx - R, cy - R + R * (0.3 + i * 0.32) + Math.sin(t * 0.3 + i) * R * 0.03, R * 2, R * 0.12); }
      const sh = g.createLinearGradient(cx - R, cy - R, cx + R, cy + R); sh.addColorStop(0.45, 'rgba(0,0,0,0)'); sh.addColorStop(1, 'rgba(0,0,0,0.55)'); g.fillStyle = sh; g.fillRect(cx - R, cy - R, R * 2, R * 2);
      g.restore();
      ring(true);
      if (Math.sin(ang) >= 0) moon();
      const ph = t % 11;
      if (ph < 0.9) {
        const q = ph / 0.9, x0 = W * (0.1 + hash(Math.floor(t / 11), 3) * 0.4), y0 = H * 0.12, x = x0 + q * W * 0.3, y = y0 + q * H * 0.18;
        const sg = g.createLinearGradient(x - W * 0.08, y - H * 0.048, x, y); sg.addColorStop(0, 'rgba(255,255,255,0)'); sg.addColorStop(1, `rgba(255,255,255,${0.9 * (1 - q)})`);
        g.strokeStyle = sg; g.lineWidth = Math.max(1, H * 0.004); g.beginPath(); g.moveTo(x - W * 0.08, y - H * 0.048); g.lineTo(x, y); g.stroke();
      }
    },
  },
  city: {
    init: r => {
      const layer = (n, hmin, hmax) => { const out = []; let x = -0.02; while (x < 1.02) { const w = 0.04 + r() * 0.07; out.push({ x, w, h: hmin + r() * (hmax - hmin), s: Math.floor(r() * 1e6) }); x += w + r() * 0.01; } void n; return out; };
      return { back: layer(0, 0.25, 0.5), front: layer(1, 0.18, 0.42), cars: Array.from({ length: 10 }, () => ({ x: r(), v: (0.03 + r() * 0.05) * (r() < 0.5 ? -1 : 1) })), stars: Array.from({ length: 40 }, () => [r(), r() * 0.4]) };
    },
    draw(g, W, H, t, P, d) {
      const gr = g.createLinearGradient(0, 0, 0, H); gr.addColorStop(0, P[0]); gr.addColorStop(0.75, P[1]); gr.addColorStop(1, rgba(P[3], 0.6));
      g.fillStyle = gr; g.fillRect(0, 0, W, H);
      g.fillStyle = 'rgba(255,255,255,.6)'; for (const [x, y] of d.stars) g.fillRect(x * W, y * H, Math.max(1, H * 0.003), Math.max(1, H * 0.003));
      g.fillStyle = rgba('#fff7e0', 0.9); g.beginPath(); g.arc(W * 0.8, H * 0.18, H * 0.05, 0, TAU); g.fill();
      const ground = H * 0.82;
      const draw = (L, list, col, lit) => {
        for (const b of list) {
          const x = b.x * W, w = b.w * W, top = ground - b.h * H;
          g.fillStyle = col; g.fillRect(x, top, w, ground - top);
          const cw = Math.max(2, w / 6), chh = Math.max(2, H * 0.018);
          for (let j = 0; top + chh * (1.2 + j * 1.8) < ground - chh; j++) for (let i = 0; i < 3; i++) {
            const on = hash(b.s, i * 31 + j, Math.floor(t / 4 + hash(b.s, i, j) * 4)) > (L ? 0.55 : 0.7);
            if (!on) continue;
            g.fillStyle = rgba(hash(b.s, i, j) > 0.85 ? P[4] : P[2], lit); g.fillRect(x + cw * (0.8 + i * 1.6), top + chh * (1.2 + j * 1.8), cw, chh);
          }
        }
      };
      draw(0, d.back, rgba(P[1], 0.95), 0.35);
      draw(1, d.front, P[0], 0.85);
      g.fillStyle = '#05060c'; g.fillRect(0, ground, W, H - ground);
      for (const c of d.cars) {
        const x = mod(c.x + t * c.v, 1.2) * W - W * 0.1, y = ground + (c.v > 0 ? H * 0.07 : H * 0.12), col = c.v > 0 ? P[3] : '#fff4d6';
        const glow = g.createRadialGradient(x, y, 0, x, y, H * 0.05); glow.addColorStop(0, rgba(col, 0.9)); glow.addColorStop(1, rgba(col, 0));
        g.fillStyle = glow; g.fillRect(x - H * 0.05, y - H * 0.05, H * 0.1, H * 0.1);
        g.fillStyle = rgba(col, 0.25); g.fillRect(x - H * 0.004, y, H * 0.008, H - y);
      }
    },
  },
  rain: {
    init: r => ({ bokeh: Array.from({ length: 26 }, (_, i) => ({ x: r(), y: r(), r: 0.03 + r() * 0.09, c: 2 + (i % 3), f: 0.05 + r() * 0.1, ph: r() * TAU })), drops: Array.from({ length: 140 }, () => ({ x: r(), y: r(), v: 0.6 + r() * 0.6, l: 0.02 + r() * 0.04 })), beads: Array.from({ length: 30 }, () => ({ x: r(), y: r(), r: 0.004 + r() * 0.01, v: r() * 0.02 })) }),
    draw(g, W, H, t, P, d) {
      const gr = g.createLinearGradient(0, 0, 0, H); gr.addColorStop(0, P[0]); gr.addColorStop(1, P[1]);
      g.fillStyle = gr; g.fillRect(0, 0, W, H);
      for (const b of d.bokeh) {
        const x = (b.x + Math.sin(t * b.f + b.ph) * 0.03) * W, y = (b.y + Math.cos(t * b.f * 0.7 + b.ph) * 0.02) * H, R = b.r * H, a = 0.25 + 0.15 * Math.sin(t * 0.5 + b.ph);
        const rg = g.createRadialGradient(x, y, R * 0.6, x, y, R); rg.addColorStop(0, rgba(P[b.c], a)); rg.addColorStop(1, rgba(P[b.c], 0));
        g.fillStyle = rg; g.beginPath(); g.arc(x, y, R, 0, TAU); g.fill();
      }
      g.strokeStyle = 'rgba(210,225,255,0.22)'; g.lineWidth = Math.max(1, H * 0.0025);
      g.beginPath();
      for (const s of d.drops) { const y = (mod(s.y + t * s.v, 1.2) - 0.1) * H, x = mod(s.x + t * 0.02 - y / H * 0.05, 1) * W; g.moveTo(x, y); g.lineTo(x - s.l * H * 0.15, y + s.l * H); }
      g.stroke();
      for (const b of d.beads) {
        const y = mod(b.y + t * b.v, 1) * H, x = b.x * W, R = b.r * H;
        g.fillStyle = 'rgba(255,255,255,0.18)'; g.beginPath(); g.arc(x, y, R, 0, TAU); g.fill();
        g.fillStyle = 'rgba(255,255,255,0.45)'; g.beginPath(); g.arc(x - R * 0.3, y - R * 0.3, R * 0.3, 0, TAU); g.fill();
      }
    },
  },
  synthwave: {
    init: r => ({ peaks: Array.from({ length: 14 }, () => r()) }),
    draw(g, W, H, t, P, d) {
      const hz = H * 0.6;
      let gr = g.createLinearGradient(0, 0, 0, hz); gr.addColorStop(0, P[0]); gr.addColorStop(1, P[1]);
      g.fillStyle = gr; g.fillRect(0, 0, W, hz);
      const sx = W / 2, sy = hz - H * 0.06, sr = H * 0.22;
      g.save(); g.beginPath(); g.arc(sx, sy, sr, 0, TAU); g.clip();
      gr = g.createLinearGradient(0, sy - sr, 0, sy + sr); gr.addColorStop(0, P[2]); gr.addColorStop(1, P[3]);
      g.fillStyle = gr; g.fillRect(sx - sr, sy - sr, sr * 2, sr * 2);
      g.fillStyle = P[1];
      for (let i = 0; i < 7; i++) { const yy = sy + sr * (0.1 + i * 0.14) - ((t * 0.02 * sr) % (sr * 0.14)); g.fillRect(sx - sr, yy, sr * 2, sr * 0.012 * (i + 1)); }
      g.restore();
      g.fillStyle = rgba(P[0], 0.95); g.beginPath(); g.moveTo(0, hz);
      d.peaks.forEach((p, i) => g.lineTo((i / (d.peaks.length - 1)) * W, hz - H * (0.04 + p * 0.1) * (Math.abs(i / (d.peaks.length - 1) - 0.5) * 1.8 + 0.1)));
      g.lineTo(W, hz); g.closePath(); g.fill();
      gr = g.createLinearGradient(0, hz, 0, H); gr.addColorStop(0, '#0b0414'); gr.addColorStop(1, P[0]);
      g.fillStyle = gr; g.fillRect(0, hz, W, H - hz);
      g.strokeStyle = rgba(P[4], 0.75); g.lineWidth = Math.max(1, H * 0.003);
      g.shadowColor = P[4]; g.shadowBlur = H * 0.01;
      g.beginPath();
      const N = 14, f = fract(t * 0.5);
      for (let i = 0; i < N; i++) { const z = (i + f) / N, y = hz + (H - hz) * z * z; g.moveTo(0, y); g.lineTo(W, y); }
      for (let i = -12; i <= 12; i++) { g.moveTo(W / 2 + i * W * 0.012, hz); g.lineTo(W / 2 + i * W * 0.16, H); }
      g.stroke(); g.shadowBlur = 0;
    },
  },
  aquarium: {
    init: r => ({ fish: Array.from({ length: 9 }, (_, i) => ({ x: r(), y: 0.2 + r() * 0.6, v: (0.02 + r() * 0.03) * (r() < 0.5 ? -1 : 1), s: 0.025 + r() * 0.035, c: 2 + (i % 3), ph: r() * TAU })), weeds: Array.from({ length: 12 }, () => ({ x: r(), h: 0.2 + r() * 0.3, ph: r() * TAU })), bubbles: Array.from({ length: 40 }, () => ({ x: r(), y: r(), r: 0.004 + r() * 0.01, v: 0.04 + r() * 0.06, ph: r() * TAU })) }),
    draw(g, W, H, t, P, d) {
      const gr = g.createLinearGradient(0, 0, 0, H); gr.addColorStop(0, P[0]); gr.addColorStop(1, P[1]);
      g.fillStyle = gr; g.fillRect(0, 0, W, H);
      for (let i = 0; i < 5; i++) {
        const x = W * (0.1 + i * 0.22) + Math.sin(t * 0.2 + i) * W * 0.05;
        const rg = g.createLinearGradient(0, 0, 0, H); rg.addColorStop(0, 'rgba(255,255,255,0.12)'); rg.addColorStop(1, 'rgba(255,255,255,0)');
        g.fillStyle = rg; g.beginPath(); g.moveTo(x - W * 0.03, 0); g.lineTo(x + W * 0.03, 0); g.lineTo(x + W * 0.12, H); g.lineTo(x - W * 0.02, H); g.closePath(); g.fill();
      }
      g.fillStyle = rgba('#e8d8a8', 0.5); g.beginPath(); g.moveTo(0, H); for (let i = 0; i <= 20; i++) g.lineTo(i / 20 * W, H * (0.92 + Math.sin(i * 1.7) * 0.02)); g.lineTo(W, H); g.fill();
      g.lineCap = 'round';
      for (const w of d.weeds) {
        g.strokeStyle = rgba('#3fa36b', 0.8); g.lineWidth = H * 0.012; g.beginPath();
        const x = w.x * W; g.moveTo(x, H); const sw = Math.sin(t * 0.8 + w.ph) * W * 0.03;
        g.quadraticCurveTo(x + sw, H * (1 - w.h / 2), x + sw * 1.6, H * (1 - w.h)); g.stroke();
      }
      for (const f of d.fish) {
        const dir = Math.sign(f.v), x = (mod(f.x + t * f.v, 1.4) - 0.2) * W, y = f.y * H + Math.sin(t * 1.2 + f.ph) * H * 0.02, s = f.s * H, wag = Math.sin(t * 9 + f.ph) * s * 0.25;
        g.save(); g.translate(x, y); g.scale(dir, 1);
        g.fillStyle = P[f.c]; g.beginPath(); g.ellipse(0, 0, s * 1.6, s * 0.8, 0, 0, TAU); g.fill();
        g.beginPath(); g.moveTo(-s * 1.3, 0); g.lineTo(-s * 2.4, -s * 0.7 + wag); g.lineTo(-s * 2.4, s * 0.7 + wag); g.closePath(); g.fill();
        g.fillStyle = 'rgba(255,255,255,0.35)'; g.fillRect(-s * 0.2, -s * 0.75, s * 0.25, s * 1.5);
        g.fillStyle = '#10141c'; g.beginPath(); g.arc(s * 0.9, -s * 0.15, s * 0.16, 0, TAU); g.fill();
        g.restore();
      }
      g.strokeStyle = 'rgba(255,255,255,0.5)'; g.lineWidth = Math.max(1, H * 0.002);
      for (const b of d.bubbles) { const y = (1 - mod(b.y + t * b.v, 1.1)) * H, x = b.x * W + Math.sin(t * 2 + b.ph) * H * 0.01; g.beginPath(); g.arc(x, y, b.r * H, 0, TAU); g.stroke(); }
    },
  },
  bars: {
    init: r => ({ bpm: 96 + Math.floor(r() * 30), parts: Array.from({ length: 70 }, () => ({ a: r() * TAU, v: 0.05 + r() * 0.1, o: r(), c: 2 + Math.floor(r() * 3) })) }),
    draw(g, W, H, t, P, d) {
      const beat = t * d.bpm / 60, pulse = Math.exp(-fract(beat) * 4);
      const bg = g.createRadialGradient(W / 2, H / 2, 0, W / 2, H / 2, W * 0.7); bg.addColorStop(0, P[1]); bg.addColorStop(1, P[0]);
      g.fillStyle = bg; g.fillRect(0, 0, W, H);
      const cx = W / 2, cy = H / 2, R = H * 0.17 * (1 + 0.06 * pulse);
      for (const p of d.parts) {
        const q = fract(p.o + t * p.v), r = R + q * W * 0.5;
        g.fillStyle = rgba(P[p.c], 0.6 * (1 - q)); g.beginPath(); g.arc(cx + Math.cos(p.a + t * 0.05) * r, cy + Math.sin(p.a + t * 0.05) * r, H * 0.004 * (1 + q * 2), 0, TAU); g.fill();
      }
      const N = 72; g.lineCap = 'round'; g.lineWidth = Math.max(1.5, (TAU * R / N) * 0.5);
      for (let i = 0; i < N; i++) {
        const a = (i / N) * TAU - Math.PI / 2 + t * 0.08;
        const len = H * (0.02 + 0.13 * (0.5 + 0.5 * Math.sin(i * 0.7 + t * 3)) * (0.5 + 0.5 * Math.sin(i * 0.23 - t * 1.7)) * (0.55 + pulse * 0.6));
        g.strokeStyle = P[2 + (i % 3)];
        g.beginPath(); g.moveTo(cx + Math.cos(a) * R * 1.08, cy + Math.sin(a) * R * 1.08); g.lineTo(cx + Math.cos(a) * (R * 1.08 + len), cy + Math.sin(a) * (R * 1.08 + len)); g.stroke();
      }
      const cg = g.createRadialGradient(cx, cy, 0, cx, cy, R); cg.addColorStop(0, rgba(P[2], 0.95)); cg.addColorStop(1, rgba(P[3], 0.9));
      g.fillStyle = cg; g.beginPath(); g.arc(cx, cy, R, 0, TAU); g.fill();
      g.fillStyle = rgba(P[0], 0.85); g.beginPath(); g.arc(cx, cy, R * 0.18, 0, TAU); g.fill();
    },
  },
  slides: {
    init: r => ({ blobs: Array.from({ length: 5 }, () => ({ x: r(), y: r(), r: 0.2 + r() * 0.3, ph: r() * TAU })) }),
    draw(g, W, H, t, P, d, v) {
      const slides = v.slides || [[v.title, '']], per = Math.max(7, v.dur / slides.length);
      const i = Math.max(0, Math.min(slides.length - 1, Math.floor(t / per))), local = t - i * per;
      const gr = g.createLinearGradient(0, 0, W, H); gr.addColorStop(0, P[0]); gr.addColorStop(1, P[1]);
      g.fillStyle = gr; g.fillRect(0, 0, W, H);
      d.blobs.forEach((b, k) => {
        const x = (b.x + Math.sin(t * 0.05 + b.ph) * 0.05) * W, y = (b.y + Math.cos(t * 0.04 + b.ph) * 0.05) * H, R = b.r * H * (1 + 0.05 * Math.sin(t * 0.3 + k));
        const rg = g.createRadialGradient(x, y, 0, x, y, R); rg.addColorStop(0, rgba(P[k % 2 ? 3 : 2], 0.14)); rg.addColorStop(1, rgba(P[k % 2 ? 3 : 2], 0));
        g.fillStyle = rg; g.fillRect(x - R, y - R, R * 2, R * 2);
      });
      const a = Math.min(1, local / 0.8, Math.max(0, (per - local) / 0.6)), rise = (1 - Math.min(1, local / 0.8)) * H * 0.02;
      g.globalAlpha = a; g.fillStyle = P[2]; g.textAlign = 'left'; g.textBaseline = 'alphabetic';
      const left = W * 0.09;
      g.fillStyle = P[3]; g.fillRect(left, H * 0.34 + rise, W * 0.05, Math.max(2, H * 0.008));
      g.fillStyle = P[2]; g.font = `700 ${Math.round(H * 0.085)}px -apple-system, "Inter", system-ui, sans-serif`;
      const lines = wrap(g, slides[i][0], W * 0.8);
      lines.forEach((ln, k) => g.fillText(ln, left, H * 0.46 + rise + k * H * 0.1));
      g.font = `400 ${Math.round(H * 0.042)}px -apple-system, "Inter", system-ui, sans-serif`; g.fillStyle = rgba(P[2], 0.72);
      g.fillText(slides[i][1], left, H * 0.46 + rise + lines.length * H * 0.1 + H * 0.02);
      g.globalAlpha = 1;
      for (let k = 0; k < slides.length; k++) { g.fillStyle = k === i ? P[3] : rgba(P[2], 0.2); g.beginPath(); g.arc(left + k * H * 0.035, H * 0.88, H * 0.009, 0, TAU); g.fill(); }
    },
  },
};
function wrap(g, text, max) {
  const out = []; let cur = '';
  for (const w of text.split(' ')) { const s = cur ? cur + ' ' + w : w; if (g.measureText(s).width > max && cur) { out.push(cur); cur = w; } else cur = s; }
  if (cur) out.push(cur);
  return out;
}
const sceneData = new Map();
export function drawFrame(g, W, H, v, t) {
  const sc = SCENES[v.scene] || SCENES.drift;
  if (!sceneData.has(v.id)) sceneData.set(v.id, sc.init(rng(v.seed)));
  g.save();
  sc.draw(g, W, H, t, v.palette, sceneData.get(v.id), v);
  g.restore();
}

const thumbs = new Map();
export function thumbnail(v, w = 320, h = 180) {
  const key = v.id + w;
  if (!thumbs.has(key)) {
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    drawFrame(c.getContext('2d'), w, h, v, v.scene === 'slides' ? 1.5 : v.dur * 0.37 % 97 + 13);
    thumbs.set(key, c.toDataURL('image/jpeg', 0.86));
  }
  return thumbs.get(key);
}

// ------------------------------------------------------------------ soundtrack
let AC = null;
function audio() {
  if (!AC) { try { AC = new (window.AudioContext || window.webkitAudioContext)(); } catch { return null; } }
  if (AC.state === 'suspended') AC.resume().catch(() => {});
  return AC;
}
const PROFILE = { waves: { noise: 'surf' }, rain: { noise: 'rain', pluck: 0.35 }, city: { noise: 'hiss', pluck: 0.5 }, aquarium: { noise: 'hiss', pluck: 0.25 }, bars: { kick: true, pluck: 0.6 }, synthwave: { kick: true, pluck: 0.5 }, drift: { pluck: 0.3 }, slides: { pluck: 0.2 }, space: { pluck: 0.25 }, forest: { pluck: 0.4 } };
const PENTA = [0, 2, 4, 7, 9, 12, 14, 16];
export class Soundtrack {
  constructor(v) { this.v = v; this.prof = PROFILE[v.scene] || {}; this.root = 45 + Math.floor(hash(v.seed, 5) * 12); this.bpm = 60 + Math.floor(hash(v.seed, 6) * 30); this.nodes = []; this.lastBeat = -1; }
  start(volume) {
    const a = audio(); if (!a) return;
    this.stop(true);
    const out = this.out = a.createGain(); out.gain.value = 0; out.connect(a.destination);
    this.setVolume(volume, 0.8);
    const f = m => 440 * 2 ** ((m - 69) / 12);
    const lp = a.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 700; lp.Q.value = 0.6;
    const pad = a.createGain(); pad.gain.value = this.prof.noise === 'surf' ? 0.05 : 0.11; lp.connect(pad); pad.connect(out);
    const lfo = a.createOscillator(), lfoG = a.createGain(); lfo.frequency.value = 0.07; lfoG.gain.value = 300; lfo.connect(lfoG); lfoG.connect(lp.frequency); lfo.start();
    this.nodes.push(lfo, out);
    for (const [k, iv] of [0, 7, 12, 16].entries()) for (const det of [-6, 6]) {
      const o = a.createOscillator(); o.type = k ? 'sine' : 'triangle'; o.frequency.value = f(this.root + iv); o.detune.value = det;
      const gn = a.createGain(); gn.gain.value = 0.25; o.connect(gn); gn.connect(lp); o.start(); this.nodes.push(o);
    }
    if (this.prof.noise) {
      const len = a.sampleRate * 2, buf = a.createBuffer(1, len, a.sampleRate), ch = buf.getChannelData(0), r = rng(this.v.seed);
      for (let i = 0; i < len; i++) ch[i] = r() * 2 - 1;
      const src = a.createBufferSource(); src.buffer = buf; src.loop = true;
      const bf = a.createBiquadFilter(); bf.type = this.prof.noise === 'rain' ? 'highpass' : 'lowpass'; bf.frequency.value = this.prof.noise === 'rain' ? 1800 : this.prof.noise === 'surf' ? 600 : 3000;
      const ng = a.createGain(); ng.gain.value = this.prof.noise === 'surf' ? 0.12 : this.prof.noise === 'rain' ? 0.05 : 0.012;
      src.connect(bf); bf.connect(ng); ng.connect(out); src.start();
      this.nodes.push(src);
      if (this.prof.noise === 'surf') { const l = a.createOscillator(), lg = a.createGain(); l.frequency.value = 0.11; lg.gain.value = 0.1; l.connect(lg); lg.connect(ng.gain); l.start(); this.nodes.push(l); }
    }
  }
  /** Called every frame with the video time; triggers plucks/kicks on beat boundaries. */
  tick(t, speed = 1) {
    if (!this.out || !AC) return;
    const beat = Math.floor(t * this.bpm / 60 * 2);
    if (beat === this.lastBeat) return;
    const skipped = beat !== this.lastBeat + 1; this.lastBeat = beat;
    if (skipped) return;
    const a = AC, now = a.currentTime;
    if (this.prof.kick && beat % 2 === 0) {
      const o = a.createOscillator(), gn = a.createGain();
      o.frequency.setValueAtTime(110, now); o.frequency.exponentialRampToValueAtTime(40, now + 0.18);
      gn.gain.setValueAtTime(0.35, now); gn.gain.exponentialRampToValueAtTime(0.001, now + 0.3);
      o.connect(gn); gn.connect(this.out); o.start(now); o.stop(now + 0.32);
    }
    if (this.prof.pluck && hash(this.v.seed, beat) < this.prof.pluck) {
      const o = a.createOscillator(), gn = a.createGain();
      o.type = 'triangle'; o.frequency.value = 440 * 2 ** ((this.root + 12 + PENTA[Math.floor(hash(beat, this.v.seed) * PENTA.length)] - 69) / 12);
      gn.gain.setValueAtTime(0.0001, now); gn.gain.exponentialRampToValueAtTime(0.09, now + 0.01); gn.gain.exponentialRampToValueAtTime(0.0001, now + 1.1);
      o.connect(gn); gn.connect(this.out); o.start(now); o.stop(now + 1.2);
    }
  }
  setVolume(v, ramp = 0.05) {
    if (!this.out || !AC) return;
    const g = this.out.gain, now = AC.currentTime;
    g.cancelScheduledValues(now); g.setValueAtTime(g.value, now); g.linearRampToValueAtTime((v / 100) ** 2 * 0.6, now + ramp);
  }
  stop(immediate = false) {
    if (!this.out || !AC) return;
    const out = this.out, nodes = this.nodes, now = AC.currentTime;
    this.out = null; this.nodes = []; this.lastBeat = -1;
    out.gain.cancelScheduledValues(now); out.gain.setValueAtTime(out.gain.value, now); out.gain.linearRampToValueAtTime(0, now + (immediate ? 0.02 : 0.25));
    setTimeout(() => { for (const n of nodes) { try { n.stop?.(); } catch { /* already stopped */ } try { n.disconnect(); } catch { /* */ } } }, immediate ? 60 : 320);
  }
}
