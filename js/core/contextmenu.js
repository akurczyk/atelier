// Right-click menus. Context menus may repeat commands that also live in the inspector or the
// menus — they are shortcuts at the pointer, not the primary home of a command.
//   • Inside a window: the app instance's optional `getContextMenu(event)` returns menu items
//     ({ label, icon, shortcut, action, disabled, checked, danger } | '-' | { header }).
//     Text fields keep the browser's own menu unless the app returns items for them.
//   • On the desktop (wallpaper / empty workspace): the desktop menu below.
//   • Inspector list items: `menu` on the item (handled in inspector.js).
// `contextMenu(el, getItems)` makes any other element (e.g. in the shell) offer a menu.
import { isEditable } from './util.js';
import { wm } from './wm.js';
import { showMenu } from './popover.js';
import { settings } from './settings.js';
import { objectMenuItems } from './commands.js';
import { focusMode } from './focus.js';
import { desktop } from './desktop.js';
import { saveWindowSet } from './windowsets.js';

export const atPoint = e => ({ left: e.clientX, right: e.clientX, top: e.clientY, bottom: e.clientY, width: 0, height: 0 });

export function openContextMenu(e, items) {
  const list = (items || []).filter(Boolean);
  if (!list.length) return false;
  e.preventDefault();
  e.stopPropagation();
  showMenu(atPoint(e), list);
  return true;
}

export function contextMenu(el, getItems) {
  el.addEventListener('contextmenu', e => openContextMenu(e, getItems(e)));
}

/** The menu of the empty desktop. `e` (the right-click) places new items at the pointer. */
export function desktopItems(e) {
  const at = e ? { x: e.clientX, y: e.clientY } : null;
  return [
    { label: 'New Folder', icon: 'folder-plus', action: () => desktop.newFolder(at) },
    { label: 'New Note on Desktop', icon: 'sticky-note', action: () => desktop.newNote(at) },
    '-',
    { label: 'Clean Up', icon: 'grid', action: () => desktop.cleanUp() },
    { header: 'Sort by' },
    { label: 'Name', action: () => desktop.sortBy('name') },
    { label: 'Kind', action: () => desktop.sortBy('kind') },
    { label: 'Date Modified', action: () => desktop.sortBy('modified') },
    { label: 'Date Created', action: () => desktop.sortBy('created') },
    '-',
    { label: 'Open Home', icon: 'folder', action: () => wm.open('files', { id: 'root' }) },
    { label: 'Save Window Set…', icon: 'layers', disabled: !wm.list().length, action: () => saveWindowSet({ win: null }) },
    '-',
    { label: 'All Windows', icon: 'grid', action: () => import('./overview.js').then(m => m.overview.open()) },
    { label: 'Launcher', icon: 'search', action: () => import('./launcher.js').then(m => m.launcher.open()) },
    '-',
    { label: settings.resolvedTheme() === 'dark' ? 'Light Appearance' : 'Dark Appearance', icon: settings.resolvedTheme() === 'dark' ? 'sun' : 'moon', action: () => settings.set('theme', settings.resolvedTheme() === 'dark' ? 'light' : 'dark') },
    { label: 'Change Desktop Picture…', icon: 'image', action: () => wm.open('settings', { section: 'wallpaper' }) },
    { label: 'About Atelier', icon: 'info', action: () => import('../apps/about.js').then(m => m.openAbout()) },
    '-',
    { label: 'Focus Mode', icon: 'eye', shortcut: focusMode.KEY, checked: focusMode.isOn(), disabled: !focusMode.isOn() && !wm.visible().length, action: () => focusMode.toggle() },
    ...objectMenuItems(null),
  ];
}

export function initContextMenus() {
  const ws = wm.workspace();
  ws.addEventListener('contextmenu', e => {
    if (e.defaultPrevented) return;
    const winEl = e.target.closest?.('.window');
    if (!winEl) { if (e.target === ws) openContextMenu(e, desktopItems(e)); return; }
    if (e.target.closest('.titlebar')) return; // the title bar has its own (window colour) menu
    const win = wm.get(winEl.dataset.id);
    if (!win || !win.body.contains(e.target)) return;
    let items = null;
    try { items = win.inst.getContextMenu?.(e); } catch (err) { console.error(err); }
    if (!items?.length) {
      if (isEditable(e.target)) return;          // native menu in text (copy, paste, spelling)
      e.preventDefault();                          // no browser menu over app content
      return;
    }
    wm.focus(win.id);
    try { items = [...items, ...objectMenuItems(win, items)]; } catch (err) { console.error(err); }
    openContextMenu(e, items);
  });
  document.getElementById('wallpaper')?.addEventListener('contextmenu', e => openContextMenu(e, desktopItems(e)));
}
