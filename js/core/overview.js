// All Windows (Dock button or bottom-right hot corner): the real windows zoom out
// (transform/scale) into a grid, Mission Control style. A color filter at the top shows
// only windows of one color. Click a window to go there; Esc or the background closes.
// Minimized windows stay in the Dock. While dragging an object the view is
// "spring-loaded": hovering a thumbnail for ~600 ms switches to that window.
import { h } from './util.js';
import { bus } from './bus.js';
import { wm, WINDOW_COLORS } from './wm.js';
import { icon } from './icons.js';
import { appIcon } from './appicons.js';
import { dnd, refreshDropTarget } from './dnd.js';
import { closePopover } from './popover.js';

let layer, isOpen = false, slots = new Map(), springTimer = null, unsub = [];
// Filters: any combination of colors (incl. 'none') and apps. Nothing selected = everything.
const colorFilter = new Set(), appFilter = new Set();
const SPRING_MS = 600;

export const overview = {
  init() {
    layer = h('div', { class: 'ov-layer' });
    wm.workspace().append(layer);
    layer.addEventListener('pointerdown', e => { if (!e.target.closest('.ov-filter')) close(); });
  },
  open, close, toggle: o => (isOpen ? close() : open(o)), isOpen: () => isOpen,
};

function open() {
  if (isOpen) return;
  import('./launcher.js').then(m => m.launcher.isOpen() && m.launcher.close());
  closePopover();
  isOpen = true;
  colorFilter.clear(); appFilter.clear();
  document.activeElement?.blur?.();
  document.body.classList.add('overview-open');
  build();
  requestAnimationFrame(() => layer.classList.add('show'));
  wm.workspace().addEventListener('pointerdown', onPointerDown, true);
  window.addEventListener('keydown', onKey, true);
  unsub = [bus.on('wm:change', () => isOpen && build())];
}

function close(focusId) {
  if (!isOpen) return;
  isOpen = false;
  clearTimeout(springTimer);
  if (focusId) wm.focus(focusId);
  document.body.classList.remove('overview-open');
  layer.classList.remove('show');
  for (const w of wm.list()) {
    w.el.style.transform = '';
    w.el.style.removeProperty('--ov-s');
    w.el.classList.remove('ov-hidden');
    dnd.unregister(w.el);
  }
  wm.workspace().removeEventListener('pointerdown', onPointerDown, true);
  window.removeEventListener('keydown', onKey, true);
  unsub.forEach(u => u());
  setTimeout(() => { if (!isOpen) layer.replaceChildren(); }, 320);
  // a drag in progress continues against the normal desktop
  setTimeout(refreshDropTarget, 30);
}

function onKey(e) {
  if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); }
}

// ---------------------------------------------------------------------------
function computeLayout() {
  const W = innerWidth, H = innerHeight;
  const box = { x: 48, y: 76, w: W - 96, h: H - 116 };
  const a = wm.area();
  const list = shown(); // stable (opening) order
  const place = new Map();
  const n = list.length;
  if (!n) return place;
  const LABEL = 28, P = 24;
  let bestC = 1, bestS = 0;
  for (let c = 1; c <= n; c++) {
    const r = Math.ceil(n / c);
    const cw = (box.w - (c - 1) * P) / c, ch = (box.h - (r - 1) * P) / r - LABEL;
    const s = Math.min(cw / a.w, ch / a.h);
    if (s > bestS) { bestS = s; bestC = c; }
  }
  const c = bestC, rows = Math.ceil(n / c);
  const cw = (box.w - (c - 1) * P) / c, ch = (box.h - (rows - 1) * P) / rows;
  list.forEach((w, i) => {
    const col = i % c, row = Math.floor(i / c);
    const inRow = Math.min(c, n - row * c);
    const base = w.mode === 'max' ? { x: 0, y: 0, w: a.w, h: a.h } : w.rect;
    const s = Math.min(cw / base.w, (ch - LABEL) / base.h, 0.7);
    const tw = base.w * s, th = base.h * s;
    const rowOffset = (c - inRow) * (cw + P) / 2;
    place.set(w.id, {
      x: box.x + rowOffset + col * (cw + P) + (cw - tw) / 2,
      y: box.y + row * (ch + P) + (ch - LABEL - th) / 2,
      w: tw, h: th, s, base,
    });
  });
  return place;
}

const matches = w => (!colorFilter.size || colorFilter.has(w.color || 'none')) && (!appFilter.size || appFilter.has(w.appId));
const shown = () => wm.visible().filter(matches);

function filterBar() {
  const vis = wm.visible();
  const used = [...new Set(vis.map(w => w.color).filter(Boolean))];
  const hasNone = vis.some(w => !w.color);
  const appsOpen = [...new Map(vis.map(w => [w.appId, w.app])).values()];
  const toggle = (set, v) => e => { e.stopPropagation(); set.has(v) ? set.delete(v) : set.add(v); build(); };
  const count = pred => vis.filter(pred).length;
  const colorBtn = (value, title) => {
    const b = h('button', {
      class: 'swatch ov-swatch' + (value === 'none' ? ' none' : '') + (colorFilter.has(value) ? ' active' : ''),
      style: value === 'none' ? null : { '--c': value },
      title: `${title} — ${count(w => (w.color || 'none') === value)} window(s)`, 'aria-pressed': String(colorFilter.has(value)),
    });
    b.addEventListener('click', toggle(colorFilter, value));
    return b;
  };
  const appBtn = app => {
    const b = h('button', { class: 'ov-app' + (appFilter.has(app.id) ? ' on' : ''), title: `${app.name} — ${count(w => w.appId === app.id)} window(s)`, 'aria-pressed': String(appFilter.has(app.id)) }, appIcon(app, 22));
    b.addEventListener('click', toggle(appFilter, app.id));
    return b;
  };
  const showColors = used.length > 0;
  return h('div', { class: 'ov-filter', role: 'toolbar', 'aria-label': 'Filter windows' },
    showColors ? h('div', { class: 'ov-group-f' },
      hasNone ? colorBtn('none', 'No color') : null,
      used.map(c => colorBtn(c, WINDOW_COLORS.find(x => x.color === c)?.name || 'Custom color'))) : null,
    showColors && appsOpen.length > 1 ? h('span', { class: 'ov-div' }) : null,
    appsOpen.length > 1 ? h('div', { class: 'ov-group-f' }, appsOpen.map(appBtn)) : null);
}

function build() {
  // drop filters whose color/app is gone
  const vis = wm.visible();
  for (const c of [...colorFilter]) if (!vis.some(w => (w.color || 'none') === c)) colorFilter.delete(c);
  for (const a of [...appFilter]) if (!vis.some(w => w.appId === a)) appFilter.delete(a);
  const place = computeLayout();
  const wsr = wm.workspace().getBoundingClientRect();
  Object.assign(layer.style, { left: -wsr.left + 'px', top: -wsr.top + 'px', width: innerWidth + 'px', height: innerHeight + 'px' });
  layer.replaceChildren(
    h('div', { class: 'ov-title' }, !vis.length ? 'No open windows'
      : colorFilter.size || appFilter.size ? (shown().length ? `${shown().length} of ${vis.length} windows` : 'No windows match') + ' — click a filter again to clear it' : 'All Windows — click one to go there'),
    wm.visible().length ? filterBar() : null);
  slots = place;
  for (const w of wm.list()) {
    const p = place.get(w.id);
    w.el.classList.toggle('ov-hidden', !p && !w.minimized);
    dnd.unregister(w.el);
    if (!p) continue;
    const tx = p.x - wsr.left - p.base.x, ty = p.y - wsr.top - p.base.y;
    w.el.style.setProperty('--ov-s', p.s);
    w.el.style.transform = `translate(${tx}px, ${ty}px) scale(${p.s})`;
    layer.append(h('div', { class: 'ov-label', style: { left: p.x + 'px', top: p.y + p.h + 8 + 'px', width: p.w + 'px' } },
      h('span', null, w.color ? h('i', { class: 'dot', style: { '--gc': w.color } }) : null, w.title)));
    // spring-loading while dragging an object
    dnd.register(w.el, {
      accepts: () => true,
      onEnter: () => { clearTimeout(springTimer); springTimer = setTimeout(() => close(w.id), SPRING_MS); },
      onLeave: () => clearTimeout(springTimer),
      onDrop: pl => { clearTimeout(springTimer); close(w.id); wm.deliver(w.id, pl); },
    });
  }
}

// Click a thumbnail → go there.
function onPointerDown(e) {
  const wel = e.target.closest?.('.window');
  if (!wel || e.button !== 0) return;
  e.stopPropagation();
  e.preventDefault();
  if (slots.has(wel.dataset.id)) close(wel.dataset.id);
}
