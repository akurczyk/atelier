// System settings: one source of truth, applied as CSS variables.
import { load, save } from './storage.js';
import { bus } from './bus.js';
import { wallpaperCSS, wallpapers } from './wallpapers.js';

export const defaults = {
  theme: 'light',          // light | dark | auto
  accent: '#2f7cf6',
  wallpaper: 'tiger',
  wallpaperColor: '#6f8fd6',
  fontSize: 15,
  gap: 12,
  translucency: 0.68,      // panel alpha (1 = opaque)
  screenRadius: 20,
  dwell: 150,              // hot corner dwell (ms)
  motion: true,
  reduceTransparency: false, // opaque materials, no blur (a11y.js sets <html data-transparency>)
  welcomeAtStartup: true, // open the welcome document (Atelier.pdf) in Preview on load
};

let state = { ...defaults, ...load('settings', {}) };
if (!wallpapers[state.wallpaper]) state.wallpaper = defaults.wallpaper; // a picture that was removed
const mq = window.matchMedia('(prefers-color-scheme: dark)');
mq.addEventListener?.('change', () => { if (state.theme !== 'auto') return; apply(); bus.emit('settings', { key: 'theme', value: 'auto' }); });

export const settings = {
  get: k => state[k],
  all: () => ({ ...state }),
  set(k, v) {
    if (state[k] === v) return;
    state[k] = v;
    apply();
    save('settings', state);
    bus.emit('settings', { key: k, value: v });
  },
  reset() {
    state = { ...defaults };
    apply();
    save('settings', state);
    bus.emit('settings', {});
  },
  resolvedTheme: () => (state.theme === 'auto' ? (mq.matches ? 'dark' : 'light') : state.theme),
};

export function apply() {
  const r = document.documentElement;
  r.dataset.theme = settings.resolvedTheme();
  r.dataset.motion = state.motion ? 'on' : 'off';
  const s = r.style;
  s.setProperty('--accent', state.accent);
  s.setProperty('--fs-base', state.fontSize + 'px');
  s.setProperty('--gap', state.gap + 'px');
  s.setProperty('--panel-alpha', String(state.translucency));
  s.setProperty('--screen-radius', state.screenRadius + 'px');
  s.setProperty('--dwell', state.dwell + 'ms');
  showWallpaper(wallpaperCSS(state.wallpaper, state.wallpaperColor, r.dataset.theme));
}

// The desktop picture is painted on a fresh layer each time it changes and cross-faded in; the old
// layer is removed afterwards. Replacing a large background in place can leave stale tiles on screen.
let shownWallpaper = null;
function showWallpaper(css) {
  const wp = document.getElementById('wallpaper');
  if (!wp || css === shownWallpaper) return;
  shownWallpaper = css;
  wp.style.background = 'none';
  const layer = document.createElement('div');
  layer.className = 'wp-layer';
  layer.style.background = css;
  const old = [...wp.children];
  if (!old.length) { wp.append(layer); return; }
  layer.style.opacity = '0';
  wp.append(layer);
  requestAnimationFrame(() => requestAnimationFrame(() => { layer.style.opacity = ''; }));
  const done = () => old.forEach(el => el.remove());
  layer.addEventListener('transitionend', done, { once: true });
  setTimeout(done, 900); // reduced motion (no transition) or a missed event
}
