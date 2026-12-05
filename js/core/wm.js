// Window manager: floating windows (maximize on demand), move, resize, edge/corner snap
// zones, magnetic edges, per-window colors, focus & z-order.
// The desktop starts empty on every load: window layout is not persisted.
import { h, uid, clamp } from './util.js';
import { bus } from './bus.js';
import { settings } from './settings.js';
import { apps, appForNode } from './apps.js';
import { icon } from './icons.js';
import { appIcon } from './appicons.js';
import { vfs } from './vfs.js';
import { zoneFor, zoneRect, magnetMove, magnetEdges } from './snapping.js';
import { dnd } from './dnd.js';
import * as sheets from './sheet.js';
import { showPopover, closePopover } from './popover.js';
import { isInternalLink, openLink } from './links.js';
import { restoreWindowSet } from './windowsets.js';
import { openNotice } from './notify.js';

/** Colors a window can wear (null = no color). */
export const WINDOW_COLORS = [
  { color: '#3b82f6', name: 'Blue' }, { color: '#8b5cf6', name: 'Purple' }, { color: '#ec4899', name: 'Pink' },
  { color: '#ef4444', name: 'Red' }, { color: '#f97316', name: 'Orange' }, { color: '#eab308', name: 'Yellow' },
  { color: '#10b981', name: 'Green' }, { color: '#06b6d4', name: 'Teal' }, { color: '#64748b', name: 'Graphite' },
];

const wins = new Map();
let ws, preview, zTop = 10, activeId = null;
const MIN_W = 320, MIN_H = 200, TITLE_H = 40;

const gap = () => settings.get('gap');
const area = () => ({ w: ws.clientWidth, h: ws.clientHeight });
const overviewOpen = () => document.body.classList.contains('overview-open');

export const wm = {
  init(el) {
    ws = el;
    preview = h('div', { class: 'snap-preview' });
    ws.append(preview);
    // Clicking empty desktop makes the desktop active (the inspector shows the desktop).
    ws.addEventListener('pointerdown', e => { if (e.target === ws) deactivate(); });
    document.getElementById('wallpaper')?.addEventListener('pointerdown', () => deactivate());
    new ResizeObserver(() => relayoutAll()).observe(ws);
    bus.on('open-payload', ({ payload }) => openPayload(payload));
    // Clicking into an iframe doesn't bubble a pointerdown to us: detect via window blur.
    window.addEventListener('blur', () => setTimeout(() => {
      const a = document.activeElement;
      if (a?.tagName === 'IFRAME') { const w = a.closest('.window'); if (w) focus(w.dataset.id, { fromPointer: true }); }
    }));
  },
  open, close, focus, deactivate, toggleMax, snapTo, setColor, colorPopover, minimize, unminimize,
  /** Set by the Dock: the screen rect a minimized window flies into. */
  minimizeTarget: null,
  openNode, openPayload, openURL: url => openURLish(url), deliver, persist, layout,
  get: id => wins.get(id),
  list: () => [...wins.values()],
  visible: () => [...wins.values()].filter(w => !w.minimized),
  active: () => wins.get(activeId) || null,
  area: () => area(),
  workspace: () => ws,
};

// ---------------------------------------------------------------------------
function defaultRect(app, a) {
  const w = Math.min(app.defaultSize?.w || Math.round(a.w * 0.62), a.w);
  const hh = Math.min(app.defaultSize?.h || Math.round(a.h * 0.72), a.h);
  const n = [...wins.values()].filter(x => x.mode === 'float').length % 6;
  return {
    x: clamp(Math.round((a.w - w) / 2) + n * 26 - 50, 0, Math.max(0, a.w - w)),
    y: clamp(Math.round((a.h - hh) / 2) + n * 26 - 30, 0, Math.max(0, a.h - hh)),
    w, h: hh,
  };
}

function open(appId, params = {}, opts = {}) {
  const app = apps[appId];
  if (!app) { console.warn('[wm] unknown app', appId); return null; }
  const a = area();
  const win = {
    id: opts.id || uid('w'), appId, app, params,
    color: opts.color || null,
    minimized: false,
    title: app.name,
    mode: opts.mode || app.defaultMode || 'float', // windows open as floating windows
    rect: opts.rect || defaultRect(app, a),
    prevRect: opts.prevRect || null,
    snapped: opts.snapped || null,
    z: opts.z || (zTop += 2),
    events: new EventTarget(),
    selection: null,
  };
  zTop = Math.max(zTop, win.z);
  buildDOM(win);
  wins.set(win.id, win);
  layout(win);
  ws.append(win.el);
  win.inst = app.create();
  try { win.inst.mount(win.body, params, makeCtx(win)); }
  catch (e) { console.error(e); win.body.append(h('div', { class: 'app-error' }, 'This app failed to start: ' + e.message)); }
  win.events.addEventListener('selectionchange', e => {
    win.selection = e.detail;
    if (win.id === activeId) bus.emit('panel:refresh');
  });
  dnd.register(win.body, {
    accepts: p => !!win.inst.acceptsDrop?.(p),
    onDrop: (p, info) => { focus(win.id); win.inst.onDrop(p, info); },
  });
  if (!opts.restore) {
    win.el.classList.add('opening');
    requestAnimationFrame(() => requestAnimationFrame(() => win.el.classList.remove('opening')));
  }
  if (!opts.background) focus(win.id);
  bus.emit('wm:change');
  persist();
  return win;
}

function buildDOM(win) {
  // macOS-style traffic lights on the left: close · minimize · zoom
  const tl = (cls, label, ic, fn) => {
    const b = h('button', { class: 'tl ' + cls, title: label, 'aria-label': label }, icon(ic, 8, 3));
    b.addEventListener('pointerdown', e => e.stopPropagation());
    b.addEventListener('click', e => { e.stopPropagation(); fn(); });
    return b;
  };
  win.modeBtn = tl('tl-zoom', 'Zoom', 'plus', () => toggleMax(win.id));
  const lights = h('div', { class: 'traffic' },
    tl('tl-close', 'Close', 'x', () => close(win.id)),
    tl('tl-min', 'Minimize to the Dock', 'minus', () => minimize(win.id)),
    win.modeBtn);
  win.titleEl = h('div', { class: 'win-title' }, win.title);
  const tb = h('div', { class: 'titlebar', title: 'Right-click for the window color' }, lights, h('div', { class: 'win-title-wrap' }, h('span', { class: 'win-app-icon' }, appIcon(win.app, 16)), win.titleEl));
  win.body = h('div', { class: 'win-body app-' + win.appId });
  win.sheetLayer = h('div', { class: 'sheet-layer' });
  const handles = ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw'].map(d => {
    const r = h('div', { class: 'rz rz-' + d });
    r.addEventListener('pointerdown', e => startResize(e, win, d));
    return r;
  });
  win.el = h('div', { class: 'window', dataset: { id: win.id }, role: 'dialog', 'aria-label': win.title }, tb, win.body, win.sheetLayer, handles);
  win.el.addEventListener('pointerdown', () => { if (!overviewOpen()) focus(win.id, { fromPointer: true }); }, true);
  tb.addEventListener('pointerdown', e => startMove(e, win));
  tb.addEventListener('dblclick', e => { if (!e.target.closest('.tl')) toggleMax(win.id); });
  // right-click the title bar to pick the window's color
  tb.addEventListener('contextmenu', e => {
    e.preventDefault();
    focus(win.id);
    colorPopover(win.id, { left: e.clientX, right: e.clientX, top: e.clientY, bottom: e.clientY, width: 0, height: 0 });
  });
  updateColorLook(win);
}

function updateColorLook(win) {
  win.el.classList.toggle('colored', !!win.color);
  if (win.color) win.el.style.setProperty('--gc', win.color); else win.el.style.removeProperty('--gc');
}

function setColor(id, color) {
  const win = wins.get(id);
  if (!win || win.color === (color || null)) return;
  win.color = color || null;
  updateColorLook(win);
  bus.emit('wm:change');
  bus.emit('panel:refresh');
}

/** Swatch popover for choosing a window's color. */
function colorPopover(id, anchor) {
  const win = wins.get(id);
  if (!win) return;
  const sw = (c, name) => {
    const b = h('button', { class: 'swatch' + (c ? '' : ' none') + ((win.color || null) === c ? ' active' : ''), style: c ? { '--c': c } : null, title: name, 'aria-label': name });
    b.addEventListener('click', () => { setColor(id, c); closePopover(); });
    return b;
  };
  // the color wheel: any custom color
  const wheelInput = h('input', { type: 'color', value: win.color || '#7c8cff', 'aria-label': 'Custom color' });
  const known = WINDOW_COLORS.some(c => c.color === win.color);
  const wheel = h('label', { class: 'color-custom' + (win.color && !known ? ' active' : ''), title: 'Custom color' }, wheelInput);
  wheelInput.addEventListener('input', () => setColor(id, wheelInput.value));
  wheelInput.addEventListener('change', () => closePopover());
  showPopover(anchor, h('div', null,
    h('div', { class: 'color-pop-title' }, 'Window color'),
    h('div', { class: 'swatches' }, sw(null, 'No color'), WINDOW_COLORS.map(c => sw(c.color, c.name)), wheel)),
  { placement: 'bottom', className: 'color-pop' });
}

function updateModeButton(win) {
  const max = win.mode === 'max';
  win.modeBtn.replaceChildren(icon(max ? 'minimize' : 'maximize', 8, 2.6));
  win.modeBtn.title = max ? 'Zoom: back to a floating window' : 'Zoom: fill the screen';
  win.modeBtn.setAttribute('aria-label', win.modeBtn.title);
}

function makeCtx(win) {
  return {
    get id() { return win.id; },
    get color() { return win.color; },
    get el() { return win.el; },
    setTitle(t) {
      if (win.title === t) return;
      win.title = t;
      win.titleEl.textContent = t;
      win.el.setAttribute('aria-label', t);
      bus.emit('wm:title', win);
      persist();
    },
    emit(type, detail) { win.events.dispatchEvent(new CustomEvent(type, { detail })); },
    refresh() { if (win.id === activeId) bus.emit('panel:refresh'); },
    isActive: () => activeId === win.id,
    open: (appId, params, o = {}) => open(appId, params, o),
    openNode: (node, o = {}) => openNode(node, o),
    openURL: url => (isInternalLink(url) ? openLink(url) : open('browser', { url })),
    /** Show a file in Files: its folder, with the file selected. */
    reveal: nodeId => { const n = vfs.get(nodeId); return n ? open('files', { id: n.parent || 'root', select: n.id }) : null; },
    sheet: o => sheets.openSheet(win, o),
    prompt: o => sheets.prompt(win, o),
    confirm: o => sheets.confirm(win, o),
    close: () => close(win.id),
    persist,
  };
}

// ---------------------------------------------------------------------------
function focus(id, { fromPointer = false } = {}) {
  const win = wins.get(id);
  if (!win) return;
  if (win.minimized) { unminimize(id); return; }
  if (win.z !== zTop) { win.z = (zTop += 2); win.el.style.zIndex = win.z; }
  if (activeId !== id) {
    wins.get(activeId)?.el.classList.remove('active');
    activeId = id;
    win.el.classList.add('active');
    bus.emit('wm:focus', win);
    if (!fromPointer) try { win.inst.focus?.(); } catch (e) { console.error(e); }
  }
  persist();
}

/** No window is active: the desktop is. */
function deactivate() {
  if (!activeId) return;
  wins.get(activeId)?.el.classList.remove('active');
  activeId = null;
  document.activeElement?.blur?.();
  bus.emit('wm:focus', null);
}

function topmost(pred = () => true) {
  let best = null;
  for (const w of wins.values()) if (!w.minimized && pred(w) && (!best || w.z > best.z)) best = w;
  return best;
}

function close(id) {
  const win = wins.get(id);
  if (!win) return;
  try { win.inst.unmount?.(); } catch (e) { console.error(e); }
  dnd.unregister(win.body);
  wins.delete(id);
  win.el.classList.add('closing');
  win.el.style.pointerEvents = 'none';
  setTimeout(() => win.el.remove(), 220);
  if (activeId === id) {
    activeId = null;
    const next = topmost();
    if (next) focus(next.id); else bus.emit('wm:focus', null);
  }
  bus.emit('wm:change');
  persist();
}

function layout(win, anim = false) {
  const a = area(), el = win.el;
  if (anim) {
    el.classList.add('anim');
    clearTimeout(win._at);
    win._at = setTimeout(() => el.classList.remove('anim'), 320);
  }
  if (win.mode !== 'max' && win.snapped) win.rect = zoneRect(win.snapped, a, gap());
  const r = win.mode === 'max' ? { x: 0, y: 0, w: a.w, h: a.h } : win.rect;
  el.style.left = r.x + 'px';
  el.style.top = r.y + 'px';
  el.style.width = r.w + 'px';
  el.style.height = r.h + 'px';
  el.style.zIndex = win.z;
  el.classList.toggle('maximized', win.mode === 'max');
  updateModeButton(win);
}

function relayoutAll() {
  const a = area();
  for (const w of wins.values()) {
    if (w.mode === 'float' && !w.snapped) {
      const r = w.rect;
      r.w = Math.min(r.w, a.w); r.h = Math.min(r.h, a.h);
      r.x = clamp(r.x, -r.w + 100, a.w - 100);
      r.y = clamp(r.y, 0, Math.max(0, a.h - TITLE_H));
    }
    layout(w);
  }
  bus.emit('wm:layout');
}

function toggleMax(id) {
  const win = wins.get(id);
  if (!win) return;
  if (win.mode === 'max') {
    win.mode = 'float';
    const a = area();
    if (!win.rect || (!win.snapped && win.rect.w >= a.w - 2 && win.rect.h >= a.h - 2)) win.rect = defaultRect(win.app, a);
  } else {
    win.mode = 'max';
  }
  layout(win, true);
  bus.emit('wm:mode', win);
  persist();
}

function snapTo(id, zone) {
  const win = wins.get(id);
  if (!win) return;
  if (zone === 'max') { if (win.mode !== 'max') toggleMax(id); return; }
  if (zone === 'restore') {
    if (win.mode === 'max') return toggleMax(id);
    if (win.snapped) { win.snapped = null; win.rect = win.prevRect || defaultRect(win.app, area()); layout(win, true); persist(); }
    return;
  }
  if (!win.snapped && win.mode === 'float') win.prevRect = { ...win.rect };
  win.mode = 'float';
  win.snapped = zone;
  layout(win, true);
  bus.emit('wm:mode', win);
  persist();
}

// ---------------------------------------------------------------------------
function showPreview(r, win) {
  if (!preview.classList.contains('show')) {
    const cur = win.mode === 'max' ? { x: 0, y: 0, ...area() } : win.rect;
    preview.style.transition = 'none';
    Object.assign(preview.style, { left: cur.x + 'px', top: cur.y + 'px', width: (cur.w ?? cur.width) + 'px', height: (cur.h ?? cur.height) + 'px' });
    preview.getBoundingClientRect();
    preview.style.transition = '';
  }
  preview.style.zIndex = win.z - 1;
  Object.assign(preview.style, { left: r.x + 'px', top: r.y + 'px', width: r.w + 'px', height: r.h + 'px' });
  preview.classList.add('show');
}
const hidePreview = () => preview.classList.remove('show');

function others(win) {
  return [...wins.values()].filter(w => w !== win && w.mode === 'float' && !w.minimized).map(w => w.rect);
}

function startMove(e, win) {
  if (e.button !== 0 || e.target.closest('.tl') || overviewOpen()) return;
  e.preventDefault();
  const a = area(), g = gap(), wsr = ws.getBoundingClientRect();
  const sx = e.clientX, sy = e.clientY;
  let start = win.mode === 'max' ? { x: 0, y: 0, w: a.w, h: a.h } : { ...win.rect };
  let moved = false, zone = null, snappedAxes = { sx: false, sy: false };
  const obstacles = others(win);
  document.body.classList.add('wm-dragging');

  const move = ev => {
    const dx = ev.clientX - sx, dy = ev.clientY - sy;
    if (!moved) {
      if (Math.hypot(dx, dy) < 4) return;
      moved = true;
      if (win.mode === 'max' || win.snapped) {
        // Tear off: become a floating window under the pointer at its previous size.
        const fr = (win.snapped ? win.prevRect : (win.rect && win.rect.w < a.w - 2 ? win.rect : null)) || defaultRect(win.app, a);
        const ratio = (sx - wsr.left - start.x) / start.w;
        start = { x: Math.round(sx - wsr.left - fr.w * ratio), y: start.y, w: fr.w, h: fr.h };
        win.mode = 'float';
        win.snapped = null;
        win.rect = { ...start };
        win.el.classList.add('anim-size');
        setTimeout(() => win.el.classList.remove('anim-size'), 240);
        layout(win);
        bus.emit('wm:mode', win);
      }
    }
    let r = { x: start.x + dx, y: start.y + dy, w: start.w, h: start.h };
    zone = zoneFor({ x: ev.clientX - wsr.left, y: ev.clientY - wsr.top }, a);
    if (zone) { showPreview(zoneRect(zone, a, g), win); snappedAxes = { sx: true, sy: true }; }
    else {
      hidePreview();
      const m = magnetMove(r, obstacles, a, g);
      snappedAxes = m; r = { x: m.x, y: m.y, w: r.w, h: r.h };
    }
    r.y = clamp(r.y, 0, a.h - TITLE_H);
    r.x = clamp(r.x, -r.w + 100, a.w - 100);
    win.rect = r;
    win.el.style.left = r.x + 'px';
    win.el.style.top = r.y + 'px';
  };
  const up = () => {
    window.removeEventListener('pointermove', move, true);
    window.removeEventListener('pointerup', up, true);
    window.removeEventListener('pointercancel', up, true);
    document.body.classList.remove('wm-dragging');
    hidePreview();
    if (!moved) return;
    if (zone === 'max') {
      win.rect = { ...start };
      win.mode = 'max';
    } else if (zone) {
      win.prevRect = { x: win.rect.x, y: win.rect.y, w: start.w, h: start.h };
      win.snapped = zone;
    } else if (g > 0) {
      // settle onto the gap grid on any axis that wasn't magnet-snapped
      if (!snappedAxes.sx) win.rect.x = Math.round(win.rect.x / g) * g;
      if (!snappedAxes.sy) win.rect.y = clamp(Math.round(win.rect.y / g) * g, 0, a.h - TITLE_H);
    }
    layout(win, true);
    bus.emit('wm:mode', win);
    persist();
  };
  window.addEventListener('pointermove', move, true);
  window.addEventListener('pointerup', up, true);
  window.addEventListener('pointercancel', up, true);
}

function startResize(e, win, dir) {
  if (win.mode === 'max' || e.button !== 0 || overviewOpen()) return;
  e.preventDefault(); e.stopPropagation();
  focus(win.id, { fromPointer: true });
  const a = area(), g = gap();
  const s = { ...win.rect }, sx = e.clientX, sy = e.clientY;
  const obstacles = others(win);
  document.body.classList.add('wm-dragging');
  document.body.style.cursor = getComputedStyle(e.target).cursor;
  const move = ev => {
    const dx = ev.clientX - sx, dy = ev.clientY - sy;
    let { x, y, w, h: hh } = s;
    if (dir.includes('e')) w = s.w + dx;
    if (dir.includes('s')) hh = s.h + dy;
    if (dir.includes('w')) { x = s.x + dx; w = s.w - dx; }
    if (dir.includes('n')) { y = s.y + dy; hh = s.h - dy; }
    ({ x, y, w, h: hh } = magnetEdges({ x, y, w, h: hh }, dir, obstacles, a, g));
    if (w < MIN_W) { if (dir.includes('w')) x = s.x + s.w - MIN_W; w = MIN_W; }
    if (hh < MIN_H) { if (dir.includes('n')) y = s.y + s.h - MIN_H; hh = MIN_H; }
    if (y < 0) { hh += y; y = 0; }
    win.snapped = null;
    win.rect = { x, y, w, h: hh };
    Object.assign(win.el.style, { left: x + 'px', top: y + 'px', width: w + 'px', height: hh + 'px' });
  };
  const up = () => {
    window.removeEventListener('pointermove', move, true);
    window.removeEventListener('pointerup', up, true);
    window.removeEventListener('pointercancel', up, true);
    document.body.classList.remove('wm-dragging');
    document.body.style.cursor = '';
    persist();
    bus.emit('wm:layout');
  };
  window.addEventListener('pointermove', move, true);
  window.addEventListener('pointerup', up, true);
  window.addEventListener('pointercancel', up, true);
}

// ---------------------------------------------------------------------------
// Minimize into the Dock (and back), with a scale-into-the-tile animation.
function flyTransform(win, target) {
  const r = win.el.getBoundingClientRect();
  const s = Math.min(target.width / r.width, target.height / r.height);
  const dx = target.left + target.width / 2 - (r.left + r.width * s / 2);
  const dy = target.top + target.height / 2 - (r.top + r.height * s / 2);
  return `translate(${dx}px, ${dy}px) scale(${s})`;
}

function minimize(id) {
  const win = wins.get(id);
  if (!win || win.minimized) return;
  win.minimized = true;
  if (activeId === id) {
    activeId = null;
    win.el.classList.remove('active');
    const next = topmost();
    if (next) focus(next.id); else bus.emit('wm:focus', null);
  }
  bus.emit('wm:change'); // the Dock adds a tile for it (synchronously)
  requestAnimationFrame(() => {
    const target = wm.minimizeTarget?.(id);
    win.el.classList.add('minimizing');
    win.el.style.transformOrigin = '0 0';
    win.el.style.transform = target ? flyTransform(win, target) : 'translate(40vw, 0) scale(.05)';
    win.el.style.opacity = '0.2';
    setTimeout(() => {
      win.el.classList.remove('minimizing');
      if (win.minimized) win.el.classList.add('minimized');
      Object.assign(win.el.style, { transform: '', opacity: '', transformOrigin: '' });
    }, 380);
  });
}

function unminimize(id) {
  const win = wins.get(id);
  if (!win || !win.minimized) return;
  const target = wm.minimizeTarget?.(id);
  win.minimized = false;
  win.el.classList.remove('minimized');
  win.el.style.transition = 'none';
  win.el.style.transformOrigin = '0 0';
  win.el.style.transform = target ? flyTransform(win, target) : 'translate(40vw, 0) scale(.05)';
  win.el.style.opacity = '0.2';
  win.el.getBoundingClientRect();
  win.el.style.transition = '';
  win.el.classList.add('minimizing');
  requestAnimationFrame(() => { win.el.style.transform = ''; win.el.style.opacity = ''; });
  setTimeout(() => { win.el.classList.remove('minimizing'); win.el.style.transformOrigin = ''; }, 380);
  focus(id);
  bus.emit('wm:change');
}

// ---------------------------------------------------------------------------
function openNode(node, o = {}) {
  if (!node) return null;
  if (node.virtual && node.type !== 'dir') {
    // a mounted object: the mount opens it, or it names its app (and params) in node.open
    const m = vfs.mountOf(node);
    if (m?.open) return m.open(node, o) ?? null;
    if (node.open?.app && apps[node.open.app]) return open(node.open.app, { ...(node.open.params || {}), ...(o.params || {}) });
    if (node.kind === 'app' && apps[node.local]) return open(node.local, node.local === 'files' ? { id: 'root' } : {});
  }
  // documents that are handled by the shell rather than shown in a window of their own
  if (node.kind === 'windowset' && node.type === 'file') return restoreWindowSet(node);
  if (node.kind === 'notice' && node.type === 'file' && !o.params) return openNotice(node);
  if (node.kind === 'link') return openURLish(node.url);
  const appId = appForNode(node);
  return open(appId, { id: node.id, ...(o.params || {}) });
}

function openPayload(p) {
  if (!p) return null;
  if (p.type === 'file' && p.ids?.length > 1) return p.ids.map(id => openNode(vfs.get(id))).filter(Boolean).pop() || null;
  if (p.type === 'file') return openNode(vfs.get(p.id));
  if (p.type === 'link') return openURLish(p.url);
  if (p.type === 'text') return open('editor', { text: p.text });
  if (p.type === 'app') return apps[p.id] ? open(p.id, p.id === 'files' ? { id: 'root' } : {}) : null;
  return null;
}

/** A URL: internal links (atelier:, vfs:) open their object; anything else opens in the Browser. */
let linkDepth = 0;
function openURLish(url) {
  if (!isInternalLink(url)) return open('browser', { url });
  if (linkDepth > 3) return null; // a link to a link to a link…
  linkDepth++;
  try { return openLink(url); } finally { linkDepth--; }
}

/** Deliver a dragged object to a window: the app takes it, or it opens next to it. */
function deliver(winId, p) {
  const win = wins.get(winId);
  if (!win) return;
  focus(win.id);
  if (win.inst.acceptsDrop?.(p)) win.inst.onDrop(p, {});
  else openPayload(p);
}

// ---------------------------------------------------------------------------
/** Window layout is deliberately not saved: every load starts with an empty desktop.
 *  Apps call ctx.persist() after state changes; it is kept as a hook and does nothing. */
function persist() {}
