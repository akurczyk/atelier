// Shared helpers for the media apps' mounts and lists (Music, Watch, App Store):
//   • MultiSel — click / Mod-click / Shift-click selection over an ordered list of ids;
//   • rubberBand — drag on empty space inside a scroller draws a selection rectangle.
import { h, modDown } from '../../core/util.js';

export class MultiSel {
  constructor() { this.set = new Set(); this.anchor = null; }
  get size() { return this.set.size; }
  has(id) { return this.set.has(id); }
  ids() { return [...this.set]; }
  clear() { this.set.clear(); this.anchor = null; }
  only(id) { this.set = new Set(id != null ? [id] : []); this.anchor = id ?? null; }
  /** A click on `id`; `order` is the visible order of ids (for Shift ranges). → true if it changed */
  click(id, e, order) {
    if (e && modDown(e)) {
      if (this.set.has(id)) this.set.delete(id); else this.set.add(id);
      this.anchor = id;
    } else if (e?.shiftKey && this.anchor != null && order.includes(this.anchor)) {
      const a = order.indexOf(this.anchor), b = order.indexOf(id);
      const [lo, hi] = a < b ? [a, b] : [b, a];
      this.set = new Set(order.slice(lo, hi + 1));
    } else {
      if (this.set.has(id) && this.set.size > 1) return false; // keep the group for a drag
      this.only(id);
    }
    return true;
  }
}

/** Rubber-band selection: call from pointerdown on the scroller. `items()` → elements with
 *  data-id; `onSelect(Set, done)` receives the live selection. Returns false if it didn't start. */
export function rubberBand(e, scroller, { items, base = new Set(), onSelect, ignore = '' }) {
  if (e.button !== 0) return false;
  if (ignore && e.target.closest(ignore)) return false;
  const add = modDown(e) || e.shiftKey;
  const start = add ? new Set(base) : new Set();
  const box = scroller.getBoundingClientRect();
  const ox = e.clientX - box.left + scroller.scrollLeft, oy = e.clientY - box.top + scroller.scrollTop;
  const els = items();
  let band = null;
  const move = ev => {
    const x = ev.clientX - box.left + scroller.scrollLeft, y = ev.clientY - box.top + scroller.scrollTop;
    if (!band) {
      if (Math.hypot(x - ox, y - oy) < 5) return;
      band = h('div', { class: 'f-band media-band' });
      scroller.append(band);
    }
    const l = Math.min(x, ox), t = Math.min(y, oy), w = Math.abs(x - ox), hh = Math.abs(y - oy);
    Object.assign(band.style, { left: l + 'px', top: t + 'px', width: w + 'px', height: hh + 'px' });
    const r = { l: l - scroller.scrollLeft + box.left, t: t - scroller.scrollTop + box.top };
    r.r = r.l + w; r.b = r.t + hh;
    const next = new Set(start);
    for (const it of els) {
      const b = it.getBoundingClientRect();
      if (b.right > r.l && b.left < r.r && b.bottom > r.t && b.top < r.b) next.add(it.dataset.id);
    }
    onSelect(next, false);
  };
  const up = () => {
    window.removeEventListener('pointermove', move, true);
    window.removeEventListener('pointerup', up, true);
    if (band) { band.remove(); onSelect(null, true); } else if (!add) onSelect(new Set(), true);
  };
  window.addEventListener('pointermove', move, true);
  window.addEventListener('pointerup', up, true);
  e.preventDefault();
  return true;
}

/** Day string YYYY-MM-DD for a time in ms (properties keep dates as strings). */
export const dayOf = ms => { const d = new Date(ms); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
