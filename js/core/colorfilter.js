// Window colour filter — one row of colour circles at the bottom-left of the screen, on the desktop
// and in All Windows alike. Nothing selected shows every window; selecting colours (any combination,
// incl. "no colour") shows only windows wearing them: on the desktop the others fade away, in All
// Windows they leave the grid. Focusing or opening a window that doesn't match clears the filter.
import { h } from './util.js';
import { bus } from './bus.js';
import { wm, WINDOW_COLORS } from './wm.js';

const sel = new Set();
let bar = null;

export const colorFilter = {
  active: () => sel.size > 0,
  has: c => sel.has(c),
  matches: w => !sel.size || sel.has(w.color || 'none'),
  toggle(c) { sel.has(c) ? sel.delete(c) : sel.add(c); changed(); },
  clear() { if (!sel.size) return; sel.clear(); changed(); },
  init,
};

function changed() {
  apply();
  // the active window must stay visible: move focus to the frontmost window that matches
  const a = wm.active();
  if (a && !colorFilter.matches(a)) {
    const next = wm.visible().filter(colorFilter.matches).sort((x, y) => y.z - x.z)[0];
    if (next) wm.focus(next.id); else wm.deactivate();
  }
  render();
  bus.emit('colorfilter', [...sel]);
}

/** Desktop: fade the windows that don't match (All Windows lays out only the matching ones). */
function apply() {
  for (const w of wm.list()) w.el.classList.toggle('cf-out', !colorFilter.matches(w));
}

function render() {
  if (!bar) return;
  const vis = wm.visible();
  const used = [...new Set(vis.map(w => w.color).filter(Boolean))];
  const hasNone = vis.some(w => !w.color);
  // drop selections whose colour is gone
  for (const c of [...sel]) if (!vis.some(w => (w.color || 'none') === c)) sel.delete(c);
  const count = c => vis.filter(w => (w.color || 'none') === c).length;
  const btn = (value, name) => {
    const b = h('button', {
      class: 'swatch cf-swatch' + (value === 'none' ? ' none' : '') + (sel.has(value) ? ' active' : ''),
      style: value === 'none' ? null : { '--c': value },
      title: `${name} — ${count(value)} window${count(value) === 1 ? '' : 's'}`, 'aria-label': `Show ${name} windows`, 'aria-pressed': String(sel.has(value)),
    });
    b.addEventListener('click', e => { e.stopPropagation(); colorFilter.toggle(value); });
    return b;
  };
  const items = [];
  if (used.length) {
    if (hasNone) items.push(btn('none', 'No color'));
    // in palette (rainbow) order
    WINDOW_COLORS.filter(x => used.includes(x.color)).forEach(x => items.push(btn(x.color, x.name)));
  }
  if (sel.size) {
    const clear = h('button', { class: 'cf-clear', title: 'Show all windows' }, 'All');
    clear.addEventListener('click', e => { e.stopPropagation(); colorFilter.clear(); });
    items.push(clear);
  }
  bar.replaceChildren(...items);
  bar.hidden = !items.length; // only when windows wear colours
  apply();
}

function init(screen = document.getElementById('screen')) {
  bar = h('div', { class: 'cf-bar', role: 'toolbar', 'aria-label': 'Filter windows by color' });
  bar.addEventListener('pointerdown', e => e.stopPropagation());
  screen.append(bar);
  ['wm:change', 'wm:mode'].forEach(t => bus.on(t, render));
  bus.on('wm:focus', w => { if (w && !colorFilter.matches(w)) colorFilter.clear(); });
  render();
}
