// Date & time with the Atelier mark, bottom-left on the screen, above windows.
// White by default; when what lies behind it is light (a light window, a light
// wallpaper) it gets a thin dark outline (`.on-light`) so it stays legible.
import { h, rafThrottle } from './util.js';
import { bus } from './bus.js';
import { wm } from './wm.js';
import { settings } from './settings.js';
import { wallpapers, wallpaperCSS } from './wallpapers.js';

let el, text;
const SCALE = 4; // the wallpaper is sampled at 1/SCALE of its on-screen size

export function initClock(screen = document.getElementById('screen')) {
  text = h('span', { class: 'clock-text' });
  el = h('div', { id: 'clock', 'aria-live': 'off' }, logoMark(), text);
  screen.append(el);
  tick();
  setInterval(tick, 10_000);

  const update = rafThrottle(updateContrast);
  // after layout animations (open, zoom, minimize, snap) settle, check again
  let late;
  const updateSoon = () => { update(); clearTimeout(late); late = setTimeout(update, 380); };
  ['wm:change', 'wm:focus', 'wm:layout', 'wm:mode'].forEach(t => bus.on(t, updateSoon));
  bus.on('settings', ({ key } = {}) => {
    if (!key || key === 'wallpaper' || key === 'wallpaperColor') renderWallpaper();
    updateSoon();
  });
  // window moves/resizes only touch the element's style while dragging
  window.addEventListener('pointermove', () => { if (document.body.classList.contains('wm-dragging')) update(); }, { passive: true });
  window.addEventListener('resize', rafThrottle(renderWallpaper));
  renderWallpaper();
}

// The Atelier mark: a document sheet (folded corner) with a user on it — the favicon's
// geometry, white only: outlined sheet + fold, solid head and shoulders. The same shapes are
// drawn first in black, ~1px wider all round, as the on-light outline (its opacity follows --ck-o).
const MARK = [
  ['path', 'd="M8.75 4.25H19.5L25.75 10.5V25.25A2.5 2.5 0 0 1 23.25 27.75H8.75A2.5 2.5 0 0 1 6.25 25.25V6.75A2.5 2.5 0 0 1 8.75 4.25Z"', 2.5],
  ['path', 'd="M19.5 4.25V8.5A2 2 0 0 0 21.5 10.5H25.75"', 2.5],
  ['circle', 'cx="16" cy="13.75" r="3.6"', 0],
  ['path', 'd="M9.75 24.5C9.75 20.75 12.5 18.75 16 18.75S22.25 20.75 22.25 24.5Z"', 0],
];
function logoMark() {
  const O = 3.3; // outline: ~1px each side (the logo is 1.3em ≈ 22px for 36 viewBox units)
  const shape = ([tag, attrs, sw], color, extra) => sw
    ? `<${tag} ${attrs} fill="none" stroke="${color}" stroke-width="${sw + extra}"/>`
    : `<${tag} ${attrs} fill="${color}"${extra ? ` stroke="${color}" stroke-width="${extra}"` : ''}/>`;
  const s = new DOMParser().parseFromString(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="-2 -2 36 36" width="20" height="20" aria-hidden="true" class="clock-logo">' +
    '<g class="clock-logo-outline" stroke-linejoin="round" stroke-linecap="round">' + MARK.map(m => shape(m, '#000', O)).join('') + '</g>' +
    '<g stroke-linejoin="round">' + MARK.map(m => shape(m, '#fff', 0)).join('') + '</g></svg>', 'image/svg+xml').documentElement;
  return document.importNode(s, true);
}

function tick() {
  const d = new Date();
  const p = n => String(n).padStart(2, '0');
  text.textContent = `${p(d.getDate())}.${p(d.getMonth() + 1)}.${d.getFullYear()}  ${p(d.getHours())}:${p(d.getMinutes())}`;
}

// ---------------------------------------------------------------------------
// Wallpaper: rendered once (per wallpaper / viewport size) into a small canvas.
let wpCanvas = null, wpRect = null, wpToken = 0;

async function renderWallpaper() {
  const token = ++wpToken;
  const wp = document.getElementById('wallpaper');
  if (!wp) return;
  const r = wp.getBoundingClientRect();
  const w = Math.max(1, Math.round(r.width / SCALE)), hgt = Math.max(1, Math.round(r.height / SCALE));
  const id = settings.get('wallpaper'), color = settings.get('wallpaperColor');
  const css = wallpaperCSS(id, color);
  const c = document.createElement('canvas');
  c.width = w; c.height = hgt;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  let ok = false;
  try {
    const photo = /^\s*url\(\s*"?(?!data:)([^")]+)"?\s*\)/.exec(css || ''); // a photo layer (not an inline SVG)
    if (photo) {
      // Photo: fill with the fallback colour, then draw like `background-size: cover`, centred.
      const bg = /#[0-9a-f]{3,8}\b/i.exec(css.replace(photo[0], ''));
      if (bg) { ctx.fillStyle = bg[0]; ctx.fillRect(0, 0, w, hgt); }
      const img = await loadImage(new URL(photo[1], document.baseURI).href);
      const s = Math.max(w / img.naturalWidth, hgt / img.naturalHeight);
      const dw = img.naturalWidth * s, dh = img.naturalHeight * s;
      ctx.drawImage(img, (w - dw) / 2, (hgt - dh) / 2, dw, dh);
    } else {
      // Gradients / generated SVGs / solid colour: let the browser paint the CSS background via an SVG image.
      const esc = String(css).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${hgt}"><foreignObject width="100%" height="100%">` +
        `<div xmlns="http://www.w3.org/1999/xhtml" style="width:${w}px;height:${hgt}px;background:${esc}"></div></foreignObject></svg>`;
      const img = await loadImage('data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg));
      ctx.drawImage(img, 0, 0, w, hgt);
    }
    ctx.getImageData(0, 0, 1, 1); // throws if the canvas got tainted
    ok = true;
  } catch { /* fall back to the wallpaper's hint below */ }
  if (token !== wpToken) return;
  if (!ok) {
    const light = wallpapers[id]?.light ?? (id === 'solid' ? luminanceOf(color) > 0.55 : false);
    ctx.clearRect(0, 0, w, hgt);
    ctx.fillStyle = light ? '#eee' : '#333';
    ctx.fillRect(0, 0, w, hgt);
  }
  wpCanvas = c; wpRect = r;
  updateContrast();
}

function loadImage(src) {
  return new Promise((res, rej) => {
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => res(img);
    img.onerror = rej;
    img.src = src;
  });
}

function luminanceOf(color) {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(color || '').trim());
  if (!m) return 0;
  const n = parseInt(m[1], 16);
  return (0.2126 * (n >> 16) + 0.7152 * ((n >> 8) & 255) + 0.0722 * (n & 255)) / 255;
}

// ---------------------------------------------------------------------------
// Composite wallpaper + overlapping windows under the clock's content and measure it.
let probe = null;

function updateContrast() {
  if (!el || !wpCanvas) return;
  // the content box (logo + text), not the panel-wide flex container
  const parts = [...el.children].map(n => n.getBoundingClientRect());
  const box = {
    left: Math.min(...parts.map(p => p.left)) - 3, right: Math.max(...parts.map(p => p.right)) + 3,
    top: Math.min(...parts.map(p => p.top)) - 2, bottom: Math.max(...parts.map(p => p.bottom)) + 2,
  };
  const w = Math.max(1, Math.round((box.right - box.left) / SCALE)), hgt = Math.max(1, Math.round((box.bottom - box.top) / SCALE));
  probe ||= document.createElement('canvas');
  probe.width = w; probe.height = hgt;
  const ctx = probe.getContext('2d', { willReadFrequently: true });
  const sx = wpCanvas.width / wpRect.width, sy = wpCanvas.height / wpRect.height;
  ctx.drawImage(wpCanvas, (box.left - wpRect.left) * sx, (box.top - wpRect.top) * sy,
    (box.right - box.left) * sx, (box.bottom - box.top) * sy, 0, 0, w, hgt);

  // windows are opaque surfaces (white/grey in light theme, dark in dark theme)
  const winBg = getComputedStyle(document.documentElement).getPropertyValue('--bg-window').trim() || '#fff';
  const k = w / (box.right - box.left);
  for (const win of wm.visible().sort((a, b) => a.z - b.z)) {
    const r = win.el.getBoundingClientRect();
    const x0 = Math.max(r.left, box.left), x1 = Math.min(r.right, box.right);
    const y0 = Math.max(r.top, box.top), y1 = Math.min(r.bottom, box.bottom);
    if (x1 <= x0 || y1 <= y0) continue;
    ctx.fillStyle = getComputedStyle(win.el).backgroundColor;
    if (/rgba?\(0, 0, 0, 0\)|transparent/.test(ctx.fillStyle) || !ctx.fillStyle) ctx.fillStyle = winBg;
    ctx.fillRect((x0 - box.left) * k, (y0 - box.top) * k, (x1 - x0) * k, (y1 - y0) * k);
  }

  const d = ctx.getImageData(0, 0, w, hgt).data;
  let sum = 0, light = 0, n = 0;
  for (let i = 0; i < d.length; i += 4) {
    const y = (0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2]) / 255;
    sum += y; n++;
    if (y > 0.62) light++;
  }
  // light overall, or a sizeable light patch behind part of the text
  const isLight = n > 0 && (sum / n > 0.52 || light / n > 0.25);
  el.classList.toggle('on-light', isLight);
  el.dataset.bgLum = (sum / n).toFixed(2);
}
