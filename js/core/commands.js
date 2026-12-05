// Generic object commands, after the Xerox Star's dedicated keys: Move, Copy, Delete, Show
// Properties, Again and Undo work on whatever is selected — in any window (through the shared
// hooks `inst.selectedNodes()` → vfs ids, else `inst.document()`) or on the desktop.
//
//   Show Properties  Mod+I        a floating property sheet (built-in, derived, stored props, tags)
//   Move             F3 · Alt+Shift+M   then click the destination: a folder (Files, desktop),
//   Copy             F4 · Alt+Shift+C   a Files window, a Dock app or any window. Esc cancels.
//   Again            F5 · Mod+Y   repeat the last generic command on the current selection
//   Delete           Mod+Backspace (when the app doesn't handle it): to Trash, or asks
//   Undo             Mod+Z (outside text fields, when the app doesn't handle it)
//
// The keys are matched on `window` in the bubble phase, after js/main.js, so an app's own menu
// shortcut (which calls preventDefault) always wins. Right-click menus get an "Object" group from
// `objectMenuItems(win)` (js/core/contextmenu.js).
import { h, toast, matchShortcut, isEditable, formatBytes, formatDate } from './util.js';
import { icon } from './icons.js';
import { vfs, TAG_COLORS } from './vfs.js';
import { wm } from './wm.js';
import { apps, appForNode } from './apps.js';
import { dnd } from './dnd.js';
import { nodesToPayload, payloadIcon } from './payload.js';
import { isPopoverOpen, closePopover } from './popover.js';
import { confirm as sheetConfirm } from './sheet.js';
import { bus } from './bus.js';

const undoStack = [];        // { label, undo() }
let last = null;             // { cmd, dest? } for Again
let desktopSource = null;    // () => [node ids] selected on the desktop (set by the desktop module)
let pointer = { x: innerWidth / 2, y: innerHeight / 2 };
let pick = null;             // an active Move/Copy "click the destination" state

export const KEYS = {
  props: ['Mod+I'],
  move: ['F3', 'Alt+Shift+M'],
  copy: ['F4', 'Alt+Shift+C'],
  again: ['F5', 'Mod+Y'],
  del: ['Mod+Backspace'],
  undo: ['Mod+Z'],
};

// ---------------------------------------------------------------------------------- selection
const safe = fn => { try { return fn(); } catch (e) { console.error(e); return null; } };

/** The vfs ids the generic commands act on: the active window's selection, else its document;
 *  with no active window, the desktop selection. */
export function targetIds(win = wm.active()) {
  if (!win) return (safe(() => desktopSource?.()) || []).filter(id => vfs.get(id));
  let ids = safe(() => win.inst.selectedNodes?.()) || [];
  if (!ids.length && win.appId === 'files' && Array.isArray(win.selection?.ids)) ids = win.selection.ids; // older Files
  if (!ids.length) {
    const doc = safe(() => win.inst.document?.()) ?? (typeof win.params?.id === 'string' ? win.params.id : null);
    if (doc && vfs.get(doc)?.type !== 'dir') ids = [doc];
    else if (doc && win.appId !== 'files') ids = [doc];
  }
  return ids.filter(id => id && vfs.get(id));
}
const targetNodes = win => targetIds(win).map(id => vfs.get(id)).filter(Boolean);

/** The desktop (icons on the wallpaper) tells the commands what is selected there. */
export function setDesktopSource(fn) { desktopSource = fn; }

const plural = (n, w = 'item') => `${n} ${w}${n === 1 ? '' : 's'}`;
const nameOf = list => (list.length === 1 ? `“${list[0].name}”` : plural(list.length));
const writable = n => !n.virtual && n.id !== 'root' && vfs.isWritable(n);

function pushUndo(label, undo) {
  undoStack.push({ label, undo });
  if (undoStack.length > 30) undoStack.shift();
}
function undoLast() {
  const u = undoStack.pop();
  if (!u) return false;
  safe(u.undo);
  toast(`Undid ${u.label}`);
  return true;
}
const withUndo = (msg, label, undo) => {
  const entry = { label, undo };
  undoStack.push(entry);
  if (undoStack.length > 30) undoStack.shift();
  toast(msg, { undo: () => { const i = undoStack.indexOf(entry); if (i >= 0) undoStack.splice(i, 1); safe(undo); } });
};

// ---------------------------------------------------------------------------------- Move / Copy
function moveInto(list, destId) {
  const dest = vfs.get(destId);
  if (!dest) return false;
  const p = nodesToPayload(list);
  if (!vfs.accepts(destId, p)) { toast(`Can’t move ${nameOf(list)} into “${dest.name}”`); return false; }
  if (vfs.isSmart(dest) || dest.virtual) {
    const before = list.map(n => ({ id: n.id, props: vfs.storedProps(n.id), tags: [...(n.tags || [])] }));
    vfs.drop(destId, p);
    withUndo(vfs.isSmart(dest) ? `${list.length === 1 ? nameOf(list) + ' now matches' : plural(list.length) + ' now match'} “${dest.name}”` : `Moved ${nameOf(list)} to “${dest.name}”`,
      'Move', () => before.forEach(b => restoreProps(b)));
    return true;
  }
  const moved = list.filter(n => !n.virtual && n.parent !== destId && vfs.accepts(destId, { type: 'file', id: n.id })).map(n => ({ id: n.id, from: n.parent, name: n.name }));
  moved.forEach(m => vfs.move(m.id, destId));
  if (!moved.length) { toast(`Already in “${dest.name}”`); return false; }
  withUndo(`Moved ${moved.length === 1 ? '“' + moved[0].name + '”' : plural(moved.length)} to “${dest.name}”`, 'Move',
    () => moved.forEach(m => { if (vfs.get(m.id) && vfs.get(m.from)) { vfs.move(m.id, m.from); if (vfs.get(m.id).name !== m.name) vfs.rename(m.id, m.name); } }));
  return true;
}

function copyInto(list, destId) {
  const dest = vfs.get(destId);
  if (!dest) return false;
  if (vfs.isSmart(dest) || dest.virtual) return moveInto(list, destId); // a smart folder or drawer takes properties / the object
  const made = [];
  for (const n of list) {
    if (n.virtual) {
      // a mounted object: a plain file with its name and properties (and text, if it has any)
      const c = vfs.create(destId, n.name, { kind: n.kind, content: n.text || '', props: { ...(n.props || {}) } });
      if (c) made.push(c.id);
    } else {
      const c = vfs.copy(n.id, destId);
      if (c) made.push(c.id);
    }
  }
  if (!made.length) { toast(`Can’t copy ${nameOf(list)} into “${dest.name}”`); return false; }
  withUndo(`Copied ${nameOf(list)} to “${dest.name}”`, 'Copy', () => made.forEach(id => vfs.get(id) && vfs.remove(id)));
  return true;
}

function restoreProps(b) {
  const now = vfs.storedProps(b.id), patch = { tags: b.tags };
  for (const k of Object.keys(now)) if (!(k in b.props)) patch[k] = null;
  vfs.setProps(b.id, { ...patch, ...b.props });
}

/** Hand the objects to an app (a Dock tile): its frontmost window takes them, or a new one opens. */
function sendToApp(list, appId) {
  const p = nodesToPayload(list);
  const w = wm.list().filter(x => x.appId === appId).sort((a, b) => b.z - a.z)[0];
  if (w) { if (w.minimized) wm.unminimize(w.id); wm.deliver(w.id, p); return true; }
  if (list.length === 1 && appForNode(list[0]) === appId) { wm.openNode(list[0]); return true; }
  const nw = wm.open(appId, appId === 'files' ? { id: 'root' } : {});
  if (nw) setTimeout(() => wm.deliver(nw.id, p), 60);
  return !!nw;
}

/** Where a click at (x, y) would put the objects: { folder } | { app } | { win } | null. */
function destinationAt(x, y) {
  const el = document.elementFromPoint(x, y);
  if (!el) return null;
  for (let e = el; e && e !== document.body; e = e.parentElement) {
    if (e.classList?.contains('window') || e.id === 'dock' || e.id === 'panel') break;
    const id = e.dataset?.nodeId || e.dataset?.id;
    if (id && vfs.get(id)?.type === 'dir') return { folder: id, el: e };
  }
  const tile = el.closest('#dock .dock-app[data-app]');
  if (tile) return { app: tile.dataset.app, el: tile };
  const winEl = el.closest('#workspace .window');
  if (winEl) {
    const win = wm.get(winEl.dataset.id);
    if (!win) return null;
    if (win.appId === 'files') {
      const f = safe(() => win.inst.document?.()) || win.inst.folder;
      if (f && vfs.get(f)?.type === 'dir') return { folder: f, el: win.body, win: win.id };
    }
    return { win: win.id, el: win.body };
  }
  if ((el === wm.workspace() || el.id === 'wallpaper' || el.closest('#desktop, .desktop')) && vfs.get('desktop')?.type === 'dir') return { folder: 'desktop', el: null };
  return null;
}

function perform(cmd, list, dest) {
  if (!list.length || !dest) return false;
  if (dest.folder) return cmd === 'move' ? moveInto(list, dest.folder) : copyInto(list, dest.folder);
  if (dest.app) return sendToApp(list, dest.app);
  if (dest.win && wm.get(dest.win)) { wm.deliver(dest.win, nodesToPayload(list)); return true; }
  return false;
}

/** Star-style Move/Copy: the selection hangs on the pointer until you click a destination. */
function startPick(cmd) {
  const list = targetNodes();
  if (!list.length) { toast('Select something to ' + (cmd === 'move' ? 'move' : 'copy') + ' first'); return; }
  if (cmd === 'move' && !list.some(n => writable(n) || vfs.mountOf(n)?.setProp)) { toast(`${nameOf(list)} can’t be moved`); return; }
  cancelPick();
  closePopover();
  const payload = nodesToPayload(list);
  const verb = cmd === 'move' ? 'Move' : 'Copy';
  pick = { cmd, list, payload };
  const hint = h('div', { class: 'cmd-hint', role: 'status' },
    h('b', null, `${verb} ${list.length === 1 ? '“' + list[0].name + '”' : plural(list.length)} to…`),
    h('span', null, 'Click a folder, a window or a Dock app · Esc cancels'));
  document.getElementById('screen').append(hint);
  requestAnimationFrame(() => hint.classList.add('show'));
  pick.hint = hint;
  document.body.classList.add('cmd-picking', 'cmd-' + cmd);

  // Our pointer handlers are registered before dnd's own, so they run first.
  const down = e => {
    if (e.button > 0) return;
    e.preventDefault(); e.stopPropagation();
    // a tap (touch/pen) has no hover: bring dnd's target up to date at the tap position
    window.dispatchEvent(new PointerEvent('pointermove', { clientX: e.clientX, clientY: e.clientY, pointerType: e.pointerType }));
  };
  const up = e => {
    if (!pick || e.button > 0) return;
    const dest = destinationAt(e.clientX, e.clientY);
    swallowClick();
    if (dest?.folder || dest?.app || (dest?.win && pick.cmd === 'copy')) {
      e.stopImmediatePropagation(); e.preventDefault();
      const p = pick;
      finishPick();
      dnd.cancel();
      if (perform(p.cmd, p.list, dest)) last = { cmd: p.cmd, dest: { folder: dest.folder, app: dest.app, win: dest.win } };
      return;
    }
    // anything else: dnd delivers the objects to the window under the pointer (or nothing)
    if (dest?.win) last = { cmd: pick.cmd, dest: { win: dest.win } };
  };
  const move = e => {
    pointer = { x: e.clientX, y: e.clientY };
    const d = destinationAt(e.clientX, e.clientY);
    const el = d?.folder && d.el && !d.win ? d.el : d?.app ? d.el : null;
    if (el !== pick?.hot) { pick?.hot?.classList.remove('cmd-target'); if (pick) pick.hot = el; el?.classList.add('cmd-target'); }
  };
  window.addEventListener('pointerdown', down, true);
  window.addEventListener('pointerup', up, true);
  window.addEventListener('pointermove', move, true);
  pick.cleanup = () => {
    window.removeEventListener('pointerdown', down, true);
    window.removeEventListener('pointerup', up, true);
    window.removeEventListener('pointermove', move, true);
  };
  pick.offEnd = bus.on('dnd:end', () => finishPick());
  dnd.begin({ clientX: pointer.x, clientY: pointer.y }, payload);
  const g = dnd.active?.ghost;
  if (g) { g.classList.add('cmd-ghost'); g.append(h('span', { class: 'cmd-verb' }, verb)); }
}

function swallowClick() {
  const stop = e => { e.preventDefault(); e.stopPropagation(); };
  window.addEventListener('click', stop, { capture: true, once: true });
  setTimeout(() => window.removeEventListener('click', stop, true), 350);
}

function finishPick() {
  if (!pick) return;
  const p = pick;
  pick = null;
  p.cleanup();
  p.offEnd?.();
  p.hot?.classList.remove('cmd-target');
  document.body.classList.remove('cmd-picking', 'cmd-move', 'cmd-copy');
  p.hint.classList.remove('show');
  setTimeout(() => p.hint.remove(), 220);
}
function cancelPick() { if (pick) { finishPick(); dnd.cancel(); } }

// ---------------------------------------------------------------------------------- Delete
async function deleteSel() {
  const win = wm.active();
  const list = targetNodes(win).filter(writable);
  if (!list.length) { toast('Nothing here can be deleted'); return; }
  const trash = vfs.get('trash') || vfs.ensureFolder('trash');
  const inTrash = n => trash && vfs.isAncestor(trash.id, n.id);
  if (trash?.type === 'dir' && !list.some(inTrash)) {
    const moved = list.map(n => ({ id: n.id, from: n.parent, name: n.name }));
    moved.forEach(m => vfs.move(m.id, trash.id));
    last = { cmd: 'del' };
    withUndo(`Moved ${nameOf(list)} to the Trash`, 'Move to Trash', () => moved.forEach(m => { if (vfs.get(m.id) && vfs.get(m.from)) { vfs.move(m.id, m.from); if (vfs.get(m.id).name !== m.name) vfs.rename(m.id, m.name); } }));
    return;
  }
  const opts = { title: `Delete ${nameOf(list)}?`, message: 'This can’t be undone.', ok: 'Delete', danger: true };
  const ok = win ? await sheetConfirm(win, opts) : await cardConfirm(opts);
  if (!ok) return;
  list.forEach(n => vfs.get(n.id) && vfs.remove(n.id));
  last = { cmd: 'del' };
  toast(`Deleted ${nameOf(list)}`);
}

/** A small centred confirmation card, for the desktop (no window to hang a sheet from). */
function cardConfirm({ title, message, ok = 'OK', danger }) {
  return new Promise(resolve => {
    const prev = document.activeElement;
    const yes = h('button', { class: 'btn primary' + (danger ? ' danger' : '') }, ok);
    const no = h('button', { class: 'btn' }, 'Cancel');
    const card = h('div', { class: 'cmd-confirm', role: 'alertdialog', 'aria-modal': 'true', 'aria-label': title },
      h('h3', null, title), message ? h('p', null, message) : null, h('div', { class: 'cmd-confirm-actions' }, no, yes));
    const scrim = h('div', { class: 'cmd-scrim' }, card);
    const done = v => { scrim.classList.remove('show'); setTimeout(() => scrim.remove(), 200); prev?.focus?.(); resolve(v); };
    yes.addEventListener('click', () => done(true));
    no.addEventListener('click', () => done(false));
    scrim.addEventListener('pointerdown', e => { if (e.target === scrim) done(false); });
    card.addEventListener('keydown', e => { if (e.key === 'Escape') { e.stopPropagation(); done(false); } });
    document.getElementById('screen').append(scrim);
    requestAnimationFrame(() => scrim.classList.add('show'));
    setTimeout(() => yes.focus(), 30);
  });
}

// ---------------------------------------------------------------------------------- Again
function again() {
  if (!last) { toast('Nothing to repeat yet'); return; }
  const list = targetNodes();
  if (last.cmd === 'props') return showProperties();
  if (last.cmd === 'del') return deleteSel();
  if (!list.length) { toast('Select something first'); return; }
  if (last.dest && (last.dest.folder ? vfs.get(last.dest.folder) : last.dest.app ? apps[last.dest.app] : wm.get(last.dest.win))) perform(last.cmd, list, last.dest);
  else startPick(last.cmd);
}

// ---------------------------------------------------------------------------------- Copy Link
function copyLink(list) {
  const text = list.map(n => (n.virtual ? vfs.pathOf(n.id) : `vfs:${n.id}`)).join('\n');
  navigator.clipboard?.writeText(text).catch(() => {});
  toast(list.length === 1 ? `Copied link to “${list[0].name}”` : `Copied ${plural(list.length, 'link')}`);
}

// ---------------------------------------------------------------------------------- Property sheet
let sheet = null;            // { el, ids, off, prevFocus }
const BUILTIN_ROWS = [['kindLabel', 'Kind'], ['size', 'Size'], ['path', 'Path'], ['created', 'Created'], ['modified', 'Modified']];
const HIDDEN = new Set(['id', 'name', 'type', 'kind', 'kindlabel', 'ext', 'size', 'created', 'modified', 'path', 'folder', 'tags']);

function fmtValue(key, v) {
  if (v == null || v === '') return '—';
  const info = vfs.propInfo(key, v);
  if (info.type === 'rating') { const r = Math.max(0, Math.min(5, Math.round(+v || 0))); return '★★★★★'.slice(0, r) + '☆☆☆☆☆'.slice(0, 5 - r); }
  if (typeof v === 'boolean' || info.type === 'bool') return v ? 'Yes' : 'No';
  if (info.type === 'date' || ((key === 'created' || key === 'modified') && typeof v === 'number')) {
    if (typeof v === 'string' && /^\d{4}-\d\d-\d\d$/.test(v)) return new Date(v + 'T00:00').toLocaleDateString(undefined, { dateStyle: 'medium' });
    const t = typeof v === 'number' ? v : Date.parse(v);
    return Number.isNaN(t) ? String(v) : formatDate(t);
  }
  if (Array.isArray(v)) return v.join(', ') || '—';
  return String(v);
}
const editText = v => (v == null ? '' : Array.isArray(v) ? v.join(', ') : typeof v === 'boolean' ? (v ? 'yes' : 'no') : String(v));
function coerce(key, raw) {
  const v = String(raw ?? '').trim();
  if (!v) return null;
  const t = vfs.propInfo(key).type;
  if (t === 'number') return Number.isNaN(+v) ? v : +v;
  if (t === 'rating') return Math.max(0, Math.min(5, Math.round(+v) || 0)) || null;
  if (t === 'bool') return /^(yes|true|1|on|y)$/i.test(v);
  if (t === 'list') return v.split(',').map(x => x.trim()).filter(Boolean);
  if (/^(yes|true)$/i.test(v)) return true;
  if (/^(no|false)$/i.test(v)) return false;
  if (/^-?\d+(\.\d+)?$/.test(v)) return +v;
  return v;
}

/** Edit stored props of every node in `ids`, with one undo step. */
function editProps(ids, patch, label = 'Property Change') {
  const before = ids.map(id => ({ id, props: vfs.storedProps(id), tags: [...(vfs.get(id)?.tags || [])], name: vfs.get(id)?.name }));
  ids.forEach(id => vfs.setProps(id, patch));
  pushUndo(label, () => before.forEach(b => { if (!vfs.get(b.id)) return; restoreProps(b); if (b.name && vfs.get(b.id).name !== b.name) vfs.rename(b.id, b.name); }));
}

export function showProperties(ids = targetIds()) {
  ids = ids.filter(id => vfs.get(id));
  if (!ids.length) { toast('Select something to see its properties'); return; }
  last = { cmd: 'props' };
  const prevFocus = sheet ? sheet.prevFocus : document.activeElement;
  const prevRect = sheet?.el.getBoundingClientRect();
  closeProperties(true);
  const el = h('div', { class: 'propsheet', role: 'dialog', 'aria-modal': 'false', 'aria-labelledby': 'ps-title', tabindex: '-1' });
  sheet = { el, ids, prevFocus };
  renderSheet();
  document.getElementById('screen').append(el);
  // over the active window (or the screen centre); a reopened sheet keeps its place
  const W = innerWidth, H = innerHeight, r = el.getBoundingClientRect();
  let x, y;
  if (prevRect) { x = prevRect.left; y = prevRect.top; }
  else {
    const wr = wm.active()?.el.getBoundingClientRect();
    x = wr ? wr.left + (wr.width - r.width) / 2 : (W - r.width) / 2;
    y = wr ? wr.top + 56 : (H - r.height) / 3;
  }
  el.style.left = Math.max(8, Math.min(W - r.width - 8, x)) + 'px';
  el.style.top = Math.max(8, Math.min(H - Math.min(r.height, H * 0.8) - 8, y)) + 'px';
  requestAnimationFrame(() => el.classList.add('open'));
  setTimeout(() => (el.querySelector('.ps-name') || el).focus({ preventScroll: true }), 40);
  let t = 0;
  sheet.off = bus.on('vfs', ev => {
    if (!sheet || sheet.el !== el) return;
    if (ev?.type === 'remove' || ev?.type === 'reset') { sheet.ids = sheet.ids.filter(id => vfs.get(id)); if (!sheet.ids.length) return closeProperties(); }
    clearTimeout(t);
    t = setTimeout(() => { if (sheet?.el === el && !el.contains(document.activeElement?.closest?.('input'))) renderSheet(); }, 60);
  });
  el.addEventListener('keydown', e => {
    if (e.key === 'Escape') { e.stopPropagation(); e.preventDefault(); if (isEditable(e.target) && e.target.value !== e.target.defaultValue) { e.target.value = e.target.defaultValue; e.target.blur(); return; } closeProperties(); }
  });
  dragBy(el.querySelector('.ps-head'), el);
}

export function closeProperties(replacing) {
  if (!sheet) return;
  const s = sheet;
  sheet = null;
  s.off?.();
  s.el.classList.remove('open');
  setTimeout(() => s.el.remove(), 180);
  if (!replacing && s.prevFocus?.isConnected) s.prevFocus.focus?.({ preventScroll: true });
}
export const isPropertiesOpen = () => !!sheet;

function dragBy(handle, el) {
  handle.addEventListener('pointerdown', e => {
    if (e.button !== 0 || e.target.closest('button, input')) return;
    e.preventDefault();
    const r = el.getBoundingClientRect(), sx = e.clientX - r.left, sy = e.clientY - r.top;
    const mv = ev => {
      el.style.left = Math.max(8 - r.width / 2, Math.min(innerWidth - r.width / 2, ev.clientX - sx)) + 'px';
      el.style.top = Math.max(8, Math.min(innerHeight - 40, ev.clientY - sy)) + 'px';
    };
    const up = () => { window.removeEventListener('pointermove', mv); window.removeEventListener('pointerup', up); el.classList.remove('dragging'); };
    el.classList.add('dragging');
    window.addEventListener('pointermove', mv);
    window.addEventListener('pointerup', up);
  });
}

function renderSheet() {
  const { el } = sheet;
  const nodes = sheet.ids.map(id => vfs.get(id)).filter(Boolean);
  if (!nodes.length) return closeProperties();
  const one = nodes.length === 1 ? nodes[0] : null;
  const ids = nodes.map(n => n.id);
  const props = nodes.map(n => vfs.props(n));
  const canEdit = nodes.every(n => !n.virtual ? n.id !== 'root' : !!vfs.mountOf(n)?.setProp);
  const scroll = el.querySelector('.ps-body')?.scrollTop || 0;

  // header
  const kinds = [...new Set(props.map(p => p.kindLabel || p.kind))];
  const title = one ? one.name : `${nodes.length} Items`;
  const sub = one ? [props[0].kindLabel, one.virtual ? 'in ' + (vfs.mountOf(one)?.name || 'a drawer') : null].filter(Boolean).join(' · ')
    : kinds.length === 1 ? `${kinds[0]} · ${formatBytes(props.reduce((s, p) => s + (+p.size || 0), 0))}` : `${kinds.length} kinds · ${formatBytes(props.reduce((s, p) => s + (+p.size || 0), 0))}`;
  const close = h('button', { class: 'ps-close', title: 'Close (Esc)', 'aria-label': 'Close' }, icon('x', 14, 2.2));
  close.addEventListener('click', () => closeProperties());
  const head = h('header', { class: 'ps-head' },
    h('span', { class: 'ps-icon' }, one ? payloadIcon({ type: 'file', id: one.id }, 22) : icon('layers', 22)),
    h('div', { class: 'ps-titles' }, h('div', { class: 'ps-kicker' }, 'Properties'), h('h2', { id: 'ps-title' }, title), h('div', { class: 'ps-sub' }, sub)),
    close);

  const body = h('div', { class: 'ps-body' });
  const section = (name, ...kids) => h('section', { class: 'ps-sec', 'aria-label': name }, h('h3', null, name), ...kids);

  // General: name + built-ins
  const gen = h('dl', { class: 'ps-grid' });
  if (one) {
    const nm = h('input', { class: 'field ps-name', type: 'text', value: one.name, spellcheck: false, 'aria-label': 'Name', readOnly: !(writable(one) || vfs.mountOf(one)?.rename) });
    nm.defaultValue = one.name;
    const commit = () => { const v = nm.value.trim(); if (v && v !== one.name) editProps([one.id], { name: v }, 'Rename'); };
    nm.addEventListener('change', commit);
    nm.addEventListener('keydown', e => { if (e.key === 'Enter') { commit(); nm.blur(); } });
    gen.append(h('dt', null, 'Name'), h('dd', null, nm));
    for (const [k, label] of BUILTIN_ROWS) {
      let v = props[0][k];
      if (k === 'kindLabel') continue;
      if (k === 'size') { if (one.type === 'dir') v = vfs.size(one.id); v = v != null ? formatBytes(+v || 0) : '—'; }
      else v = fmtValue(k, v);
      const dd = h('dd', { title: v }, v);
      if (k === 'path' && !one.virtual) {
        const b = h('button', { class: 'ps-link', title: 'Show in Files' }, icon('folder', 13), 'Show');
        b.addEventListener('click', () => { closeProperties(); wm.open('files', { id: one.parent || 'root', select: one.id }); });
        dd.append(b);
      }
      gen.append(h('dt', null, label), dd);
    }
  } else {
    const names = nodes.slice(0, 4).map(n => n.name).join(', ') + (nodes.length > 4 ? `, +${nodes.length - 4}` : '');
    gen.append(h('dt', null, 'Items'), h('dd', { title: names }, names));
    const folders = [...new Set(props.map(p => p.folder || p.path))];
    gen.append(h('dt', null, 'Where'), h('dd', null, folders.length === 1 ? folders[0] || '—' : `${folders.length} folders`));
    const mod = Math.max(...props.map(p => +p.modified || 0));
    gen.append(h('dt', null, 'Modified'), h('dd', null, mod ? formatDate(mod) + ' (latest)' : '—'));
  }
  body.append(section('General', gen));

  // Tags (real files): tri-state for several
  if (nodes.some(n => !n.virtual)) {
    const real = nodes.filter(n => !n.virtual);
    const row = h('div', { class: 'ps-tags', role: 'group', 'aria-label': 'Tags' }, TAG_COLORS.map(t => {
      const count = real.filter(n => n.tags?.includes(t.id)).length;
      const on = count === real.length, some = count > 0 && !on;
      const b = h('button', { class: 'tag-dot' + (on ? ' on' : '') + (some ? ' some' : ''), style: { '--c': t.color }, title: t.name, 'aria-label': t.name, 'aria-pressed': on ? 'true' : some ? 'mixed' : 'false' }, icon(some ? 'minus' : 'check', 13, 3));
      b.addEventListener('click', () => {
        const before = real.map(n => ({ id: n.id, tags: [...(n.tags || [])] }));
        real.forEach(n => vfs.update(n.id, { tags: on ? (n.tags || []).filter(x => x !== t.id) : [...new Set([...(n.tags || []), t.id])] }));
        pushUndo('Tag Change', () => before.forEach(x => vfs.get(x.id) && vfs.update(x.id, { tags: x.tags })));
      });
      return b;
    }));
    body.append(section('Tags', row));
  }

  // Properties: derived (from the content, read-only) and stored (editable)
  const stored = nodes.map(n => (n.virtual ? { ...(n.props || {}) } : vfs.storedProps(n)));
  const derived = nodes.map(n => (n.virtual ? {} : vfs.derivedProps(n)));
  const keys = [...new Set([...props.flatMap(p => Object.keys(p))])].filter(k => !HIDDEN.has(k.toLowerCase()))
    .filter(k => props.every(p => k in p) || stored.some(s => k in s));
  const grid = h('dl', { class: 'ps-grid ps-props' });
  for (const k of keys.sort((a, b) => (vfs.propInfo(a).label || a).localeCompare(vfs.propInfo(b).label || b))) {
    const vals = props.map(p => p[k]);
    const same = vals.every(v => JSON.stringify(v) === JSON.stringify(vals[0]));
    const isStored = stored.every(s => k in s) || (!derived.some(d => k in d) && stored.some(s => k in s));
    const info = vfs.propInfo(k, vals[0]);
    const dt = h('dt', { title: k }, info.label || k);
    if (isStored && canEdit) {
      const inp = h('input', { class: 'field', type: 'text', value: same ? editText(vals[0]) : '', placeholder: same ? '' : 'Mixed', spellcheck: false, 'aria-label': info.label || k });
      inp.defaultValue = inp.value;
      const commit = () => { if (inp.value !== inp.defaultValue) editProps(ids, { [k]: coerce(k, inp.value) }); };
      inp.addEventListener('change', commit);
      inp.addEventListener('keydown', e => { if (e.key === 'Enter') { commit(); inp.blur(); } });
      const rm = h('button', { class: 'ps-rm', title: `Remove “${info.label || k}”`, 'aria-label': `Remove ${info.label || k}` }, icon('x', 12, 2.2));
      rm.addEventListener('click', () => editProps(ids, { [k]: null }, 'Remove Property'));
      grid.append(dt, h('dd', { class: 'ps-edit' }, inp, rm));
    } else {
      const txt = same ? fmtValue(k, vals[0]) : 'Mixed';
      grid.append(dt, h('dd', { title: txt + (isStored ? '' : ' — from the content') }, h('span', { class: same ? '' : 'ps-mixed' }, txt), isStored ? null : h('i', { class: 'ps-derived', 'aria-hidden': 'true' }, 'auto')));
    }
  }
  if (!keys.length) grid.append(h('p', { class: 'ps-empty' }, 'No properties yet.'));
  const propSec = section('Properties', grid);
  if (canEdit) {
    const described = vfs.describedProps().filter(d => !HIDDEN.has(d.key));
    const key = h('input', { class: 'field', type: 'text', placeholder: 'Property', list: 'ps-keys', spellcheck: false, 'aria-label': 'New property name' });
    const val = h('input', { class: 'field', type: 'text', placeholder: 'Value', spellcheck: false, 'aria-label': 'New property value' });
    const add = h('button', { class: 'ps-add', title: 'Add Property', 'aria-label': 'Add Property' }, icon('plus', 14, 2.2));
    const doAdd = () => {
      const k = key.value.trim().toLowerCase().replace(/\s+/g, '-');
      if (!k || HIDDEN.has(k)) { key.focus(); return; }
      if (!val.value.trim()) { val.focus(); return; }
      editProps(ids, { [k]: coerce(k, val.value) }, 'Add Property');
      key.value = val.value = '';
      requestAnimationFrame(() => sheet?.el.querySelector('.ps-addrow input')?.focus());
    };
    add.addEventListener('click', doAdd);
    [key, val].forEach(i => i.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); doAdd(); } }));
    propSec.append(h('div', { class: 'ps-addrow' }, key, val, add, h('datalist', { id: 'ps-keys' }, described.map(d => h('option', { value: d.key }, d.label)))));
    propSec.append(h('p', { class: 'ps-note' }, 'Numbers, yes/no, dates (2026-12-05) and lists (a, b) are understood. Properties marked “auto” come from the content.'));
  } else if (nodes.some(n => n.virtual)) {
    propSec.append(h('p', { class: 'ps-note' }, 'This object belongs to its app’s drawer; its properties are read-only here.'));
  }
  body.append(propSec);

  const foot = h('footer', { class: 'ps-foot' },
    h('span', { class: 'ps-hint' }, 'Changes apply at once · Esc closes'),
    h('button', { class: 'btn primary', onclick: () => closeProperties() }, 'Done'));
  el.replaceChildren(head, body, foot);
  body.scrollTop = scroll;
}

// ---------------------------------------------------------------------------------- menus
/** The "Object" group appended to right-click menus when the window has a file selection. */
export function objectMenuItems(win, existing = []) {
  const list = win ? (safe(() => win.inst.selectedNodes?.()) || []).map(id => vfs.get(id)).filter(Boolean) : targetNodes(null);
  if (!list.length) return [];
  const have = new Set(existing.filter(x => x && x.label).map(x => x.label.replace(/…$/, '')));
  const items = [
    { label: 'Show Properties', icon: 'info', shortcut: KEYS.props[0], action: () => showProperties(list.map(n => n.id)) },
    { label: 'Move…', icon: 'arrow-right', shortcut: KEYS.move[0], disabled: !list.some(n => writable(n) || vfs.mountOf(n)?.setProp), action: () => startPick('move') },
    { label: 'Copy…', icon: 'copy', shortcut: KEYS.copy[0], action: () => startPick('copy') },
    { label: 'Copy Link', icon: 'link', action: () => copyLink(list) },
  ].filter(it => !have.has(it.label.replace(/…$/, '')));
  return items.length ? ['-', { header: 'Object' }, ...items] : [];
}

// ---------------------------------------------------------------------------------- keyboard
const blocked = () => document.body.classList.contains('overview-open') || document.getElementById('launcher')?.classList.contains('open') || isPopoverOpen('menu') || wm.active()?.el.classList.contains('has-sheet');
const any = (e, list) => list.some(s => matchShortcut(e, s));

window.addEventListener('pointermove', e => { pointer = { x: e.clientX, y: e.clientY }; }, { passive: true, capture: true });
window.addEventListener('keydown', e => {
  if (pick && e.key === 'Escape') { e.preventDefault(); cancelPick(); return; }
  if (e.defaultPrevented || e.isComposing || !window.__atelierBooted) return;
  if (e.target.closest?.('.sheet, .cmd-confirm')) return;
  const editable = isEditable(e.target);
  const inSheet = !!e.target.closest?.('.propsheet');
  if (blocked()) return;
  const run = fn => { e.preventDefault(); fn(); };
  if (any(e, KEYS.props) && !editable) return run(() => (sheet && !inSheet ? closeProperties() : showProperties()));
  if (inSheet) return;
  if (any(e, KEYS.move) && !(editable && e.altKey)) return run(() => startPick('move'));
  if (any(e, KEYS.copy) && !(editable && e.altKey)) return run(() => startPick('copy'));
  if (any(e, KEYS.again) && !editable) return run(again);
  if (editable) return;
  if (any(e, KEYS.del) && targetIds().length) return run(deleteSel);
  if (any(e, KEYS.undo) && undoStack.length) return run(undoLast);
});

export const commands = {
  KEYS, targetIds, showProperties, closeProperties, isPropertiesOpen,
  move: () => startPick('move'), copy: () => startPick('copy'), cancel: cancelPick,
  moveTo: (ids, folderId) => moveInto(ids.map(id => vfs.get(id)).filter(Boolean), folderId),
  copyTo: (ids, folderId) => copyInto(ids.map(id => vfs.get(id)).filter(Boolean), folderId),
  again, delete: deleteSel, undo: undoLast, copyLink: ids => copyLink(ids.map(id => vfs.get(id)).filter(Boolean)),
  objectMenuItems, setDesktopSource,
};
