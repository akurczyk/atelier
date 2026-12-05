// The desktop as a document: Home/Desktop rendered spatially on the wallpaper, below the windows
// (a layer inside #workspace). Icons sit at remembered positions (stored props `x`, `y`, in px from
// the workspace's top-left, snapped to a grid); new items fill free cells from the top-right, like
// the Finder, keeping the bottom-left (clock, colour filter) clear.
// Click / Mod-click / Shift-click / rubber band select; drag moves icons (or drops them on windows,
// folders and the Dock: file payloads); files dropped from elsewhere move into Home/Desktop at the
// drop point; double-click or Enter opens; arrows move the selection; Delete moves to the Trash.
import { h, modDown, rafThrottle, isEditable, toast } from './util.js';
import { icon } from './icons.js';
import { bus } from './bus.js';
import { vfs } from './vfs.js';
import { wm } from './wm.js';
import { dnd } from './dnd.js';
import { nodesToPayload, KIND_ICON } from './payload.js';
import { openContextMenu, desktopItems } from './contextmenu.js';
import { isPopoverOpen } from './popover.js';
import { deskConfirm } from './desksheet.js';
import { commands, setDesktopSource } from './commands.js';
import { quickLook } from './quicklook.js';
import * as F from '../apps/files.js';

export const DESK = 'desktop';
const CW = 92, CH = 96, PAD = 10, BOTTOM_CLEAR = 64;

vfs.registerFolder({
  id: DESK, name: 'Desktop',
  fill(dir, add) {
    add(dir, 'Inbox notes.txt', { content: 'Inbox notes\n\n- Reply to Priya about the essay deadline\n- Book the climbing wall for Thursday (Tomás)\n- Sunday lunch at Inês’ at 1 — bring Jonas’ book\n- Ask Maya: week numbers in the calendar? (no)\n' });
    add(dir, 'Atelier Studio.url', { kind: 'link', url: 'https://example.com/', props: { host: 'example.com' } });
    add(dir, 'Sketches', { type: 'dir' });
  },
});

let layer, sel = new Set(), anchor = null, els = new Map(), move = null;
const ws = () => wm.workspace();
const items = () => vfs.children(DESK);

export const desktop = {
  init() {
    if (!vfs.get(DESK)) vfs.ensureFolder(DESK);
    layer = h('div', { class: 'desktop', 'aria-label': 'Desktop' });
    ws().prepend(layer);
    layer.addEventListener('pointerdown', onLayerDown);
    layer.addEventListener('contextmenu', onContext);
    dnd.register(layer, { accepts: acceptsDrop, onOver, onLeave: resetMove, onDrop });
    const r = rafThrottle(render);
    bus.on('vfs', r);
    bus.on('wm:layout', r);
    new ResizeObserver(r).observe(ws());
    bus.on('wm:focus', w => { if (w) layer.classList.add('inactive'); else layer.classList.remove('inactive'); });
    document.addEventListener('keydown', onKey);
    setDesktopSource(() => [...sel]);
    render();
  },
  selected: () => [...sel].filter(id => vfs.get(id)),
  select, clear: () => select([]),
  openSel, renameSel, trashSel, newFolder, newNote, cleanUp, sortBy, showProperties, quickLookSel, itemMenu,
  isOn: id => vfs.get(id)?.parent === DESK,
};

// --------------------------------------------------------------------------- layout
const area = () => ({ w: ws().clientWidth, h: ws().clientHeight });
const cols = () => Math.max(1, Math.floor((area().w - 2 * PAD) / CW));
const rows = () => Math.max(1, Math.floor((area().h - PAD - BOTTOM_CLEAR) / CH));
const cellOf = (x, y) => ({ c: Math.max(0, Math.min(cols() - 1, Math.round((x - PAD) / CW))), r: Math.max(0, Math.min(rows() - 1, Math.round((y - PAD) / CH))) });
const posOf = ({ c, r }) => ({ x: PAD + c * CW, y: PAD + r * CH });
const key = ({ c, r }) => c + ':' + r;
const stored = n => (typeof n.props?.x === 'number' && typeof n.props?.y === 'number' ? { x: n.props.x, y: n.props.y } : null);

/** Free cells in Finder order: columns from the right, top to bottom. */
function* freeCells(taken) {
  for (let c = cols() - 1; c >= 0; c--) for (let r = 0; r < rows(); r++) { const k = key({ c, r }); if (!taken.has(k)) yield { c, r }; }
}
/** The nearest free cell to `cell` (spiralling outwards). */
function nearestFree(cell, taken) {
  if (!taken.has(key(cell))) return cell;
  for (let d = 1; d < 40; d++) for (let dc = -d; dc <= d; dc++) for (let dr = -d; dr <= d; dr++) {
    if (Math.max(Math.abs(dc), Math.abs(dr)) !== d) continue;
    const c = { c: cell.c + dc, r: cell.r + dr };
    if (c.c >= 0 && c.r >= 0 && c.c < cols() && c.r < rows() && !taken.has(key(c))) return c;
  }
  return cell;
}

/** Where every item is drawn: its stored place (clamped onto the screen) or a free cell. */
function placements() {
  const out = new Map(), taken = new Set(), loose = [];
  for (const n of items()) {
    const s = stored(n);
    if (!s) { loose.push(n); continue; }
    const cell = nearestFree(cellOf(s.x, s.y), taken);
    taken.add(key(cell));
    out.set(n.id, posOf(cell));
  }
  const free = freeCells(taken);
  for (const n of loose.sort((a, b) => a.created - b.created)) {
    const cell = free.next().value || { c: 0, r: 0 };
    taken.add(key(cell));
    out.set(n.id, posOf(cell));
  }
  return out;
}

// --------------------------------------------------------------------------- render
function thumb(n) {
  if (F.nodeThumb) { try { return F.nodeThumb(n, 46); } catch (e) { console.error(e); } }
  return icon(n.type === 'dir' ? 'folder' : KIND_ICON[n.kind] || 'file', 46, 1.3);
}
const label = n => (n.kind === 'link' || n.kind === 'windowset' || n.kind === 'notice' ? n.name.replace(/\.\w+$/, '') : n.name);

function render() {
  if (!layer) return;
  const list = items(), pos = placements();
  const live = new Set(list.map(n => n.id));
  for (const id of [...sel]) if (!live.has(id)) sel.delete(id);
  for (const [id, el] of els) if (!live.has(id)) { dnd.unregister(el); el.remove(); els.delete(id); }
  for (const n of list) {
    let el = els.get(n.id);
    const sig = [n.name, n.kind, n.modified, n.thumb ? 1 : 0, n.children?.length || 0, (n.tags || []).join()].join('|');
    if (!el) { el = makeItem(n); els.set(n.id, el); layer.append(el); }
    if (el._sig !== sig && !el.classList.contains('renaming')) {
      el._sig = sig;
      el.querySelector('.desk-thumb').replaceChildren(thumb(n));
      el.querySelector('.desk-label').textContent = label(n);
      el.title = n.name;
      el.classList.toggle('is-dir', n.type === 'dir');
    }
    const p = pos.get(n.id);
    el.style.left = p.x + 'px';
    el.style.top = p.y + 'px';
    el.classList.toggle('selected', sel.has(n.id));
  }
}

function makeItem(n) {
  const id = n.id;
  const el = h('div', { class: 'desk-item', dataset: { id }, role: 'button', tabIndex: -1, 'aria-label': n.name },
    h('div', { class: 'desk-thumb' }), h('div', { class: 'desk-label' }));
  el.addEventListener('pointerdown', e => onItemDown(e, id));
  el.addEventListener('dblclick', e => { if (!e.target.closest('.renaming')) openSel(e.altKey); });
  dnd.draggable(el, down => startDrag(down, id), { onEnd: () => { resetMove(); setTimeout(() => { move = null; }); }, filter: () => !el.classList.contains('renaming') });
  // folders on the desktop take drops (not of themselves)
  dnd.register(el, {
    accepts: p => {
      const node = vfs.get(id);
      if (node?.type !== 'dir' || p?.type !== 'file') return false;
      if ((p.ids || [p.id]).includes(id)) return false;
      return vfs.accepts(id, p);
    },
    onDrop: p => { const ids = p.ids || [p.id]; if (vfs.drop(id, p)) { ids.forEach(x => sel.delete(x)); toast(`Moved ${ids.length === 1 ? '“' + (vfs.get(ids[0])?.name || 'item') + '”' : ids.length + ' items'} into “${vfs.get(id).name}”`); } },
  });
  return el;
}

// --------------------------------------------------------------------------- selection
function select(ids, { keepAnchor = false } = {}) {
  sel = new Set(ids.filter(id => vfs.get(id)?.parent === DESK));
  if (!keepAnchor) anchor = ids[ids.length - 1] || null;
  for (const [id, el] of els) el.classList.toggle('selected', sel.has(id));
  bus.emit('desktop:select', [...sel]);
  bus.emit('panel:refresh');
}

function onItemDown(e, id) {
  if (e.button === 2) { if (!sel.has(id)) select([id]); return; }
  if (e.button !== 0 || e.target.closest('.renaming')) return;
  wm.deactivate();
  e.preventDefault();
  if (modDown(e)) { const s = new Set(sel); s.has(id) ? s.delete(id) : s.add(id); select([...s]); return; }
  if (e.shiftKey && anchor) { select([...sel, id], { keepAnchor: true }); return; }
  if (!sel.has(id)) { select([id]); return; }
  // a plain click on an item of a multi-selection selects just it (unless it turns into a drag)
  const up = ev => {
    window.removeEventListener('pointerup', up, true);
    if (!dnd.active && Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) < 6) select([id]);
  };
  window.addEventListener('pointerup', up, true);
}

function onLayerDown(e) {
  if (e.target !== layer || e.button !== 0) return;
  wm.deactivate();
  e.preventDefault();
  const add = modDown(e) || e.shiftKey;
  const base = add ? new Set(sel) : new Set();
  const box = layer.getBoundingClientRect();
  const ox = e.clientX - box.left, oy = e.clientY - box.top;
  let band = null;
  const mv = ev => {
    const x = ev.clientX - box.left, y = ev.clientY - box.top;
    if (!band) { if (Math.hypot(x - ox, y - oy) < 4) return; band = h('div', { class: 'desk-band' }); layer.append(band); }
    const l = Math.min(x, ox), t = Math.min(y, oy), w = Math.abs(x - ox), hh = Math.abs(y - oy);
    Object.assign(band.style, { left: l + 'px', top: t + 'px', width: w + 'px', height: hh + 'px' });
    const next = new Set(base);
    for (const [id, el] of els) {
      const r = el.getBoundingClientRect();
      const L = r.left - box.left, T = r.top - box.top;
      if (L + r.width > l && L < l + w && T + r.height > t && T < t + hh) next.add(id);
    }
    if (next.size !== sel.size || [...next].some(id => !sel.has(id))) select([...next], { keepAnchor: true });
  };
  const up = () => {
    window.removeEventListener('pointermove', mv, true);
    window.removeEventListener('pointerup', up, true);
    if (band) band.remove(); else if (!add) select([]);
  };
  window.addEventListener('pointermove', mv, true);
  window.addEventListener('pointerup', up, true);
}

// --------------------------------------------------------------------------- dragging
function startDrag(down, id) {
  if (!sel.has(id)) select([id]);
  const nodes = [...sel].map(x => vfs.get(x)).filter(Boolean);
  if (!nodes.length) return null;
  const pos = placements();
  move = { x: down.clientX, y: down.clientY, ids: nodes.map(n => n.id), from: new Map(nodes.map(n => [n.id, pos.get(n.id)])) };
  return nodesToPayload(nodes);
}
const ownDrag = p => !!move && p?.type === 'file' && (p.ids || [p.id]).every(id => move.ids.includes(id));

function acceptsDrop(p) {
  if (!p) return false;
  if (ownDrag(p)) return true;
  if (p.type === 'link' || p.type === 'text') return true;
  return p.type === 'file' && vfs.accepts(DESK, p);
}
function onOver(p, e) {
  if (!ownDrag(p)) return;
  const dx = e.clientX - move.x, dy = e.clientY - move.y;
  document.body.classList.add('desk-moving');
  for (const id of move.ids) { const el = els.get(id); if (el) { el.classList.add('moving'); el.style.transform = `translate(${dx}px, ${dy}px)`; } }
}
function resetMove() {
  document.body.classList.remove('desk-moving');
  for (const el of els.values()) { el.classList.remove('moving'); el.style.transform = ''; }
}

function onDrop(p, info) {
  const box = layer.getBoundingClientRect();
  if (ownDrag(p)) {
    const dx = info.x - move.x, dy = info.y - move.y;
    const ids = move.ids;
    move = null;
    resetMove();
    // the others keep their cells; the moved ones take the nearest free cells around the drop
    const pos = placements(), taken = new Set();
    for (const [id, p2] of pos) if (!ids.includes(id)) taken.add(key(cellOf(p2.x, p2.y)));
    for (const id of ids) {
      const from = pos.get(id);
      const cell = nearestFree(cellOf(from.x + dx, from.y + dy), taken);
      taken.add(key(cell));
      // keep everything that was auto-placed where it is now, so nothing shuffles around
      vfs.setProps(id, posOf(cell));
    }
    pinAll(pos, ids);
    return;
  }
  move = null;
  const at = cellOf(info.x - box.left - CW / 2, info.y - box.top - 30);
  const taken = new Set([...placements().values()].map(q => key(cellOf(q.x, q.y))));
  const place = id => { const cell = nearestFree(at, taken); taken.add(key(cell)); vfs.setProps(id, posOf(cell)); };
  if (p.type === 'link') {
    const n = vfs.create(DESK, (p.title || hostOf(p.url) || 'Link').replace(/[/\\:]/g, '-').slice(0, 60) + '.url', { kind: 'link', url: p.url });
    place(n.id); select([n.id]); return;
  }
  if (p.type === 'text') {
    const n = vfs.create(DESK, 'Clipping.txt', { content: p.text });
    place(n.id); select([n.id]); return;
  }
  const ids = (p.ids || [p.id]).filter(id => vfs.accepts(DESK, { type: 'file', id }));
  const from = ids.map(id => ({ id, parent: vfs.get(id)?.parent }));
  vfs.drop(DESK, p);
  const moved = ids.filter(id => vfs.get(id)?.parent === DESK);
  moved.forEach(place);
  if (moved.length) {
    select(moved);
    toast(moved.length === 1 ? `Moved “${vfs.get(moved[0]).name}” to the Desktop` : `Moved ${moved.length} items to the Desktop`,
      { undo: () => from.forEach(f => { if (vfs.get(f.id) && vfs.get(f.parent)) { vfs.move(f.id, f.parent); vfs.setProps(f.id, { x: null, y: null }); } }) });
  }
}
const hostOf = u => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return ''; } };

/** Store the current places of auto-placed items (so a manual move doesn't reshuffle them). */
function pinAll(pos, except = []) {
  for (const n of items()) if (!except.includes(n.id) && !stored(n) && pos.has(n.id)) vfs.setProps(n.id, pos.get(n.id));
}

// --------------------------------------------------------------------------- commands
function selNodes() { return [...sel].map(id => vfs.get(id)).filter(Boolean); }
function openSel() { selNodes().forEach(n => wm.openNode(n)); }

function renameSel() {
  const [n] = selNodes();
  const el = n && els.get(n.id);
  if (!el || !vfs.isWritable(n)) return;
  const lab = el.querySelector('.desk-label');
  lab.textContent = n.name;
  el.classList.add('renaming');
  lab.contentEditable = 'plaintext-only';
  lab.focus();
  const r = document.createRange(), dot = n.type === 'file' ? n.name.lastIndexOf('.') : -1;
  r.setStart(lab.firstChild || lab, 0);
  r.setEnd(lab.firstChild || lab, dot > 0 ? dot : n.name.length);
  getSelection().removeAllRanges(); getSelection().addRange(r);
  let done = false;
  const finish = ok => {
    if (done) return;
    done = true;
    lab.contentEditable = 'false';
    el.classList.remove('renaming');
    const name = lab.textContent.trim();
    el._sig = '';
    if (ok && name && name !== n.name) vfs.rename(n.id, name);
    render();
  };
  lab.addEventListener('keydown', e => {
    e.stopPropagation();
    if (e.key === 'Enter') { e.preventDefault(); finish(true); }
    if (e.key === 'Escape') { e.preventDefault(); finish(false); }
  });
  lab.addEventListener('blur', () => finish(true), { once: true });
}

async function trashSel() {
  const list = selNodes().filter(n => vfs.isWritable(n));
  if (!list.length) return;
  if (commands?.delete) return commands.delete();
  const ok = await deskConfirm({ win: null, title: list.length === 1 ? `Delete “${list[0].name}”?` : `Delete ${list.length} items?`, message: 'This can’t be undone.', ok: 'Delete', danger: true });
  if (ok) list.forEach(n => vfs.remove(n.id));
}

function showProperties() {
  const ids = [...sel];
  if (!ids.length) return;
  wm.deactivate();
  if (commands?.showProperties) return commands.showProperties(ids);
  requestAnimationFrame(() => document.querySelector('#panel .insp-section[data-title="Selection"], #panel .insp-section[data-title$="Selected"]')?.scrollIntoView({ block: 'start', behavior: 'smooth' }));
}
function quickLookSel() { const ids = [...sel]; if (ids.length) quickLook.open(ids); }

/** A new item at a desktop point (client coordinates) or the next free cell. */
function placeNew(n, at) {
  const taken = new Set([...placements()].filter(([id]) => id !== n.id).map(([, q]) => key(cellOf(q.x, q.y))));
  if (at) {
    const box = layer.getBoundingClientRect();
    vfs.setProps(n.id, posOf(nearestFree(cellOf(at.x - box.left - CW / 2, at.y - box.top - 30), taken)));
  }
}
function newFolder(at) {
  wm.deactivate();
  const n = vfs.mkdir(DESK, 'Untitled Folder');
  placeNew(n, at);
  select([n.id]);
  render();
  requestAnimationFrame(renameSel);
}
function newNote(at) {
  const n = vfs.create(DESK, 'New Note.txt', { content: '', meta: { note: true } });
  placeNew(n, at);
  select([n.id]);
  wm.openNode(n);
}

/** Clean Up: every icon onto the nearest free grid cell (keeps the arrangement). */
function cleanUp() {
  const taken = new Set();
  for (const n of items()) {
    const s = stored(n);
    if (!s) continue;
    const cell = nearestFree(cellOf(s.x, s.y), taken);
    taken.add(key(cell));
    vfs.setProps(n.id, posOf(cell));
  }
  const free = freeCells(taken);
  for (const n of items()) if (!stored(n)) { const c = free.next().value; if (c) { taken.add(key(c)); vfs.setProps(n.id, posOf(c)); } }
}
/** Sort by name, kind, date: re-lay all icons in Finder order. */
function sortBy(k) {
  const cmp = {
    name: (a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }),
    kind: (a, b) => (a.type === b.type ? 0 : a.type === 'dir' ? -1 : 1) || a.kind.localeCompare(b.kind) || a.name.localeCompare(b.name),
    modified: (a, b) => b.modified - a.modified,
    created: (a, b) => b.created - a.created,
  }[k] || ((a, b) => a.name.localeCompare(b.name));
  const free = freeCells(new Set());
  items().sort(cmp).forEach(n => { const c = free.next().value; if (c) vfs.setProps(n.id, posOf(c)); });
}

// --------------------------------------------------------------------------- menus & keys
function itemMenu() {
  const list = selNodes();
  if (!list.length) return [];
  const writable = list.every(n => vfs.isWritable(n));
  const one = list.length === 1 ? list[0] : null;
  return [
    list.length > 1 ? { header: `${list.length} Items` } : null,
    { label: list.length > 1 ? 'Open All' : 'Open', icon: 'external', shortcut: 'Enter', action: openSel },
    { label: 'Quick Look', icon: 'eye', shortcut: 'Space', action: quickLookSel },
    '-',
    one && writable ? { label: 'Rename…', icon: 'pencil', shortcut: 'F2', action: renameSel } : null,
    { label: 'Show Properties', icon: 'info', action: showProperties },
    one ? { label: 'Show in Files', icon: 'folder', action: () => wm.open('files', { id: DESK, select: one.id }) } : null,
    one ? { label: 'Copy Link', icon: 'link', action: () => import('./links.js').then(m => m.copyLink(one.id)) } : null,
    writable ? '-' : null,
    writable ? { label: vfs.get('trash') ? 'Move to Trash' : 'Delete…', icon: 'trash', danger: true, shortcut: 'Delete', action: trashSel } : null,
  ].filter(Boolean);
}

function onContext(e) {
  if (e.target.closest('.renaming')) return;
  const item = e.target.closest('.desk-item');
  wm.deactivate();
  if (item) {
    if (!sel.has(item.dataset.id)) select([item.dataset.id]);
    openContextMenu(e, itemMenu());
  } else {
    openContextMenu(e, desktopItems(e));
  }
}

const DIRS = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
function onKey(e) {
  if (!layer || wm.active() || e.defaultPrevented || isEditable(e.target) || isPopoverOpen() || quickLook.isOpen()) return;
  if (e.target.closest?.('#panel, #dock, #launcher, .sheet, .popover, .propsheet') || document.body.classList.contains('overview-open')) return;
  const list = items();
  if (!list.length) return;
  if (modDown(e) && e.key.toLowerCase() === 'a') { e.preventDefault(); select(list.map(n => n.id)); return; }
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  if (DIRS[e.key]) {
    e.preventDefault();
    const pos = placements();
    const curId = anchor && pos.has(anchor) ? anchor : null;
    if (!curId) { const first = [...pos.entries()].sort((a, b) => b[1].x - a[1].x || a[1].y - b[1].y)[0]; select([first[0]]); return; }
    const [dx, dy] = DIRS[e.key], c = pos.get(curId);
    let best = null, bd = Infinity;
    for (const [id, p] of pos) {
      if (id === curId) continue;
      const vx = p.x - c.x, vy = p.y - c.y;
      const along = vx * dx + vy * dy, across = Math.abs(vx * dy) + Math.abs(vy * dx);
      if (along <= 0) continue;
      const d = along + across * 2;
      if (d < bd) { bd = d; best = id; }
    }
    if (best) e.shiftKey ? select([...sel, best]) : select([best]);
    return;
  }
  if (!sel.size) return;
  if (e.key === 'Enter') { e.preventDefault(); openSel(); }
  else if (e.key === 'F2') { e.preventDefault(); renameSel(); }
  else if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); trashSel(); }
  else if (e.key === 'Escape') { e.preventDefault(); select([]); }
}
