// Left panel: active window title, app name, window color chip, the app's commands
// (menu bar replacement) and the context inspector.
import { h, rafThrottle } from './util.js';
import { icon } from './icons.js';
import { appIcon } from './appicons.js';
import { bus } from './bus.js';
import { wm, WINDOW_COLORS } from './wm.js';
import { settings } from './settings.js';
import { wallpapers, wallpaperThumb } from './wallpapers.js';
import { renderForm } from './inspector.js';
import { showMenu, closePopover, isPopoverOpen } from './popover.js';
import { initContextMenus } from './contextmenu.js';
import { colorFilter } from './colorfilter.js';

let root, badge, titleEl, subEl, menubar, quick, insp;
let openMenuIdx = -1;

export const panel = {
  init(el) {
    root = el;
    badge = h('div', { class: 'app-badge' });
    titleEl = h('div', { class: 'panel-title' });
    subEl = h('div', { class: 'panel-sub' });
    menubar = h('nav', { class: 'menubar', 'aria-label': 'Commands' });
    quick = h('div', { class: 'quick' });
    insp = h('div', { class: 'inspector', 'aria-label': 'Inspector' });
    root.append(
      h('div', { class: 'panel-head' }, badge, h('div', { class: 'panel-titles' }, titleEl, subEl)),
      menubar, quick,
      h('div', { class: 'panel-divider' }),
      h('div', { class: 'panel-scroll' }, insp),
    );
    initContextMenus();
    colorFilter.init();
    const refresh = rafThrottle(render);
    ['wm:focus', 'wm:title', 'wm:change', 'settings', 'panel:refresh', 'wm:mode'].forEach(t => bus.on(t, refresh));
    render();
  },
  refresh: () => render(),
};

const safe = (fn, fallback) => { try { return fn() ?? fallback; } catch (e) { console.error(e); return fallback; } };

export function getMenus(win) {
  if (!win) return [desktopMenu()];
  return [...safe(() => win.inst.getMenu?.(), []), windowMenu(win)];
}

function windowMenu(win) {
  return {
    title: 'Window',
    items: [
      { label: win.mode === 'max' ? 'Restore to Floating' : 'Maximize', icon: win.mode === 'max' ? 'restore' : 'maximize', shortcut: win.mode === 'max' ? 'Ctrl+Alt+ArrowDown' : 'Ctrl+Alt+ArrowUp', action: () => wm.toggleMax(win.id) },
      { label: 'Minimize', icon: 'minus', shortcut: 'Alt+M', action: () => wm.minimize(win.id) },
      { label: 'Snap Left', icon: 'panel-left', shortcut: 'Ctrl+Alt+ArrowLeft', action: () => wm.snapTo(win.id, 'left') },
      { label: 'Snap Right', icon: 'panel-right', shortcut: 'Ctrl+Alt+ArrowRight', action: () => wm.snapTo(win.id, 'right') },
      { label: 'Window Color…', icon: 'palette', action: () => wm.colorPopover(win.id, subEl.querySelector('.color-chip') || titleEl) },
      '-',
      { label: 'Close Window', icon: 'x', shortcut: 'Alt+W', action: () => wm.close(win.id) },
    ],
  };
}

function desktopMenu() {
  return {
    title: 'Desktop',
    items: [
      { label: 'Open Files', icon: 'folder', action: () => wm.open('files', { id: 'root' }) },
      { label: 'Settings', icon: 'settings', action: () => wm.open('settings', {}) },
    ],
  };
}

// The Atelier mark (as in the favicon), in the badge's accent colour, for the Desktop state.
function atelierMark() {
  const s = new DOMParser().parseFromString(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" width="24" height="24" aria-hidden="true">' +
    '<g fill="none" stroke="currentColor" stroke-width="2.25" stroke-linejoin="round">' +
    '<path d="M8.75 4.25H19.5L25.75 10.5V25.25A2.5 2.5 0 0 1 23.25 27.75H8.75A2.5 2.5 0 0 1 6.25 25.25V6.75A2.5 2.5 0 0 1 8.75 4.25Z"/>' +
    '<path d="M19.5 4.25V8.5A2 2 0 0 0 21.5 10.5H25.75"/></g>' +
    '<circle cx="16" cy="13.75" r="3.6" fill="currentColor"/>' +
    '<path d="M9.75 24.5C9.75 20.75 12.5 18.75 16 18.75S22.25 20.75 22.25 24.5Z" fill="currentColor"/></svg>', 'image/svg+xml').documentElement;
  return document.importNode(s, true);
}

function render() {
  const win = wm.active();
  const app = win?.app;
  badge.replaceChildren(app ? appIcon(app, 40) : atelierMark());
  badge.classList.toggle('has-app', !!app);
  titleEl.textContent = win ? win.title : 'Desktop';
  titleEl.title = titleEl.textContent;
  const colorName = WINDOW_COLORS.find(c => c.color === win?.color)?.name || (win?.color ? 'Custom' : 'No color');
  const chip = win ? h('button', { class: 'color-chip' + (win.color ? '' : ' uncolored'), style: { '--gc': win.color || 'transparent' }, title: 'Window color — click to change' }, h('span', { class: 'dot' }), colorName) : null;
  chip?.addEventListener('click', () => wm.colorPopover(win.id, chip));
  subEl.replaceChildren(...[h('span', null, app ? app.name : `${wm.list().length} windows`), chip].filter(Boolean));

  // Commands (menu bar replacement) — rebuilt only when the menu titles change;
  // the items themselves are fetched fresh each time a menu opens.
  const menus = getMenus(win);
  const msig = (win?.id || '-') + '|' + menus.map(m => m.title).join('|');
  if (menubar._sig !== msig) {
    menubar._sig = msig;
    menubar.replaceChildren(...menus.map((m, i) => {
      const b = h('button', { 'aria-haspopup': 'menu' }, m.title);
      const openIt = () => {
        const fresh = getMenus(wm.active())[i];
        if (!fresh) return;
        menubar.querySelectorAll('button').forEach(x => x.classList.remove('open'));
        b.classList.add('open');
        openMenuIdx = i;
        showMenu(b, fresh.items, {
          placement: 'bottom',
          onClose: () => { b.classList.remove('open'); if (openMenuIdx === i) openMenuIdx = -1; },
          onArrow: d => { const all = menubar.querySelectorAll('button'); all[(i + d + all.length) % all.length]?.click(); },
        });
      };
      b.addEventListener('click', () => (openMenuIdx === i && isPopoverOpen('menu') ? closePopover() : openIt()));
      b.addEventListener('pointerenter', () => { if (openMenuIdx >= 0 && openMenuIdx !== i && isPopoverOpen('menu')) openIt(); });
      return b;
    }));
  }
  const pins = menus.flatMap(m => m.items.filter(it => it && it.pin));
  const qsig = (win?.id || '-') + '|' + pins.map(p => p.label + (p.disabled ? '0' : '1')).join('|');
  if (quick._sig !== qsig) {
    quick._sig = qsig;
    quick.replaceChildren(...pins.map((it, k) => {
      const b = h('button', { title: it.label, 'aria-label': it.label, disabled: !!it.disabled }, icon(it.icon || 'sparkle', 17));
      b.addEventListener('mousedown', e => e.preventDefault());
      b.addEventListener('click', () => {
        const freshPins = getMenus(wm.active()).flatMap(m => m.items.filter(x => x && x.pin));
        (freshPins[k] || it).action?.();
      });
      return b;
    }));
  }
  quick.hidden = !pins.length;

  // Inspector
  let desc = win ? safe(() => win.inst.getInspector?.(win.selection), null) : desktopInspector();
  if (win && desc && !desc.scope) desc = { ...desc, scope: win.appId };
  renderForm(insp, desc || { empty: 'Nothing to inspect.' }, win ? win.id : 'desktop');
}

function desktopInspector() {
  return {
    scope: 'desktop',
    sections: [
      {
        title: 'Open Windows',
        fields: [{
          type: 'list', id: 'wins', empty: 'No windows open. Pick an app in the Dock, or use the Launcher in the bottom-left corner.',
          items: wm.list().sort((a, b) => b.z - a.z).map(w => ({ id: w.id, label: w.title, sub: w.app.name, color: w.color || undefined, icon: w.color ? undefined : w.app.icon, action: () => wm.focus(w.id) })),
        }],
      },
      {
        title: 'Desktop Picture', collapsed: true,
        fields: [{
          type: 'gallery', id: 'wp', value: settings.get('wallpaper'),
          options: Object.entries(wallpapers).map(([id, w]) => ({ value: id, label: w.name, css: wallpaperThumb(id, settings.get('wallpaperColor'), settings.resolvedTheme()) })),
          onChange: v => settings.set('wallpaper', v),
        }, { type: 'buttons', id: 'wpmore', grow: true, buttons: [{ label: 'More in Settings…', icon: 'settings', action: () => wm.open('settings', { section: 'wallpaper' }) }] }],
      },
      {
        title: 'Getting Around', collapsed: true,
        fields: [{ type: 'note', text: 'Click the desktop at any time to get back here. The Launcher and All Windows are at the top of the Dock — or push the pointer into the bottom-left / bottom-right corner. Right-click a window’s title bar to color it.' }],
      },
    ],
  };
}

