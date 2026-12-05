// Live-ish window thumbnails: a scaled static clone of the window's DOM.
import { h } from './util.js';
import { icon } from './icons.js';

export function thumbnail(win, width = 200) {
  const w = win.el.offsetWidth || 800, hh = win.el.offsetHeight || 500;
  const s = width / w;
  const outer = h('div', { class: 'thumb', style: { width: width + 'px', height: Math.round(hh * s) + 'px', borderRadius: Math.max(4, 14 * s) + 'px' } });
  const clone = win.el.cloneNode(true);
  clone.removeAttribute('data-id');
  clone.classList.remove('active', 'anim', 'opening', 'drop-hover', 'minimized', 'minimizing');
  clone.style.removeProperty('opacity');
  clone.style.cssText = `position:absolute;left:0;top:0;width:${w}px;height:${hh}px;transform:scale(${s});transform-origin:0 0;pointer-events:none;--gc:${win.el.style.getPropertyValue('--gc')}`;
  clone.querySelectorAll('iframe').forEach(f => f.replaceWith(h('div', { class: 'iframe-ph' }, icon('globe', 64, 1.2))));
  clone.querySelectorAll('[contenteditable]').forEach(el => el.removeAttribute('contenteditable'));
  clone.querySelectorAll('[id]').forEach(el => el.removeAttribute('id'));
  clone.querySelectorAll('.sheet-layer, .rz').forEach(el => el.remove());
  outer.append(clone);
  return outer;
}
