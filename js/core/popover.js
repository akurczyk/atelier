// Menus and popovers (fixed-position, translucent, keyboard navigable).
import { h, fmtShortcut, isMac } from './util.js';
const isMacKey = isMac ? 'Meta' : 'Control';
import { icon } from './icons.js';

let current = null;

function place(el, anchor, placement) {
  const r = anchor.getBoundingClientRect ? anchor.getBoundingClientRect() : anchor;
  const W = innerWidth, H = innerHeight, m = 8;
  const pw = el.offsetWidth, ph = el.offsetHeight;
  let x, y, origin;
  if (placement === 'right') { x = r.right + 8; y = r.top - 6; origin = 'top left'; }
  else if (placement === 'left') { x = r.left - pw - 10; y = r.top + r.height / 2 - 40; origin = 'top right'; }
  else if (placement === 'top') { x = r.left; y = r.top - ph - 6; origin = 'bottom left'; }
  else { x = r.left; y = r.bottom + 6; origin = 'top left'; }
  x = Math.max(m, Math.min(W - pw - m, x));
  y = Math.max(m, Math.min(H - ph - m, y));
  el.style.left = x + 'px'; el.style.top = y + 'px';
  el.style.setProperty('--origin', origin);
}

export function closePopover(reason) {
  if (!current) return;
  const c = current;
  current = null;
  c.el.classList.remove('open');
  c.cleanup();
  // keyboard focus goes back where it came from (unless an action moved it elsewhere)
  const ae = document.activeElement;
  if (c.returnFocus?.isConnected && (!ae || ae === document.body || c.el.contains(ae)) && reason !== 'replace' && reason !== 'outside') c.returnFocus.focus?.({ preventScroll: true });
  setTimeout(() => c.el.remove(), 140);
  c.onClose?.(reason);
}

export function isPopoverOpen(kind) { return !!current && (!kind || current.kind === kind); }
export function currentPopover() { return current; }

export function showPopover(anchor, content, { placement = 'bottom', className = '', onClose, kind = 'popover', hover = false } = {}) {
  const returnFocus = current?.returnFocus || document.activeElement;
  closePopover('replace');
  const el = h('div', { class: `popover ${className}` }, content);
  document.getElementById('screen').append(el);
  place(el, anchor, placement);
  requestAnimationFrame(() => el.classList.add('open'));
  const onDown = e => { if (!el.contains(e.target) && !(anchor.contains && anchor.contains(e.target))) closePopover('outside'); };
  const onKey = e => { if (e.key === 'Escape') { e.stopPropagation(); closePopover('escape'); } };
  setTimeout(() => window.addEventListener('pointerdown', onDown, true));
  window.addEventListener('keydown', onKey, true);
  current = {
    el, anchor, kind, onClose, hover, returnFocus,
    cleanup() { window.removeEventListener('pointerdown', onDown, true); window.removeEventListener('keydown', onKey, true); },
  };
  return el;
}

/** items: {label, icon, color, shortcut, action, disabled, checked, danger} | '-' | {header} */
export function showMenu(anchor, items, opts = {}) {
  const menu = h('div', { class: 'menu', role: 'menu' });
  const buttons = [];
  for (const it of items) {
    if (!it) continue;
    if (it === '-') { menu.append(h('div', { class: 'menu-sep', role: 'separator' })); continue; }
    if (it.header) { menu.append(h('div', { class: 'menu-header', role: 'presentation' }, it.header)); continue; }
    const lead = it.color ? h('span', { class: 'dot', style: { '--gc': it.color } }) : it.icon ? icon(it.icon, 15) : null;
    const b = h('button', { class: 'menu-item' + (it.danger ? ' danger' : ''), role: it.checked != null ? 'menuitemcheckbox' : 'menuitem', 'aria-checked': it.checked != null ? String(!!it.checked) : null, tabindex: '-1', disabled: !!it.disabled, 'aria-keyshortcuts': it.shortcut ? it.shortcut.replace(/Mod/g, isMacKey) : null },
      h('span', { class: 'mi-icon' }, lead),
      h('span', { class: 'mi-label' }, it.label),
      it.shortcut ? h('span', { class: 'mi-kbd' }, fmtShortcut(it.shortcut)) : null,
      it.checked ? h('span', { class: 'mi-check' }, icon('check', 14, 2.2)) : null);
    b.addEventListener('click', () => { closePopover('action'); it.action?.(); });
    b.addEventListener('pointerenter', () => { buttons.forEach(x => x.classList.remove('kb')); });
    menu.append(b);
    if (!it.disabled) buttons.push(b);
  }
  const el = showPopover(anchor, menu, { ...opts, kind: 'menu' });
  let idx = -1;
  const go = i => {
    if (!buttons.length) return;
    idx = (i + buttons.length) % buttons.length;
    buttons.forEach((x, k) => x.classList.toggle('kb', k === idx));
    buttons[idx].focus({ preventScroll: true });
  };
  // opened from the keyboard (Enter/Space/F10/Shift+F10): the first item takes the focus at once
  if (opts.keyboard) requestAnimationFrame(() => go(0));
  const onKey = e => {
    if (!el.isConnected) return window.removeEventListener('keydown', onKey, true);
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault(); e.stopPropagation();
      go(idx + (e.key === 'ArrowDown' ? 1 : -1));
    } else if (e.key === 'Home' || e.key === 'End') { e.preventDefault(); e.stopPropagation(); go(e.key === 'Home' ? 0 : buttons.length - 1); }
    else if (e.key === 'Tab') { e.preventDefault(); e.stopPropagation(); closePopover('escape'); }
    else if ((e.key === 'Enter' || e.key === ' ') && idx >= 0) { e.preventDefault(); e.stopPropagation(); buttons[idx].click(); }
    else if (e.key.length === 1 && /\S/.test(e.key) && !e.metaKey && !e.ctrlKey && !e.altKey) {
      // type-ahead: the next item starting with that letter
      const k = e.key.toLowerCase();
      const order = buttons.map((_, j) => (idx + 1 + j) % buttons.length);
      const j = order.find(j => buttons[j].querySelector('.mi-label')?.textContent.trim().toLowerCase().startsWith(k));
      if (j != null) { e.preventDefault(); e.stopPropagation(); go(j); }
    }
    else if ((e.key === 'ArrowRight' || e.key === 'ArrowLeft') && opts.onArrow) { e.preventDefault(); e.stopPropagation(); opts.onArrow(e.key === 'ArrowRight' ? 1 : -1); }
  };
  window.addEventListener('keydown', onKey, true);
  const prevCleanup = current.cleanup;
  current.cleanup = () => { prevCleanup(); window.removeEventListener('keydown', onKey, true); };
  return el;
}
