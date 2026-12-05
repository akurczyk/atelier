// Touch & pen gestures for the shell:
//   • pinch in with two fingers on the workspace → All Windows (pinch out closes it);
//   • two-finger swipe from the left edge → the Launcher;
//   • long press (touch or pen) → the right-click menu (a synthetic `contextmenu` at the point),
//     for browsers that don't fire one natively (iOS Safari).
// Touch events are used for the two-finger gestures: they keep arriving while the page scrolls.
import { launcher } from './launcher.js';
import { overview } from './overview.js';
import { isEditable } from './util.js';

const PINCH_IN = 0.62, PINCH_OUT = 1.45, EDGE = 48, SWIPE = 90;
const LONG_MS = 560, SLOP = 10;
let g = null;   // the two-finger gesture in progress

const dist = (a, b) => Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);

window.addEventListener('touchstart', e => {
  if (e.touches.length !== 2) { if (e.touches.length > 2) g = null; return; }
  const [a, b] = e.touches;
  g = { d0: dist(a, b), x0: (a.clientX + b.clientX) / 2, y0: (a.clientY + b.clientY) / 2, fromEdge: Math.min(a.clientX, b.clientX) <= EDGE, done: false };
  cancelLong();
}, { passive: true, capture: true });

window.addEventListener('touchmove', e => {
  if (!g || g.done || e.touches.length !== 2) return;
  const [a, b] = e.touches;
  const ratio = dist(a, b) / (g.d0 || 1);
  const dx = (a.clientX + b.clientX) / 2 - g.x0, dy = (a.clientY + b.clientY) / 2 - g.y0;
  if (g.fromEdge && dx > SWIPE && Math.abs(dy) < dx * 0.6) { g.done = true; if (!launcher.isOpen()) launcher.open(); return; }
  if (ratio < PINCH_IN && !overview.isOpen() && !launcher.isOpen()) { g.done = true; overview.open(); }
  else if (ratio > PINCH_OUT && overview.isOpen()) { g.done = true; overview.close(); }
}, { passive: true, capture: true });

const endG = e => { if (e.touches.length < 2) g = null; };
window.addEventListener('touchend', endG, { passive: true, capture: true });
window.addEventListener('touchcancel', endG, { passive: true, capture: true });

// ---- long press → contextmenu
let lp = null;
function cancelLong() { if (lp) { clearTimeout(lp.t); lp = null; } }

window.addEventListener('pointerdown', e => {
  if (e.pointerType === 'mouse' || !e.isPrimary || e.button > 0) return;
  cancelLong();
  const target = e.target;
  if (isEditable(target)) return; // text keeps the system's selection callout
  lp = {
    x: e.clientX, y: e.clientY, target, id: e.pointerId,
    t: setTimeout(() => {
      if (!lp) return;
      const { x, y } = lp;
      lp = null;
      if (document.body.classList.contains('dnd-active') || document.body.classList.contains('wm-dragging')) return;
      const ev = new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 2, view: window });
      ev.atelierSynthetic = true;
      (document.elementFromPoint(x, y) || target).dispatchEvent(ev);
      navigator.vibrate?.(8);
      // the finger lifting must not also "click" what is under it
      const stop = c => { c.preventDefault(); c.stopPropagation(); };
      window.addEventListener('click', stop, { capture: true, once: true });
      setTimeout(() => window.removeEventListener('click', stop, true), 600);
    }, LONG_MS),
  };
}, true);
window.addEventListener('pointermove', e => { if (lp && e.pointerId === lp.id && Math.hypot(e.clientX - lp.x, e.clientY - lp.y) > SLOP) cancelLong(); }, { passive: true, capture: true });
['pointerup', 'pointercancel'].forEach(t => window.addEventListener(t, e => { if (lp && e.pointerId === lp.id) cancelLong(); }, true));
// a native long-press menu (Android Chrome) arrived first: don't send a second one
window.addEventListener('contextmenu', e => { if (!e.atelierSynthetic) cancelLong(); }, true);
