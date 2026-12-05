// Multiple selection for lists and grids inside a window, shared by the utility apps (Clock,
// Weather, Voice Memos, Archive Utility, Font Book). Click selects, Mod-click toggles, Shift-click
// extends, dragging on empty space draws a selection rectangle (never selects page text),
// dragging an item drags the whole selection (when `payload` is given).
//
//   const sel = selectable(container, { item: '.ck-alarm', onChange(ids), onOpen(id, e), payload(ids) })
//   sel.ids() · sel.has(id) · sel.set(ids) · sel.clear() · sel.sync() (after re-rendering items)
// Items carry `data-id`. The rectangle is a `.sel-band` element inside `container`
// (which must be the scroll container and positioned).
import { h, modDown } from '../../core/util.js';
import { dnd } from '../../core/dnd.js';

export function selectable(container, { item, onChange, onOpen, payload } = {}) {
  let sel = new Set(), anchor = null;
  const els = () => [...container.querySelectorAll(item)];
  const order = () => els().map(e => e.dataset.id);
  const api = {
    ids: () => order().filter(id => sel.has(id)),
    has: id => sel.has(id),
    set(ids, notify = true) { sel = new Set(ids); anchor = ids[ids.length - 1] ?? null; api.sync(); if (notify) onChange?.(api.ids()); },
    clear(notify = true) { if (!sel.size) return; sel.clear(); api.sync(); if (notify) onChange?.([]); },
    /** Re-mark items after a render; drops ids that no longer exist. */
    sync() {
      const present = new Set(order());
      for (const id of [...sel]) if (!present.has(id)) sel.delete(id);
      for (const e of els()) { const on = sel.has(e.dataset.id); e.classList.toggle('sel', on); e.setAttribute('aria-selected', String(on)); }
    },
    /** Select `id` unless it is already part of the selection (right-click behaviour). */
    ensure(id) { if (!sel.has(id)) api.set([id]); },
  };

  container.addEventListener('click', e => {
    const el = e.target.closest(item);
    if (!el || !container.contains(el) || e.target.closest('[data-nosel]')) return;
    const id = el.dataset.id;
    if (e.shiftKey && anchor != null) {
      const ids = order(), a = ids.indexOf(anchor), b = ids.indexOf(id);
      if (a >= 0 && b >= 0) { if (!modDown(e)) sel.clear(); ids.slice(Math.min(a, b), Math.max(a, b) + 1).forEach(x => sel.add(x)); }
    } else if (modDown(e)) { sel.has(id) ? sel.delete(id) : sel.add(id); anchor = id; }
    else { sel = new Set([id]); anchor = id; }
    api.sync();
    onChange?.(api.ids());
  });
  if (onOpen) container.addEventListener('dblclick', e => {
    const el = e.target.closest(item);
    if (el && container.contains(el) && !e.target.closest('[data-nosel]')) onOpen(el.dataset.id, e);
  });
  container.addEventListener('keydown', e => {
    if (e.target !== container) return;
    if (modDown(e) && e.key.toLowerCase() === 'a') { e.preventDefault(); api.set(order()); }
    else if (e.key === 'Enter' && onOpen && sel.size) { e.preventDefault(); api.ids().forEach(id => onOpen(id, e)); }
    else if ((e.key === 'ArrowDown' || e.key === 'ArrowRight' || e.key === 'ArrowUp' || e.key === 'ArrowLeft') && order().length) {
      e.preventDefault();
      const ids = order(), cur = ids.indexOf(anchor);
      const next = ids[Math.max(0, Math.min(ids.length - 1, cur + (e.key === 'ArrowDown' || e.key === 'ArrowRight' ? 1 : -1)))];
      api.set([next]);
      container.querySelector(`${item}[data-id="${CSS.escape(next)}"]`)?.scrollIntoView({ block: 'nearest' });
    }
  });
  if (!container.hasAttribute('tabindex')) container.tabIndex = -1;

  // rubber band on empty space
  container.addEventListener('pointerdown', e => {
    if (e.button !== 0 || e.target.closest(item) || e.target.closest('button, input, textarea, select, [data-nosel]')) return;
    const add = modDown(e) || e.shiftKey;
    const base = add ? new Set(sel) : new Set();
    const box = container.getBoundingClientRect();
    const ox = e.clientX - box.left + container.scrollLeft, oy = e.clientY - box.top + container.scrollTop;
    const items = els();
    let band = null;
    const move = ev => {
      const x = ev.clientX - box.left + container.scrollLeft, y = ev.clientY - box.top + container.scrollTop;
      if (!band) { if (Math.hypot(x - ox, y - oy) < 4) return; band = h('div', { class: 'sel-band' }); container.append(band); }
      const l = Math.min(x, ox), t = Math.min(y, oy), w = Math.abs(x - ox), hh = Math.abs(y - oy);
      Object.assign(band.style, { left: l + 'px', top: t + 'px', width: w + 'px', height: hh + 'px' });
      const r = { l: l - container.scrollLeft + box.left, t: t - container.scrollTop + box.top };
      r.r = r.l + w; r.b = r.t + hh;
      const next = new Set(base);
      for (const it of items) {
        const b = it.getBoundingClientRect();
        if (b.right > r.l && b.left < r.r && b.bottom > r.t && b.top < r.b) next.add(it.dataset.id);
      }
      sel = next;
      api.sync();
    };
    const up = () => {
      window.removeEventListener('pointermove', move, true);
      window.removeEventListener('pointerup', up, true);
      if (band) { band.remove(); anchor = [...sel].pop() ?? null; }
      else if (!add) sel.clear();
      api.sync();
      onChange?.(api.ids());
    };
    window.addEventListener('pointermove', move, true);
    window.addEventListener('pointerup', up, true);
    e.preventDefault();
    container.focus({ preventScroll: true });
  });

  // drag the whole selection
  if (payload) dnd.draggable(container, down => {
    const el = down.target.closest(item);
    if (!el || down.target.closest('[data-nosel]')) return null;
    if (!sel.has(el.dataset.id)) { sel = new Set([el.dataset.id]); anchor = el.dataset.id; api.sync(); onChange?.(api.ids()); }
    return payload(api.ids());
  }, { filter: e => !!e.target.closest(item) });

  return api;
}
