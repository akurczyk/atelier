// Pointer-based drag & drop for objects (files, links, text).
// Works across windows, the overview (spring-loading) and the launcher.
import { h } from './util.js';
import { icon } from './icons.js';
import { bus } from './bus.js';
import { payloadIcon, payloadLabel } from './payload.js';

const targets = new WeakMap();
let cur = null;

export const dnd = {
  register(el, t) { targets.set(el, t); },
  unregister(el) { targets.delete(el); },
  get active() { return cur; },
  /** Make `el` a drag source. getPayload(downEvent) → payload | null */
  draggable(el, getPayload, opts = {}) {
    el.addEventListener('pointerdown', e => {
      if (e.button !== 0 || (opts.filter && !opts.filter(e))) return;
      pending(e, getPayload, opts);
    });
  },
  begin,
  cancel() { if (cur) finish(false); },
};

function pending(down, getPayload, opts) {
  const sx = down.clientX, sy = down.clientY;
  const mv = ev => {
    if (Math.hypot(ev.clientX - sx, ev.clientY - sy) < 6) return;
    cleanup();
    const p = getPayload(down);
    if (p) begin(ev, p, opts);
  };
  const cleanup = () => {
    window.removeEventListener('pointermove', mv, true);
    window.removeEventListener('pointerup', cleanup, true);
  };
  window.addEventListener('pointermove', mv, true);
  window.addEventListener('pointerup', cleanup, true);
}

function begin(e, payload, opts = {}) {
  if (cur) finish(false);
  const ghost = h('div', { class: 'dnd-ghost' },
    h('span', { class: 'gi' }, payloadIcon(payload, 18)),
    h('span', { class: 'gl' }, payloadLabel(payload)),
    h('span', { class: 'gp' }, icon('plus', 12, 2.6)));
  document.getElementById('screen').append(ghost);
  cur = { payload, ghost, target: null, x: e.clientX, y: e.clientY, onEnd: opts.onEnd };
  document.body.classList.add('dnd-active');
  window.getSelection()?.removeAllRanges?.();
  window.addEventListener('pointermove', onMove, true);
  window.addEventListener('pointerup', onUp, true);
  window.addEventListener('pointercancel', onCancel, true);
  window.addEventListener('keydown', onKey, true);
  bus.emit('dnd:start', cur);
  onMove(e);
}

function hit(x, y) {
  let el = document.elementFromPoint(x, y);
  while (el) {
    const t = targets.get(el);
    if (t && (!t.accepts || t.accepts(cur.payload))) return { el, t };
    el = el.parentElement;
  }
  return null;
}

function setTarget(ht, e) {
  if (ht?.el === cur.target?.el) return;
  if (cur.target) { cur.target.el.classList.remove('drop-hover'); cur.target.t.onLeave?.(cur.payload); }
  cur.target = ht;
  if (ht) { ht.el.classList.add('drop-hover'); ht.t.onEnter?.(cur.payload, e); }
}

function onMove(e) {
  if (!cur) return;
  cur.x = e.clientX; cur.y = e.clientY;
  cur.ghost.style.transform = `translate(${e.clientX + 14}px, ${e.clientY + 12}px)`;
  setTarget(hit(e.clientX, e.clientY), e);
  cur.ghost.classList.toggle('can-drop', !!cur.target);
  cur.target?.t.onOver?.(cur.payload, e);
  bus.emit('dnd:move', { x: e.clientX, y: e.clientY, payload: cur.payload });
}

/** Re-run hit testing at the last pointer position (e.g. after the overview closes). */
export function refreshDropTarget() { if (cur) onMove({ clientX: cur.x, clientY: cur.y }); }

function onUp(e) {
  if (!cur) return;
  e.preventDefault();
  const t = cur.target, p = cur.payload;
  finish(!!t);
  if (t) {
    try { t.t.onDrop(p, { x: e.clientX, y: e.clientY }); } catch (err) { console.error('[dnd] drop failed', err); }
  }
}
function onCancel() { if (cur) finish(false); }
function onKey(e) { if (e.key === 'Escape' && cur) { e.stopPropagation(); finish(false); } }

function finish(dropped) {
  const c = cur;
  cur = null;
  window.removeEventListener('pointermove', onMove, true);
  window.removeEventListener('pointerup', onUp, true);
  window.removeEventListener('pointercancel', onCancel, true);
  window.removeEventListener('keydown', onKey, true);
  document.body.classList.remove('dnd-active');
  if (c.target) { c.target.el.classList.remove('drop-hover'); c.target.t.onLeave?.(c.payload); }
  c.ghost.classList.add('gone');
  setTimeout(() => c.ghost.remove(), 200);
  c.onEnd?.(dropped);
  bus.emit('dnd:end', { payload: c.payload, dropped });
}

// No native HTML5 drags of images/links — our own DnD handles objects.
document.addEventListener('dragstart', e => { if (e.target instanceof HTMLImageElement || e.target instanceof HTMLAnchorElement) e.preventDefault(); });
