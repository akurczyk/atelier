// System settings: one source of truth, applied as CSS variables.
import { load, save } from './storage.js';
import { bus } from './bus.js';
import { wallpaperCSS } from './wallpapers.js';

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
};

let state = { ...defaults, ...load('settings', {}) };
// One-time switch to the Tiger desktop picture for settings saved before it existed.
if (!state.tigerWallpaper) { state.wallpaper = 'tiger'; state.tigerWallpaper = true; save('settings', state); }
const mq = window.matchMedia('(prefers-color-scheme: dark)');
mq.addEventListener?.('change', () => state.theme === 'auto' && apply());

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
  const wp = document.getElementById('wallpaper');
  if (wp) wp.style.background = wallpaperCSS(state.wallpaper, state.wallpaperColor);
}
