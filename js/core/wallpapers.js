// Built-in wallpapers: CSS gradients and generated SVGs.
// An entry may carry `cssDark` (and `thumbDark`): a "dynamic" picture that follows the
// resolved system theme. SVGs use a 1600×1000 viewBox and are vector, so they stay
// crisp at any size (2880×1800 included); blur filters are kept to one small pass at most.
const svg = s => `url("data:image/svg+xml;charset=utf-8,${encodeURIComponent(s)}") center / cover no-repeat`;
const doc = (body, defs = '', bg = '') => svg(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1600 1000" preserveAspectRatio="xMidYMid slice"><defs>${defs}</defs>${bg}${body}</svg>`);

// ---- small helpers for the generated pictures ------------------------------
const f = n => Math.round(n * 10) / 10;
const rng = seed => () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
const hex = c => [1, 3, 5].map(i => parseInt(c.slice(i, i + 2), 16));
const mix = (a, b, t) => '#' + hex(a).map((v, i) => Math.round(v + (hex(b)[i] - v) * t).toString(16).padStart(2, '0')).join('');
const stops = list => list.map(([o, c, op = 1]) => `<stop offset="${o}" stop-color="${c}"${op < 1 ? ` stop-opacity="${op}"` : ''}/>`).join('');
const lin = (id, list, x1 = 0, y1 = 0, x2 = 0, y2 = 1) => `<linearGradient id="${id}" x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}">${stops(list)}</linearGradient>`;
const rad = (id, list, cx = 0.5, cy = 0.5, r = 0.5) => `<radialGradient id="${id}" cx="${cx}" cy="${cy}" r="${r}">${stops(list)}</radialGradient>`;
const sky = id => `<rect width="1600" height="1000" fill="url(#${id})"/>`;

/** Smooth cubic path through points (Catmull-Rom → Bézier). */
function smooth(pts, start = 'M') {
  let d = `${start}${f(pts[0][0])} ${f(pts[0][1])}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i - 1] || pts[i], p1 = pts[i], p2 = pts[i + 1], p3 = pts[i + 2] || p2;
    d += `C${f(p1[0] + (p2[0] - p0[0]) / 6)} ${f(p1[1] + (p2[1] - p0[1]) / 6)} ${f(p2[0] - (p3[0] - p1[0]) / 6)} ${f(p2[1] - (p3[1] - p1[1]) / 6)} ${f(p2[0])} ${f(p2[1])}`;
  }
  return d;
}
const sample = (fn, n = 14, x0 = -120, x1 = 1720) => Array.from({ length: n + 1 }, (_, i) => { const x = x0 + (x1 - x0) * i / n; return [x, fn(x)]; });
const below = pts => smooth(pts) + 'L1720 1100L-120 1100Z';
const band = (top, bottom) => smooth(top) + smooth([...bottom].reverse(), 'L') + 'Z';

/** Jagged mountain profile by midpoint displacement. */
function ridge(r, base, amp, rough = 0.52, levels = 7) {
  let pts = [base + (r() - 0.5) * amp, base + (r() - 0.5) * amp], d = amp;
  for (let l = 0; l < levels; l++) {
    const n = [];
    for (let i = 0; i < pts.length - 1; i++) n.push(pts[i], (pts[i] + pts[i + 1]) / 2 + (r() - 0.5) * d);
    n.push(pts[pts.length - 1]); pts = n; d *= rough;
  }
  return 'M0 1000' + pts.map((y, i) => `L${f(i * 1600 / (pts.length - 1))} ${f(y)}`).join('') + 'L1600 1000Z';
}

function stars(seed, n, maxY, color = '#fff', fade = true) {
  const r = rng(seed);
  return Array.from({ length: n }, () => {
    const y = r() * maxY, o = (fade ? 1 - y / maxY : 1) * (0.25 + r() * 0.75);
    return `<circle cx="${f(r() * 1600)}" cy="${f(y)}" r="${f(0.4 + r() * r() * 1.6)}" fill="${color}" opacity="${f(o * 10) / 10}"/>`;
  }).join('');
}

// ---- the pictures -----------------------------------------------------------

/** Aqua Ribbons: translucent bands of blue light sweeping across a glossy blue field. */
function aqua(dark) {
  const bg = dark ? [[0, '#1d5fc4'], [0.55, '#0a2c72'], [1, '#020c26']] : [[0, '#8fd0ff'], [0.5, '#2a7fea'], [1, '#0b3a9e']];
  const r = rng(dark ? 41 : 7);
  let body = '', glow = '';
  for (let i = 0; i < 7; i++) {
    const ph = i * 0.62 + r() * 0.4, k = 380 + i * 22, tilt = 0.32 + i * 0.015, off = 150 + i * 46;
    const mid = x => 760 - x * tilt + Math.sin(x / k + ph) * (120 + i * 8) + off - 200;
    const th = x => 14 + 70 * (0.5 + 0.5 * Math.sin(x / 290 + ph * 1.7)) * (1 - i * 0.07);
    const top = sample(x => mid(x) - th(x), 16), bot = sample(x => mid(x) + th(x), 16);
    const op = (dark ? 0.32 : 0.42) - i * 0.03;
    body += `<path d="${band(top, bot)}" fill="url(#r${i % 3})" opacity="${f(op * 100) / 100}"/>`;
    body += `<path d="${smooth(top)}" fill="none" stroke="#fff" stroke-width="${i % 2 ? 1.2 : 2}" opacity="${dark ? 0.35 : 0.55}"/>`;
    if (i < 4) glow += `<path d="${band(top, bot)}" fill="${i % 2 ? '#bff0ff' : '#ffffff'}"/>`;
  }
  const defs = rad('bg', bg, 0.62, 0.38, 0.85) +
    lin('r0', [[0, '#fff', 0], [0.35, '#fff', 0.85], [0.7, '#b8ecff', 0.6], [1, '#fff', 0]], 0, 0, 1, 0) +
    lin('r1', [[0, '#7fd8ff', 0], [0.45, '#d9f6ff', 0.9], [1, '#7fd8ff', 0]], 0, 0, 1, 0) +
    lin('r2', [[0, '#fff', 0], [0.6, '#fff', 0.7], [1, '#9fe0ff', 0]], 0, 0, 1, 0) +
    rad('sheen', [[0, '#fff', dark ? 0.18 : 0.45], [1, '#fff', 0]], 0.5, 0.5, 0.5) +
    `<filter id="soft" x="-10%" y="-20%" width="120%" height="140%"><feGaussianBlur stdDeviation="28"/></filter>`;
  return doc(`<ellipse cx="1050" cy="330" rx="760" ry="420" fill="url(#sheen)"/><g filter="url(#soft)" opacity="${dark ? 0.22 : 0.3}">${glow}</g>${body}`, defs, sky('bg'));
}

/** Nebula: violet and teal clouds glowing in deep space. */
function nebula() {
  const r = rng(1234);
  const clouds = [
    [520, 420, 620, 260, -18, '#7b2cbf', 0.7], [880, 520, 720, 300, -12, '#c2185b', 0.5], [1120, 380, 560, 240, -25, '#3a0ca3', 0.75],
    [700, 600, 520, 200, 8, '#4361ee', 0.55], [1250, 620, 480, 220, -30, '#0fa3b1', 0.45], [400, 300, 380, 180, -40, '#f72585', 0.22],
    [960, 450, 300, 120, -15, '#ffd6ff', 0.28], [760, 470, 220, 90, -20, '#ffffff', 0.18],
  ].map(([cx, cy, rx, ry, a, c, o], i) => `<ellipse cx="${cx}" cy="${cy}" rx="${rx}" ry="${ry}" transform="rotate(${a} ${cx} ${cy})" fill="url(#n${i})" opacity="${o}"/>`);
  const defs = rad('bg', [[0, '#120c2e'], [0.6, '#070616'], [1, '#020208']], 0.55, 0.45, 0.8) +
    ['#7b2cbf', '#c2185b', '#3a0ca3', '#4361ee', '#0fa3b1', '#f72585', '#ffd6ff', '#ffffff'].map((c, i) => rad('n' + i, [[0, c], [0.45, c, 0.55], [1, c, 0]])).join('') +
    rad('star', [[0, '#fff'], [0.15, '#eef', 0.8], [1, '#ccd', 0]]);
  const bright = Array.from({ length: 9 }, () => `<circle cx="${f(r() * 1600)}" cy="${f(r() * 1000)}" r="${f(6 + r() * 8)}" fill="url(#star)"/>`).join('');
  return doc(clouds.join('') + stars(99, 340, 1000, '#fff', false) + bright, defs, sky('bg'));
}

/** First Light: layered mountain ranges in morning haze (light) or blue hour (dark). */
function mountains(dark) {
  const r = rng(dark ? 2024 : 2024);
  const P = dark
    ? { sky: [[0, '#070d24'], [0.45, '#1b2450'], [0.7, '#3d3a6e'], [1, '#5a4a7a']], far: '#383a68', near: '#080c1a', haze: '#5a4f84' }
    : { sky: [[0, '#8fb1d9'], [0.4, '#c9d3e6'], [0.62, '#f6d8c8'], [0.8, '#fbe6c4'], [1, '#fbe6c4']], far: '#cbb6d2', near: '#29304e', haze: '#f7d8cc' };
  const layers = 7;
  let defs = lin('sky', P.sky) + rad('sun', dark ? [[0, '#f4f1ff', 0.9], [0.08, '#dcd6ff', 0.35], [1, '#9a8cd0', 0]] : [[0, '#fffaf0'], [0.1, '#fff1d6', 0.9], [0.4, '#ffd9b0', 0.35], [1, '#ffd2a8', 0]]);
  let body = dark ? stars(77, 220, 520) + `<circle cx="1180" cy="190" r="200" fill="url(#sun)"/><circle cx="1180" cy="190" r="16" fill="#f4f1ff" opacity=".95"/>`
    : `<circle cx="1060" cy="540" r="560" fill="url(#sun)"/>`;
  // Each range fades into haze toward its foot (gradient in user space), so ranges separate like layers of mist.
  for (let i = 0; i < layers; i++) {
    const t = i / (layers - 1), c = mix(P.far, P.near, Math.pow(t, 0.9)), base = 520 + i * 66, amp = 300 - i * 30;
    defs += `<linearGradient id="m${i}" x1="0" y1="${f(base - amp * 0.55)}" x2="0" y2="${f(base + 120)}" gradientUnits="userSpaceOnUse">${stops([[0, c], [1, mix(c, P.haze, (dark ? 0.45 : 0.6) - 0.35 * t)]])}</linearGradient>`;
    body += `<path d="${ridge(r, base, amp, 0.5 + t * 0.05)}" fill="url(#m${i})"/>`;
  }
  return doc(body, defs, sky('sky'));
}

/** Rolling Hills: soft pastel hills under a hazy sky. */
function hills(dark) {
  const P = dark
    ? { sky: [[0, '#14163a'], [0.55, '#40336a'], [1, '#8c5c86']], cols: ['#73568e', '#5e4d8c', '#434c84', '#33456c', '#253552', '#18253c'], sun: '#ffd9c2', shade: '#05070f' }
    : { sky: [[0, '#c4dcf6'], [0.5, '#f6dce8'], [1, '#fdeedd']], cols: ['#f0bfd2', '#d7b2ec', '#aebdf2', '#94cfe4', '#94d4ae', '#c4e08e'], sun: '#fff6e6', shade: '#4a3a6a' };
  let defs = lin('sky', P.sky) + rad('sun', [[0, P.sun, dark ? 0.85 : 1], [0.2, P.sun, dark ? 0.25 : 0.6], [1, P.sun, 0]]) +
    `<filter id="sh" x="-5%" y="-15%" width="110%" height="130%"><feGaussianBlur stdDeviation="18"/></filter>`;
  let body = `<circle cx="1040" cy="${dark ? 260 : 330}" r="380" fill="url(#sun)"/>` + (dark ? stars(31, 120, 420) : '');
  P.cols.forEach((c, i) => {
    const base = 500 + i * 88, a = 95 - i * 6, k = 540 - i * 34, ph = i * 1.9;
    const pts = sample(x => base + Math.sin(x / k + ph) * a + Math.sin(x / (k * 0.43) + ph * 2.3) * a * 0.3, 18);
    defs += lin('h' + i, [[0, mix(c, '#ffffff', dark ? 0.1 : 0.3)], [0.5, c], [1, mix(c, P.shade, dark ? 0.35 : 0.12)]]);
    if (i) body += `<path d="${below(pts.map(([x, y]) => [x, y - 12]))}" fill="${P.shade}" opacity="${dark ? 0.45 : 0.16}" filter="url(#sh)"/>`;
    body += `<path d="${below(pts)}" fill="url(#h${i})"/>`;
  });
  return doc(body, defs, sky('sky'));
}

/** Flowing colour waves (Tide = cool, Ember = warm). Each band casts one soft blurred shadow. */
function flow(P, seed) {
  const r = rng(seed);
  let defs = lin('bg', P.bg, 0, 0, 1, 1) + `<filter id="sh" x="-5%" y="-15%" width="110%" height="130%"><feGaussianBlur stdDeviation="16"/></filter>`, body = '';
  const n = P.cols.length;
  for (let i = 0; i < n; i++) {
    const ph = r() * 6, base = (P.base ?? 60) + i * ((P.span ?? 900) / n), amp = (120 + r() * 70) * (P.amp ?? 1), k = (260 + r() * 140) * (P.k ?? 1);
    const pts = sample(x => base + x * (P.tilt ?? 0.2) + Math.sin(x / k + ph) * amp + Math.sin(x / (k * 0.47) + ph * 1.3) * amp * 0.3, 18);
    const [a, b] = P.cols[i];
    defs += lin('w' + i, [[0, mix(a, '#ffffff', P.lift)], [0.35, a], [1, b]], 0.1, 0, 0.5, 1);
    body += `<path d="${below(pts.map(([x, y]) => [x, y - 14]))}" fill="${P.shadow}" opacity="${P.shadowOp}" filter="url(#sh)"/>`;
    body += `<path d="${below(pts)}" fill="url(#w${i})"/>`;
    body += `<path d="${smooth(pts)}" fill="none" stroke="#fff" stroke-width="1.5" opacity="${P.edge}"/>`;
  }
  return doc(body, defs, sky('bg'));
}
const tide = dark => flow(dark
  ? { bg: [[0, '#04101f'], [1, '#0a1f3a']], cols: [['#0d3557', '#0b2a4a'], ['#0f4c70', '#0c3858'], ['#126a8c', '#0d4a72'], ['#1b6fb0', '#164e94'], ['#2257b8', '#1a3c8c'], ['#1d3584', '#131f5a']], lift: 0.1, shadow: '#000610', shadowOp: 0.55, edge: 0.1 }
  : { bg: [[0, '#f2f8fc'], [1, '#dcecf6']], cols: [['#c4ebf4', '#a4dbeb'], ['#8ad6ea', '#5cc0e2'], ['#4fb8e2', '#2f97da'], ['#3b8fea', '#2d6fdc'], ['#3462d8', '#2747b8'], ['#2a3fa8', '#1c2a7c']], lift: 0.25, shadow: '#0a2f66', shadowOp: 0.3, edge: 0.45 }, 11);
const ember = dark => flow(dark
  ? { bg: [[0, '#16070f'], [1, '#240b16']], cols: [['#4a1028', '#3a0c20'], ['#7a1e34', '#5c162c'], ['#a8322e', '#7e2228'], ['#d0582a', '#a63c24'], ['#e88a2e', '#c4602a'], ['#f2b04a', '#d8842e']], lift: 0.08, shadow: '#080004', shadowOp: 0.55, edge: 0.12 }
  : { bg: [[0, '#fff6ec'], [1, '#ffe8d8']], cols: [['#ffd9b8', '#ffc7a0'], ['#ffb48a', '#ff9878'], ['#ff8a5e', '#ff6a5c'], ['#ff6450', '#ee4a72'], ['#e4447c', '#b8348a'], ['#a8307e', '#6e2470']], lift: 0.25, shadow: '#7a1a24', shadowOp: 0.28, edge: 0.45 }, 23);

/** Bloom: big translucent colour petals overlapping (multiply on white, screen on black). */
function bloom(dark) {
  const clusters = [
    [330, 980, 560, ['#2f6bff', '#22c1ff', '#6b4dff', '#18a0ff'], -95, 8],
    [1330, 60, 520, ['#ff3d7f', '#ff8a2a', '#ffc820', '#ff5a5a'], 85, 8],
    [1560, 1010, 330, ['#25c45a', '#9be04a', '#10b4a0'], 175, 6],
    [-40, 40, 300, ['#a64dff', '#ff4dc4', '#5c6bff'], -10, 6],
  ];
  let defs = '', body = '', g = 0;
  for (const [cx, cy, len, cols, rot, n] of clusters) {
    for (let p = 0; p < n; p++) {
      const c = cols[p % cols.length], a = rot + (p - (n - 1) / 2) * (150 / n), id = 'p' + g++;
      defs += lin(id, [[0, c, 1], [0.6, c, dark ? 0.8 : 0.75], [1, mix(c, dark ? '#000000' : '#ffffff', 0.3), dark ? 0.35 : 0.45]], 0, 0, 1, 0);
      body += `<ellipse cx="${cx + len * 0.55}" cy="${cy}" rx="${len * 0.55}" ry="${len * 0.17}" transform="rotate(${f(a)} ${cx} ${cy})" fill="url(#${id})"/>`;
    }
  }
  defs += rad('vig', dark ? [[0, '#16161e'], [1, '#050507']] : [[0, '#ffffff'], [1, '#eef0f5']], 0.5, 0.5, 0.75);
  return doc(`<g style="mix-blend-mode:${dark ? 'screen' : 'multiply'}">${body}</g>`, defs, sky('vig'));
}

/** Graphite Folds: long, gentle folded sheets in silver (light) or space grey (dark). */
const folds = dark => flow(dark
  ? { bg: [[0, '#2b2d33'], [1, '#141519']], cols: [['#3a3d44', '#2a2c32'], ['#34373e', '#24262b'], ['#2f3238', '#1f2125'], ['#2a2c32', '#1a1b1f'], ['#25272c', '#151619'], ['#202226', '#111214']], lift: 0.12, shadow: '#000000', shadowOp: 0.6, edge: 0.08, tilt: -0.22, k: 1.9, amp: 0.8, base: 220, span: 900 }
  : { bg: [[0, '#f7f8fa'], [1, '#e2e4e9']], cols: [['#f3f4f6', '#dfe1e6'], ['#eceef1', '#d6d9df'], ['#e4e6ea', '#cdd0d7'], ['#dcdfe4', '#c4c8d0'], ['#d3d6dc', '#babec7'], ['#c9cdd4', '#afb4be']], lift: 0.6, shadow: '#2a3040', shadowOp: 0.22, edge: 0.9, tilt: -0.22, k: 1.9, amp: 0.8, base: 220, span: 900 }, 5);

/** Evening Sea: the sun meeting the horizon (light) or a moonlit sea after dusk (dark). */
function sea(dark) {
  const H = 600, r = rng(dark ? 88 : 17);
  const P = dark
    ? { sky: [[0, '#060b22'], [0.6, '#1d1f4a'], [0.88, '#4a2e5e'], [1, '#a3506a']], sea: [[0, '#2a2348'], [1, '#05081a']], glow: '#e8e6ff', sx: 1080, sy: 210, gr: 260, path: '#eceaff' }
    : { sky: [[0, '#2f4a8a'], [0.45, '#8a6aa8'], [0.75, '#f08a6a'], [0.92, '#ffc278'], [1, '#ffe2a0']], sea: [[0, '#b27a8c'], [0.08, '#7a5684'], [0.35, '#3c3a6e'], [1, '#121838']], glow: '#fff1c8', sx: 820, sy: H, gr: 620, path: '#ffe4a8' };
  let defs = `<linearGradient id="sky" x1="0" y1="0" x2="0" y2="${H}" gradientUnits="userSpaceOnUse">${stops(P.sky)}</linearGradient>` +
    `<linearGradient id="sea" x1="0" y1="${H}" x2="0" y2="1000" gradientUnits="userSpaceOnUse">${stops(P.sea)}</linearGradient>` +
    rad('glow', [[0, P.glow, 0.95], [0.12, P.glow, 0.55], [0.5, P.glow, 0.12], [1, P.glow, 0]]);
  let body = `<rect width="1600" height="${H}" fill="url(#sky)"/>`;
  if (dark) body += stars(5, 160, 480);
  body += `<circle cx="${P.sx}" cy="${P.sy}" r="${P.gr}" fill="url(#glow)"/>`;
  body += dark ? `<circle cx="${P.sx}" cy="${P.sy}" r="22" fill="#f6f4ff"/>` : `<circle cx="${P.sx}" cy="${H}" r="58" fill="#fff4d8"/>`;
  body += `<rect y="${H}" width="1600" height="${1000 - H}" fill="url(#sea)"/>`;
  // Horizontal glints: a path of light on the water, widening toward the viewer.
  for (let i = 0; i < 70; i++) {
    const t = r(), y = H + 4 + t * t * (1000 - H), w = (dark ? 30 : 60) + t * (dark ? 260 : 420) * (0.4 + r() * 0.6);
    const x = P.sx + (r() - 0.5) * w * 0.6 - w / 2;
    body += `<rect x="${f(x)}" y="${f(y)}" width="${f(w)}" height="${f(1 + t * 2.5)}" rx="1.5" fill="${P.path}" opacity="${f((0.95 - t * 0.55) * (0.5 + r() * 0.5) * 100) / 100}"/>`;
  }
  for (let i = 0; i < 26; i++) {
    const y = H + 10 + Math.pow(i / 26, 1.6) * (1000 - H), x = r() * 1600, w = 80 + r() * 260;
    body += `<rect x="${f(x)}" y="${f(y)}" width="${f(w)}" height="1.2" fill="#fff" opacity="${dark ? 0.05 : 0.08}"/>`;
  }
  return doc(body, defs);
}

const dunes = svg(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1600 1000" preserveAspectRatio="xMidYMid slice"><defs><linearGradient id="a" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fde6cf"/><stop offset="1" stop-color="#f7c6a3"/></linearGradient></defs><rect width="1600" height="1000" fill="url(#a)"/><path d="M0 560C260 480 420 620 720 560S1250 430 1600 520V1000H0Z" fill="#f2b48e"/><path d="M0 700C300 620 560 760 860 690S1350 600 1600 660V1000H0Z" fill="#e79a77"/><path d="M0 840C340 760 640 880 980 820S1420 760 1600 800V1000H0Z" fill="#d27f64"/></svg>`);

const ridges = svg(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1600 1000" preserveAspectRatio="xMidYMid slice"><defs><linearGradient id="a" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#0f1b33"/><stop offset="1" stop-color="#27406b"/></linearGradient></defs><rect width="1600" height="1000" fill="url(#a)"/><circle cx="1180" cy="300" r="90" fill="#f6e7c1" opacity=".85"/><path d="M0 640 220 480 380 580 600 400 820 560 1020 440 1240 600 1420 500 1600 580V1000H0Z" fill="#2f4b7c"/><path d="M0 760 260 620 470 720 700 600 940 740 1180 640 1400 730 1600 680V1000H0Z" fill="#22385f"/><path d="M0 880 300 780 560 860 840 770 1120 870 1380 800 1600 850V1000H0Z" fill="#172a49"/></svg>`);

const waves = svg(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1600 1000" preserveAspectRatio="xMidYMid slice"><rect width="1600" height="1000" fill="#dff1f4"/>${Array.from({ length: 14 }, (_, i) => `<path d="M0 ${120 + i * 70}C200 ${80 + i * 70} 400 ${160 + i * 70} 800 ${120 + i * 70}S1400 ${80 + i * 70} 1600 ${120 + i * 70}" fill="none" stroke="hsl(${185 + i * 3} 60% ${70 - i * 2.4}%)" stroke-width="22" stroke-linecap="round" opacity=".75"/>`).join('')}</svg>`);

// Dynamic pictures are generated lazily (first use), so module load stays cheap.
const lazy = (fn, arg) => { let v; return () => (v ??= fn(arg)); };
const dyn = (name, fn) => ({ name, css: lazy(fn, false), cssDark: lazy(fn, true) });

export const wallpapers = {
  tiger: { name: 'Tiger', css: 'url("assets/tiger.jpg") center / cover no-repeat, #3f7fdc', thumb: 'url("assets/tiger-thumb.jpg") center / cover' },
  'aqua-ribbons': dyn('Aqua Ribbons', aqua),
  nebula: { name: 'Nebula', css: lazy(nebula) },
  'first-light': dyn('First Light', mountains),
  'rolling-hills': dyn('Rolling Hills', hills),
  tide: dyn('Tide', tide),
  'ember-waves': dyn('Ember Waves', ember),
  bloom: dyn('Bloom', bloom),
  'graphite-folds': dyn('Graphite Folds', folds),
  'evening-sea': dyn('Evening Sea', sea),
  aurora: { name: 'Aurora', css: 'radial-gradient(at 18% 22%, #a9c7ff 0, transparent 52%), radial-gradient(at 82% 12%, #ffc9e4 0, transparent 46%), radial-gradient(at 72% 82%, #b8f0e0 0, transparent 52%), radial-gradient(at 8% 92%, #ffe2b2 0, transparent 50%), #e3e8f6' },
  dusk: { name: 'Dusk', css: 'radial-gradient(at 80% 0%, #ff9f7a 0, transparent 55%), radial-gradient(at 10% 100%, #5b3fa8 0, transparent 60%), linear-gradient(160deg, #2a2156 0%, #7c3a77 55%, #f08a5d 100%)' },
  ocean: { name: 'Ocean', css: 'radial-gradient(at 30% 20%, #7fd6ff 0, transparent 50%), radial-gradient(at 80% 90%, #2944a8 0, transparent 60%), linear-gradient(135deg, #1b6fb0, #0e2a63)' },
  meadow: { name: 'Meadow', css: 'radial-gradient(at 20% 80%, #c6e6a3 0, transparent 55%), radial-gradient(at 85% 20%, #fff2b8 0, transparent 45%), linear-gradient(150deg, #e9f5d9, #b5d99c)' },
  graphite: { name: 'Graphite', css: 'radial-gradient(at 75% 15%, #4a4f5c 0, transparent 50%), radial-gradient(at 15% 85%, #2b2f3a 0, transparent 60%), linear-gradient(160deg, #23262e, #111216)' },
  dunes: { name: 'Dunes', css: dunes },
  ridges: { name: 'Ridges', css: ridges },
  waves: { name: 'Waves', css: waves },
  solid: { name: 'Color', css: null },
};

const val = v => (typeof v === 'function' ? v() : v);

/** True when the picture has a dark variant that follows the system theme. */
export const isDynamic = id => !!wallpapers[id]?.cssDark;

/** Full-size background for `id`; `theme` ('light' | 'dark') picks a dynamic picture's variant. */
export function wallpaperCSS(id, color, theme = 'light') {
  const w = wallpapers[id];
  if (id === 'solid' || !w) {
    const c = color || '#6f8fd6';
    return `radial-gradient(at 30% 20%, color-mix(in srgb, ${c} 70%, white) 0, transparent 60%), ${c}`;
  }
  return val((theme === 'dark' && w.cssDark) || w.css);
}

/** Small preview for galleries, so the full-size photo isn't decoded for a thumbnail. */
export function wallpaperThumb(id, color, theme = 'light') {
  const w = wallpapers[id];
  return val((theme === 'dark' && w?.thumbDark) || w?.thumb) || wallpaperCSS(id, color, theme);
}
