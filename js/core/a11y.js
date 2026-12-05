// Keyboard access and assistive-tech hooks for the shell (panel, menus, colour filter), on top of
// what dock.js, inspector.js, popover.js, launcher.js and overview.js do themselves.
//   F10                 focus the panel's menu bar (←/→ move, ↓/Enter/Space open, Esc back)
//   Shift+F10 · Menu    the right-click menu of the focused object, opened from the keyboard
//   Ctrl+Alt+D          focus the Dock          Ctrl+Alt+I   focus the inspector
//   colour filter       ←/→ between the circles, Enter/Space toggles
// Also: icon-only buttons get an accessible name from their tooltip, and the
// "Reduce transparency" setting (`settings.reduceTransparency`) sets <html data-transparency="off">.
import { bus } from './bus.js';
import { settings } from './settings.js';
import { matchShortcut, isEditable } from './util.js';
import { isPopoverOpen } from './popover.js';

const $ = sel => document.querySelector(sel);

// ---- reduce transparency (the toggle lives in Settings → Appearance; the CSS is in tokens.css)
function applyTransparency() {
  document.documentElement.dataset.transparency = settings.get('reduceTransparency') ? 'off' : 'on';
}
applyTransparency();
bus.on('settings', applyTransparency);

// ---- after a menu opened from the keyboard, put the focus on its first item
function focusMenuSoon() {
  requestAnimationFrame(() => requestAnimationFrame(() => {
    if (!isPopoverOpen('menu') || document.activeElement?.closest?.('.popover')) return;
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }));
  }));
}

/** Open the context menu of `el` as if it had been right-clicked at its centre. */
function contextMenuFor(el) {
  const r = el.getBoundingClientRect();
  const x = Math.round(r.left + Math.min(r.width / 2, 40)), y = Math.round(r.top + Math.min(r.height / 2, 20));
  const ev = new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 2, view: window });
  el.dispatchEvent(ev);
  if (ev.defaultPrevented) focusMenuSoon();
}

const menubarButtons = () => [...document.querySelectorAll('#panel .menubar button')];

document.addEventListener('keydown', e => {
  const t = e.target;
  // F10: into the menu bar (again: back to where you were)
  if (e.key === 'F10' && !e.shiftKey && !e.altKey && !e.metaKey && !e.ctrlKey) {
    e.preventDefault();
    const btns = menubarButtons();
    if (btns.includes(t)) { lastFocus?.focus?.(); return; }
    lastFocus = t;
    btns[0]?.focus();
    return;
  }
  // Shift+F10 / the Menu key: the focused object's right-click menu
  if ((e.key === 'F10' && e.shiftKey) || e.key === 'ContextMenu') {
    if (isEditable(t) || t === document.body || t.closest?.('.popover')) return;
    e.preventDefault();
    contextMenuFor(t);
    return;
  }
  if (matchShortcut(e, 'Ctrl+Alt+D')) { e.preventDefault(); ($('#dock .dock-btn:not([hidden])') || $('#dock button'))?.focus(); return; }
  if (matchShortcut(e, 'Ctrl+Alt+I')) { e.preventDefault(); $('#panel .inspector button, #panel .inspector input, #panel .inspector [tabindex="0"]')?.focus(); return; }

  // the menu bar: a horizontal menubar with roving arrows
  const btns = menubarButtons();
  const i = btns.indexOf(t);
  if (i >= 0 && !isPopoverOpen('menu')) {
    const to = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: btns.length - 1 }[e.key];
    if (to != null) { e.preventDefault(); btns[(to + btns.length) % btns.length].focus(); return; }
    if (e.key === 'ArrowDown' || e.key === 'Enter' || e.key === ' ') { e.preventDefault(); t.click(); focusMenuSoon(); return; }
    if (e.key === 'Escape') { e.preventDefault(); lastFocus?.focus?.(); return; }
  }

  // the colour filter: ←/→ between circles
  if (t.closest?.('.cf-bar')) {
    const all = [...t.closest('.cf-bar').querySelectorAll('button')];
    const k = all.indexOf(t);
    const to = { ArrowRight: k + 1, ArrowLeft: k - 1, ArrowDown: k + 1, ArrowUp: k - 1, Home: 0, End: all.length - 1 }[e.key];
    if (k >= 0 && to != null) { e.preventDefault(); e.stopPropagation(); all[(to + all.length) % all.length].focus(); }
  }
}, true);
let lastFocus = null;

// ---- roles and names the shell's markup doesn't carry by itself
function decorate(root = document) {
  const mb = $('#panel .menubar');
  if (mb && mb.getAttribute('role') !== 'menubar') { mb.setAttribute('role', 'menubar'); mb.setAttribute('aria-label', 'Menus'); }
  mb?.querySelectorAll('button:not([role])').forEach(b => { b.setAttribute('role', 'menuitem'); b.setAttribute('aria-haspopup', 'menu'); });
  const q = $('#panel .quick');
  if (q && !q.hasAttribute('role')) { q.setAttribute('role', 'toolbar'); q.setAttribute('aria-label', 'Quick actions'); }
  const insp = $('#panel .inspector');
  if (insp && !insp.hasAttribute('role')) insp.setAttribute('role', 'region');
  // icon-only buttons: the tooltip is their name
  root.querySelectorAll?.('button:not([aria-label]):not([aria-labelledby])').forEach(b => {
    if (b.title && !b.textContent.trim()) b.setAttribute('aria-label', b.title);
  });
  // clickable spans/divs that claim to be buttons can be reached from the keyboard
  root.querySelectorAll?.('[role="button"]:not([tabindex]):not(button)').forEach(el => { el.tabIndex = 0; });
  // windows are labelled dialogs-in-a-workspace; their title bars name them
  root.querySelectorAll?.('#workspace > .window:not([role])').forEach(w => {
    w.setAttribute('role', 'group');
    w.setAttribute('aria-roledescription', 'window');
    if (!w.hasAttribute('aria-label')) w.setAttribute('aria-label', w.querySelector('.win-title')?.textContent || 'Window');
  });
}
let pending = false;
const mo = new MutationObserver(() => {
  if (pending) return;
  pending = true;
  requestAnimationFrame(() => { pending = false; decorate(document.getElementById('screen') || document); });
});
const start = () => { const s = document.getElementById('screen'); if (s) { mo.observe(s, { childList: true, subtree: true }); decorate(s); } };
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();

// role="button" elements activate with Enter/Space like real buttons
document.addEventListener('keydown', e => {
  const t = e.target;
  if ((e.key === 'Enter' || e.key === ' ') && t?.getAttribute?.('role') === 'button' && t.tagName !== 'BUTTON' && !isEditable(t)) { e.preventDefault(); t.click(); }
});

export const a11y = { contextMenuFor, decorate };
