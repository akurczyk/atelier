// Hot corners — open the Launcher (bottom-left) and All Windows (bottom-right), like the Dock's first two buttons
// Small activation zone + dwell time; re-arms after leaving.
import { settings } from './settings.js';
import { dnd } from './dnd.js';
import { launcher } from './launcher.js';
import { overview } from './overview.js';

const ZONE = 6;
let inCorner = null, timer = null;
const armed = { bl: true, br: true };
let ind;

export const hotcorners = {
  init() {
    ind = { bl: document.querySelector('.hc-bl'), br: document.querySelector('.hc-br') };
    window.addEventListener('pointermove', onMove, true);
    document.documentElement.addEventListener('pointerleave', e => onMove(e), true);
  },
};

function cornerAt(x, y) {
  const W = innerWidth, H = innerHeight;
  if (y < H - ZONE - 1) return null;
  if (x <= ZONE) return 'bl';
  if (x >= W - ZONE - 1) return 'br';
  return null;
}

function onMove(e) {
  if (document.body.classList.contains('wm-dragging')) return;
  const c = cornerAt(e.clientX, e.clientY);
  if (!c) { armed.bl = armed.br = true; }
  if (c === inCorner) return;
  clearTimeout(timer);
  if (inCorner) ind[inCorner].classList.remove('on');
  inCorner = c;
  if (!c || !armed[c]) return;
  ind[c].classList.add('on');
  timer = setTimeout(() => fire(c), settings.get('dwell'));
}

function fire(c) {
  armed[c] = false;
  const el = ind[c];
  el.classList.remove('on');
  el.classList.add('fire');
  setTimeout(() => el.classList.remove('fire'), 320);
  const payload = dnd.active?.payload || null;
  if (c === 'bl') {
    if (payload) launcher.open({ payload });
    else launcher.toggle();
  } else {
    if (payload) overview.open({ spring: true });
    else overview.toggle();
  }
}
