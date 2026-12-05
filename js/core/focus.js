// Focus mode: one key (Ctrl+Alt+F, or the desktop's right-click menu) dims everything except
// the active window and slides the panel and the Dock away, as All Windows does. Touching the
// left edge brings the inspector back while the pointer stays over it; the right edge, the Dock.
// Focusing another window (click it, or Tab into the panel) simply moves the spotlight.
import { bus } from './bus.js';
import { wm } from './wm.js';
import { matchShortcut, toast } from './util.js';

const KEY = 'Ctrl+Alt+F';
const EDGE = 6;          // px from the screen edge that reveals a bar
const LINGER = 260;      // ms the revealed bar waits after the pointer leaves it
let on = false, leaveT = null;

const body = () => document.body;
const panelEl = () => document.getElementById('panel');
const dockEl = () => document.getElementById('dock');

function set(v) {
  v = !!v;
  if (v === on) return;
  if (v && !wm.visible().length) { toast('Open a window to focus on'); return; }
  on = v;
  body().classList.toggle('focus-mode', on);
  if (!on) reveal(null);
  bus.emit('focusmode', { on });
  toast(on ? 'Focus Mode — touch the left or right edge for the panel or Dock' : 'Focus Mode off');
}

function reveal(side) {
  clearTimeout(leaveT);
  body().classList.toggle('focus-peek-left', side === 'left');
  body().classList.toggle('focus-peek-right', side === 'right');
}

function onMove(e) {
  if (!on || body().classList.contains('wm-dragging')) return;
  const x = e.clientX, W = innerWidth;
  const peekL = body().classList.contains('focus-peek-left'), peekR = body().classList.contains('focus-peek-right');
  if (x <= EDGE && !peekL) return reveal('left');
  if (x >= W - EDGE - 1 && !peekR) return reveal('right');
  const over = el => el && el.getBoundingClientRect().right + 24 >= x && el.getBoundingClientRect().left - 24 <= x;
  if ((peekL && !over(panelEl())) || (peekR && !over(dockEl()))) {
    if (!leaveT) leaveT = setTimeout(() => { leaveT = null; if (!document.querySelector('.popover.open')) reveal(null); }, LINGER);
  } else if (leaveT) { clearTimeout(leaveT); leaveT = null; }
}

window.addEventListener('pointermove', onMove, { passive: true });
// keyboard users: tabbing into the panel or the Dock reveals it
document.addEventListener('focusin', e => {
  if (!on) return;
  if (panelEl()?.contains(e.target)) reveal('left');
  else if (dockEl()?.contains(e.target)) reveal('right');
  else if (wm.workspace()?.contains(e.target)) reveal(null);
});
window.addEventListener('keydown', e => {
  if (e.defaultPrevented || !matchShortcut(e, KEY)) return;
  if (document.body.classList.contains('overview-open')) return;
  e.preventDefault();
  set(!on);
});
// leaving: the last window closed or minimized
bus.on('wm:change', () => { if (on && !wm.visible().length) set(false); });

export const focusMode = {
  KEY,
  isOn: () => on,
  set,
  toggle: () => set(!on),
};
