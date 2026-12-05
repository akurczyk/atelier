// Dock (right edge, vertically centred, as tall as its content). Top to bottom:
//   Launcher · All Windows │ pinned apps (pins.js; dot = running, hover for their windows)
//   │ running apps that aren't pinned │ minimized windows
// Editing: drag an app tile within the Dock to reorder, out of the Dock to remove it, drag an
// app from the Launcher grid (or a running app's tile) into the Dock to keep it there; or
// right-click a tile. While the Launcher is open the Dock sits above its scrim.
import { h, rafThrottle } from './util.js';
import { icon } from './icons.js';
import { appIcon } from './appicons.js';
import { bus } from './bus.js';
import { wm } from './wm.js';
import { apps } from './apps.js';
import { pins } from './pins.js';
import { dnd } from './dnd.js';
import { thumbnail } from './thumbs.js';
import { launcher } from './launcher.js';
import { overview } from './overview.js';
import { showPopover, showMenu, closePopover, isPopoverOpen, currentPopover } from './popover.js';

const TILE_ICON = 42;   // fills the 44px button; hover is a slight scale, not a padded tile
let dockEl, appsBox, runSep, runBox, minBox, minSep, hoverT, leaveT;
const tiles = new Map();          // app id → tile button
let drag = null;                  // an app being dragged over/out of the Dock
let pendingSrc = null;            // set by a Dock tile's getPayload, picked up on dnd:start
let suppressClickUntil = 0;

export const dock = {
  init(el) {
    dockEl = el;
    const sys = h('div', { class: 'dock-section' },
      sysButton('search', 'Launcher', () => launcher.toggle()),
      sysButton('grid', 'All Windows', () => overview.toggle()));
    appsBox = h('div', { class: 'dock-section dock-apps' });
    runSep = h('div', { class: 'dock-sep dock-sep-run', hidden: true });
    runBox = h('div', { class: 'dock-section dock-run' });
    minSep = h('div', { class: 'dock-sep', hidden: true });
    minBox = h('div', { class: 'dock-section dock-min' });
    el.append(sys, h('div', { class: 'dock-sep' }), appsBox, runSep, runBox, minSep, minBox);
    // a minimizing window needs its tile right away, so wm:change renders synchronously
    wm.minimizeTarget = id => minBox.querySelector(`[data-win="${id}"]`)?.getBoundingClientRect() || null;
    bus.on('wm:change', render);
    bus.on('pins', render);
    const r = rafThrottle(render);
    ['wm:focus', 'wm:title'].forEach(t => bus.on(t, r));
    initEditing();
    watchLauncher();
    initKeyboard();
    render();
  },
};

// ---------------------------------------------------------------------------
// Keyboard: the Dock is a vertical toolbar. Arrows move between its buttons, Home/End jump,
// Enter/Space open (native button), Shift+F10 or the Menu key opens a tile's menu.
function initKeyboard() {
  dockEl.setAttribute('role', 'toolbar');
  dockEl.setAttribute('aria-orientation', 'vertical');
  dockEl.addEventListener('keydown', e => {
    const all = [...dockEl.querySelectorAll('button')].filter(b => b.offsetParent && !b.disabled);
    const i = all.indexOf(document.activeElement);
    if (i < 0) return;
    const to = { ArrowDown: i + 1, ArrowRight: i + 1, ArrowUp: i - 1, ArrowLeft: i - 1, Home: 0, End: all.length - 1 }[e.key];
    if (to != null) { e.preventDefault(); all[(to + all.length) % all.length].focus(); return; }
    const b = all[i];
    if ((e.key === 'F10' && e.shiftKey) || e.key === 'ContextMenu') {
      e.preventDefault(); e.stopPropagation();
      if (b.dataset.app) appMenu(b, b.dataset.app, { keyboard: true });
      else if (b.dataset.win) { const w = wm.get(b.dataset.win); if (w) showMenu(b, [{ header: w.title }, { label: 'Restore', icon: 'restore', action: () => wm.unminimize(w.id) }, { label: 'Close Window', icon: 'x', action: () => wm.close(w.id) }], { placement: 'left', keyboard: true }); }
    }
  });
  // keyboard focus shows the same preview as hovering
  dockEl.addEventListener('focusin', e => { const b = e.target.closest?.('.dock-app'); if (b && b.matches(':focus-visible')) b.dispatchEvent(new PointerEvent('pointerenter')); });
  dockEl.addEventListener('focusout', e => { const b = e.target.closest?.('.dock-app'); if (b) b.dispatchEvent(new PointerEvent('pointerleave')); });
}

function sysButton(ic, label, action) {
  const b = h('button', { class: 'dock-btn dock-sys', title: label, 'aria-label': label }, icon(ic, 22));
  b.addEventListener('click', () => { closePopover(); action(); });
  return b;
}

// ---------------------------------------------------------------------------
// Rendering

function runningIds() {
  const seen = [];
  for (const w of wm.list()) if (!seen.includes(w.appId)) seen.push(w.appId);
  return seen;
}

function tileFor(id) {
  let b = tiles.get(id);
  if (b) return b;
  const app = apps[id];
  b = h('button', { class: 'dock-btn dock-app', dataset: { app: id }, 'aria-label': app.name }, appIcon(app, TILE_ICON), h('span', { class: 'run-dot' }));
  b.addEventListener('click', () => { if (performance.now() > suppressClickUntil) launchApp(id); });
  b.addEventListener('contextmenu', e => { e.preventDefault(); appMenu(b, id); });
  hoverPreview(b, () => {
    const running = wm.list().filter(w => w.appId === id);
    return { app, title: app.name, sub: running.length ? `${running.length} open` : 'Click to open', wins: running };
  });
  dnd.draggable(b, () => { pendingSrc = { id, el: b }; return { type: 'app', id }; });
  tiles.set(id, b);
  return b;
}

/** Put exactly `ids`' tiles into `box`, in order; new tiles pop in. */
function syncBox(box, ids, animate) {
  const want = ids.map(tileFor);
  for (const c of [...box.children]) if (!want.includes(c)) c.remove();
  want.forEach((t, i) => {
    if (box.children[i] === t) return;
    const fresh = !t.isConnected;
    box.insertBefore(t, box.children[i] || null);
    if (fresh && animate) t.animate?.([{ transform: 'scale(.4)', opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 240, easing: 'cubic-bezier(.2,.8,.2,1)' });
  });
}

function render() {
  const active = wm.active();
  const running = runningIds();
  if (!drag) {
    // FLIP: tiles that move (reorder, pin/unpin, a tile appearing above them) glide to their new place
    const before = new Map([...tiles].filter(([, t]) => t.isConnected).map(([id, t]) => [id, t.getBoundingClientRect().top]));
    const pinned = pins.list();
    const extra = running.filter(id => apps[id] && !pinned.includes(id));
    syncBox(appsBox, pinned, before.size > 0);
    syncBox(runBox, extra, before.size > 0);
    runSep.hidden = !extra.length;
    for (const [id, top] of before) {
      const t = tiles.get(id);
      if (!t?.isConnected) continue;
      const dy = top - t.getBoundingClientRect().top;
      if (Math.abs(dy) > 1) t.animate?.([{ transform: `translateY(${dy}px)` }, { transform: 'none' }], { duration: 240, easing: 'cubic-bezier(.2,.8,.2,1)' });
    }
  }
  for (const [id, b] of tiles) {
    b.classList.toggle('running', running.includes(id));
    b.setAttribute('aria-label', apps[id].name + (active?.appId === id ? ', active' : running.includes(id) ? ', running' : ''));
    b.classList.toggle('active', active?.appId === id);
  }

  // Minimized windows: one tile each, added/removed incrementally
  const mins = wm.list().filter(w => w.minimized);
  const have = new Map([...minBox.children].map(c => [c.dataset.win, c]));
  for (const [id, el] of have) if (!mins.some(w => w.id === id)) el.remove();
  for (const w of mins) {
    let t = have.get(w.id);
    if (!t) {
      t = h('button', { class: 'dock-mini', dataset: { win: w.id } },
        thumbnail(w, 40),
        h('span', { class: 'mini-app' }, appIcon(w.app, 18)),
        w.color ? h('span', { class: 'mini-color', style: { '--gc': w.color } }) : null);
      t.addEventListener('click', () => { closePopover(); wm.unminimize(w.id); });
      minBox.append(t);
    }
    t.title = `${w.title} — click to restore`;
    t.setAttribute('aria-label', `Restore ${w.title}`);
  }
  minSep.hidden = !mins.length;
}

/** Click: focus the app's frontmost window (restoring it if minimized);
 *  if it's already active, or nothing is open, open a new one. */
function launchApp(id) {
  closePopover();
  const mine = wm.list().filter(w => w.appId === id).sort((a, b) => b.z - a.z);
  const visible = mine.filter(w => !w.minimized);
  const active = wm.active();
  if (visible.length && !(active && active.appId === id)) return wm.focus(visible[0].id);
  if (!visible.length && mine.length) return wm.unminimize(mine[0].id);
  newWindow(id);
}

function newWindow(id) { wm.open(id, id === 'files' ? { id: 'root' } : {}); }

// ---------------------------------------------------------------------------
// Right-click menu: its windows · New Window · Keep in Dock / Remove from Dock

function appMenu(anchor, id, opts = {}) {
  clearTimeout(hoverT);
  const app = apps[id];
  const wins = wm.list().filter(w => w.appId === id).sort((a, b) => b.z - a.z);
  const items = [{ header: app.name }];
  for (const w of wins) items.push({
    label: w.title + (w.minimized ? ' (minimized)' : ''), color: w.color || undefined, icon: w.color ? undefined : 'square',
    checked: wm.active()?.id === w.id,
    action: () => { closeLauncher(); w.minimized ? wm.unminimize(w.id) : wm.focus(w.id); },
  });
  if (wins.length) items.push('-');
  items.push({ label: 'New Window', icon: 'plus', action: () => { closeLauncher(); newWindow(id); } });
  items.push('-');
  items.push(pins.has(id)
    ? { label: 'Remove from Dock', icon: 'x', action: () => pins.remove(id) }
    : { label: 'Keep in Dock', icon: 'bookmark', action: () => pins.add(id) });
  showMenu(anchor, items, { placement: 'left', ...opts });
}

// ---------------------------------------------------------------------------
// Editing by drag & drop ({ type: 'app', id } payloads)

function closeLauncher() { if (launcher.isOpen()) launcher.close(); }

/** Keep the Dock above the Launcher's scrim while the Launcher is open (body.launcher-open). */
function watchLauncher() {
  const l = document.getElementById('launcher');
  if (!l) return;
  const sync = () => document.body.classList.toggle('launcher-open', !l.hidden);
  new MutationObserver(sync).observe(l, { attributes: true, attributeFilter: ['class', 'hidden'] });
  sync();
  // Using the Dock while the Launcher is open (except its own Launcher button) dismisses it.
  dockEl.addEventListener('click', e => {
    if (launcher.isOpen() && e.target.closest('button') && !e.target.closest('.dock-sys[aria-label="Launcher"]')) closeLauncher();
  });
}

const pinTiles = () => [...appsBox.children].filter(c => c.classList.contains('dock-app') && !c.classList.contains('dk-src'));

function initEditing() {
  dnd.register(dockEl, {
    accepts: p => p?.type === 'app' && !!apps[p.id],
    // inside/outside is resolved on every dnd:move (a fast drag can start outside the Dock)
    onOver: (p, e) => { if (drag) placeGap(e.clientY); },
    onDrop: (p) => pins.add(p.id, lastIndex),
  });
  bus.on('dnd:start', c => {
    if (c.payload?.type !== 'app') { pendingSrc = null; return; }
    const src = pendingSrc && pendingSrc.id === c.payload.id ? pendingSrc.el : null;
    pendingSrc = null;
    clearTimeout(hoverT);
    if (isPopoverOpen('preview') || isPopoverOpen('menu')) closePopover();
    drag = { id: c.payload.id, fromDock: !!src, src, wasPinned: pins.has(c.payload.id), inside: false, index: null, gap: null, released: false, x: c.x, y: c.y };
    document.body.classList.add('dk-dragging');
    if (src && drag.wasPinned) {
      // the tile leaves its slot; a gap stands in for it while the pointer stays in the Dock
      const next = src.nextElementSibling;
      src.classList.add('dk-src');
      drag.gap = h('div', { class: 'dock-gap instant', 'aria-hidden': 'true' });
      appsBox.insertBefore(drag.gap, next);
      drag.index = lastIndex = pinTiles().indexOf(next) < 0 ? pinTiles().length : pinTiles().indexOf(next);
    } else if (src) src.classList.add('dk-src-dim');
  });
  bus.on('dnd:move', ({ x, y }) => {
    if (!drag) return;
    drag.x = x; drag.y = y;
    const inside = dnd.active?.target?.el === dockEl;
    if (inside === drag.inside && drag.hinted !== undefined) return;
    drag.inside = inside;
    dockEl.classList.toggle('dk-over', inside);
    if (!inside) {
      drag.index = null;
      tiles.forEach(t => t.classList.remove('dk-here'));
      closeGap();
    }
    drag.hinted = !inside && drag.fromDock && drag.wasPinned;
    setRemoveHint(drag.hinted);
  });
  // Registered before dnd's own listeners: tells a real release apart from Esc / pointercancel.
  window.addEventListener('pointerup', () => { if (drag) drag.released = true; }, true);
  bus.on('dnd:end', ({ dropped }) => {
    if (!drag) return;
    const d = drag;
    d.ended = true;
    const remove = d.fromDock && d.wasPinned && !dropped && d.released && !d.inside;
    setRemoveHint(false);
    if (d.gap) d.gap.remove();
    dockEl.classList.remove('dk-over');
    document.body.classList.remove('dk-dragging');
    d.src?.classList.remove('dk-src', 'dk-src-dim');
    tiles.forEach(t => t.classList.remove('dk-here'));
    if (d.fromDock) suppressClickUntil = performance.now() + 80;
    drag = null;
    if (remove) { poof(d.x, d.y); pins.remove(d.id); }
    else render();
  });
}

let lastIndex = null; // insertion index at the moment of the drop (dnd calls onLeave before onDrop)

function closeGap() {
  const g = drag?.gap;
  if (!g) return;
  drag.gap = null;
  g.classList.add('closing');
  setTimeout(() => g.remove(), 220);
}

/** Insertion index = number of tiles whose centre is above the pointer. Stable: moving the gap
 *  pushes tiles away from the pointer, so it never oscillates. */
function placeGap(y) {
  const list = pinTiles().filter(t => t.dataset.app !== drag.id);
  const idx = list.filter(t => { const r = t.getBoundingClientRect(); return r.top + r.height / 2 < y; }).length;
  lastIndex = idx;
  if (idx === drag.index) return;
  drag.index = idx;
  closeGap();
  // an already-pinned app dragged in from the Launcher: no gap next to its own tile
  const own = tiles.get(drag.id);
  if (own && own.parentNode === appsBox && !own.classList.contains('dk-src')) {
    const ownIdx = pinTiles().indexOf(own);
    if (idx === ownIdx) { own.classList.add('dk-here'); return; }
    own.classList.remove('dk-here');
  }
  drag.gap = h('div', { class: 'dock-gap', 'aria-hidden': 'true' });
  appsBox.insertBefore(drag.gap, list[idx] || null);
}

function setRemoveHint(on) {
  document.body.classList.toggle('dk-removing', on);
  const ghost = dnd.active?.ghost;
  if (!ghost) return;
  if (on && !ghost.querySelector('.dk-rm')) ghost.append(h('span', { class: 'dk-rm' }, 'Remove'));
  ghost.classList.toggle('dk-remove', on);
}

function poof(x, y) {
  const el = h('div', { class: 'dk-poof', style: { left: x + 'px', top: y + 'px' } },
    ...Array.from({ length: 8 }, (_, i) => h('i', { style: { '--a': `${i * 45}deg` } })));
  document.getElementById('screen').append(el);
  setTimeout(() => el.remove(), 700);
}

// ---------------------------------------------------------------------------
// Hover previews

function hoverPreview(btn, info) {
  btn.addEventListener('pointerenter', () => {
    clearTimeout(leaveT);
    if (dnd.active || isPopoverOpen('menu') || isPopoverOpen('popover')) return;
    const delay = isPopoverOpen('preview') ? 0 : 380;
    clearTimeout(hoverT);
    hoverT = setTimeout(() => { if (!dnd.active) showPreview(btn, info()); }, delay);
  });
  btn.addEventListener('pointerleave', () => {
    clearTimeout(hoverT);
    leaveT = setTimeout(() => { if (isPopoverOpen('preview') && !currentPopover().el.matches(':hover')) closePopover(); }, 220);
  });
  btn.addEventListener('pointerdown', () => { clearTimeout(hoverT); if (isPopoverOpen('preview')) closePopover(); });
}

function showPreview(anchor, { app, title, sub, wins }) {
  const list = h('div', { class: 'dp-list' });
  const sorted = [...wins].sort((a, b) => b.z - a.z);
  for (const w of sorted.slice(0, 5)) {
    const item = h('button', { class: 'dp-item' }, thumbnail(w, 214),
      h('div', { class: 'dp-cap' }, w.color ? h('span', { class: 'dot', style: { '--gc': w.color } }) : null, w.title + (w.minimized ? ' (minimized)' : '')));
    item.addEventListener('click', () => { closePopover(); closeLauncher(); wm.focus(w.id); });
    list.append(item);
  }
  if (!wins.length) list.append(h('div', { class: 'dp-empty' }, 'No open windows'));
  if (wins.length > 5) list.append(h('div', { class: 'dp-empty' }, `+ ${wins.length - 5} more`));
  const el = showPopover(anchor, h('div', null, h('h4', null, app ? appIcon(app, 18) : null, title, h('small', null, sub)), list),
    { placement: 'left', className: 'dock-preview', kind: 'preview' });
  el.addEventListener('pointerleave', () => { leaveT = setTimeout(() => { if (isPopoverOpen('preview')) closePopover(); }, 200); });
  el.addEventListener('pointerenter', () => clearTimeout(leaveT));
}
