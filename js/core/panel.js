// Left panel: active window title, app name, window color chip, the app's commands
// (menu bar replacement) and the context inspector.
import { h, rafThrottle, toast, formatDate, formatBytes } from './util.js';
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
import { vfs } from './vfs.js';
import { apps } from './apps.js';
import { desktop } from './desktop.js';
import { copyLink } from './links.js';
import { saveWindowSet, restoreWindowSet, windowSets, readSet } from './windowsets.js';
import { notices, isRead, unreadCount, markRead, openNotice, clearNotices, readNotice } from './notify.js';
import { quickLook } from './quicklook.js';
import * as F from '../apps/files.js';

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
    // the desktop inspector lists files (desktop items, notifications, window sets)
    bus.on('vfs', () => { if (!wm.active()) refresh(); });
    bus.on('vfs:versions', () => { ver = null; refresh(); });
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
      { label: 'Copy Link to This Window', icon: 'link', action: () => copyLink(win) },
      { label: 'Save Window Set…', icon: 'layers', action: () => saveWindowSet({ win }) },
      '-',
      { label: 'Close Window', icon: 'x', shortcut: 'Alt+W', action: () => wm.close(win.id) },
    ],
  };
}

function desktopMenu() {
  return {
    title: 'Desktop',
    items: [
      { label: 'New Folder', icon: 'folder-plus', action: () => desktop.newFolder() },
      { label: 'New Note on Desktop', icon: 'sticky-note', action: () => desktop.newNote() },
      '-',
      { label: 'Open', icon: 'external', disabled: !desktop.selected().length, action: () => desktop.openSel() },
      { label: 'Quick Look', icon: 'eye', disabled: !desktop.selected().length, action: () => desktop.quickLookSel() },
      { label: 'Rename…', icon: 'pencil', disabled: desktop.selected().length !== 1, action: () => desktop.renameSel() },
      { label: 'Select All', icon: 'check', action: () => desktop.select(vfs.children('desktop').map(n => n.id)) },
      { label: 'Clean Up', icon: 'grid', action: () => desktop.cleanUp() },
      '-',
      { label: 'Save Window Set…', icon: 'layers', disabled: !wm.list().length, action: () => saveWindowSet({ win: null }) },
      { label: 'Open Files', icon: 'folder', action: () => wm.open('files', { id: 'root' }) },
      { label: 'Settings', icon: 'settings', action: () => wm.open('settings', {}) },
      { label: 'About Atelier', icon: 'info', action: () => import('../apps/about.js').then(m => m.openAbout()) },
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
  const colorName = WINDOW_COLORS.find(c => c.color === win?.color)?.name || 'No color';
  const chip = win ? h('button', { class: 'color-chip' + (win.color ? '' : ' uncolored'), style: { '--gc': win.color || 'transparent' }, title: 'Window color — click to change' }, h('span', { class: 'dot' }), colorName) : null;
  chip?.addEventListener('click', () => wm.colorPopover(win.id, chip));
  const unread = app ? 0 : unreadCount();
  const deskSub = `${wm.list().length} window${wm.list().length === 1 ? '' : 's'}`;
  subEl.replaceChildren(...[h('span', null, app ? app.name : deskSub), unread ? h('span', { class: 'notice-count', title: 'Unread notifications' }, `${unread} new`) : null, chip].filter(Boolean));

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
  if (win && desc) desc = withVersions(win, desc);
  renderForm(insp, desc || { empty: 'Nothing to inspect.' }, win ? win.id : 'desktop');
}

// ---------------------------------------------------------------------------------- Versions
// Every inspector gets a collapsed "Versions" section when the window shows a real file with
// versions (inst.document()), unless the app has its own section called Versions or History.
let ver = null; // { id, list }
function withVersions(win, desc) {
  const id = safe(() => win.inst.document?.(), null);
  const n = id && vfs.get(id);
  if (!n || n.virtual || n.type !== 'file') return desc;
  if ((desc.sections || []).some(sec => sec && /^(Versions|History)$/i.test(sec.title || ''))) return desc;
  if (ver?.id !== n.id) {
    ver = { id: n.id, list: null };
    vfs.versions(n.id).then(list => { if (ver?.id === n.id) { ver.list = list; render(); } }).catch(() => {});
  }
  const list = ver.list || [];
  if (!list.length) return desc;
  const restore = async v => {
    const before = vfs.get(n.id)?.modified;
    if (!(await vfs.restoreVersion(n.id, v.t))) return;
    toast(`Restored the version from ${formatDate(v.t)}`, { undo: () => vfs.restoreVersion(n.id, before) });
  };
  return { ...desc, sections: [...(desc.sections || []), {
    title: 'Versions', collapsed: true,
    fields: [
      { type: 'list', id: 'versions', maxRows: 6, items: list.map(v => ({
        id: 'v' + v.t, label: formatDate(v.t), sub: formatBytes(v.size || 0), icon: 'history',
        actions: [{ icon: 'rotate-ccw', title: 'Restore This Version', action: () => restore(v) }],
        menu: [{ label: 'Restore This Version', icon: 'rotate-ccw', action: () => restore(v) }],
        action: () => restore(v),
      })) },
      { type: 'note', text: 'Click a version to restore it; the current text becomes a version too, so you can undo.' },
    ],
  }] };
}

// ---------------------------------------------------------------------------------- Desktop
let noticeSel = new Set();

function selectionSection() {
  const ids = desktop.selected();
  if (!ids.length) return null;
  const nodes = ids.map(id => vfs.get(id)).filter(Boolean);
  if (nodes.length > 1) {
    return {
      title: `${nodes.length} Selected`,
      fields: [
        { type: 'info', id: 'msum', rows: [['Items', String(nodes.length)], ['Size', formatBytes(nodes.reduce((t, n) => t + vfs.size(n.id), 0))]] },
        { type: 'buttons', id: 'macts', grow: true, buttons: [
          { label: 'Open All', icon: 'external', action: () => desktop.openSel() },
          { icon: 'eye', title: 'Quick Look (Space)', action: () => desktop.quickLookSel() },
          { icon: 'trash', title: 'Move to Trash', danger: true, action: () => desktop.trashSel() },
        ] },
      ],
    };
  }
  const n = nodes[0], p = vfs.props(n);
  const fmt = (k, v) => (F.formatProp ? safe(() => F.formatProp(k, v), String(v)) : String(v));
  const skip = new Set(['id', 'name', 'type', 'kind', 'kindlabel', 'ext', 'size', 'created', 'modified', 'path', 'folder', 'tags', 'x', 'y']);
  const extra = Object.entries(p).filter(([k, v]) => !skip.has(k.toLowerCase()) && v != null && v !== '' && (Array.isArray(v) ? v.length : typeof v !== 'object')).slice(0, 5)
    .map(([k, v]) => [vfs.propInfo(k, v).label, fmt(k, v)]);
  return {
    title: 'Selection',
    fields: [
      { type: 'preview', id: 'pv', ...(F.previewFor ? safe(() => F.previewFor(n), { icon: 'file' }) : { icon: 'file' }) },
      { type: 'info', id: 'props', rows: [['Name', n.name], ['Kind', p.kindLabel || n.kind], ...(n.type === 'file' ? [['Size', formatBytes(vfs.size(n.id))]] : []), ['Modified', formatDate(n.modified)], ...extra] },
      { type: 'buttons', id: 'acts', grow: true, buttons: [
        { label: 'Open', icon: 'external', action: () => desktop.openSel() },
        { icon: 'pencil', title: 'Rename… (F2)', disabled: !vfs.isWritable(n), action: () => desktop.renameSel() },
        { icon: 'eye', title: 'Quick Look (Space)', action: () => desktop.quickLookSel() },
        { icon: 'trash', title: 'Move to Trash', danger: true, disabled: !vfs.isWritable(n), action: () => desktop.trashSel() },
      ] },
    ],
  };
}

function noticesSection() {
  const list = notices();
  const live = new Set(list.map(n => n.id));
  noticeSel = new Set([...noticeSel].filter(id => live.has(id)));
  const menuFor = n => () => {
    const ids = noticeSel.has(n.id) && noticeSel.size > 1 ? [...noticeSel] : [n.id];
    return [
      ids.length > 1 ? { header: `${ids.length} Notifications` } : null,
      ids.length === 1 ? { label: 'Open', icon: 'external', action: () => openNotice(n) } : null,
      { label: 'Mark as Read', icon: 'check', action: () => markRead(ids, true) },
      { label: 'Mark as Unread', icon: 'bell', action: () => markRead(ids, false) },
      ids.length === 1 ? { label: 'Quick Look', icon: 'eye', action: () => quickLook.open([n.id]) } : null,
      ids.length === 1 ? { label: 'Show in Files', icon: 'folder', action: () => wm.open('files', { id: n.parent, select: n.id }) } : null,
      '-',
      { label: 'Clear', icon: 'trash', danger: true, action: () => { clearNotices(ids); noticeSel.clear(); } },
    ].filter(Boolean);
  };
  const ago = t => {
    const m = Math.round((Date.now() - t) / 6e4);
    return m < 1 ? 'now' : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : formatDate(t);
  };
  const several = noticeSel.size > 1;
  return {
    title: 'Notifications',
    fields: [
      { type: 'list', id: 'notices', multi: true, maxRows: 5, empty: 'No notifications.',
        onSelectMany: ids => { noticeSel = new Set(ids); render(); },
        items: list.slice(0, 30).map(n => {
          const d = readNotice(n) || {};
          const app = apps[d.app];
          return {
            id: n.id, label: d.title || n.name, sub: [ago(d.t || n.created), d.body].filter(Boolean).join(' · '),
            icon: app && typeof app.icon === 'string' ? app.icon : 'bell', strong: !isRead(n), active: noticeSel.has(n.id),
            action: () => { noticeSel.clear(); openNotice(n); },
            menu: menuFor(n),
          };
        }) },
      list.length ? { type: 'buttons', id: 'nacts', grow: true, buttons: several ? [
        { label: 'Mark Read', icon: 'check', action: () => markRead([...noticeSel], true) },
        { label: `Clear ${noticeSel.size}`, icon: 'trash', action: () => { clearNotices([...noticeSel]); noticeSel.clear(); } },
      ] : [
        { label: 'Mark Read', icon: 'check', disabled: !list.some(n => !isRead(n)), action: () => markRead(list.map(n => n.id), true) },
        { label: 'Clear All', icon: 'trash', action: () => clearNotices(list.map(n => n.id)) },
      ] } : null,
    ].filter(Boolean),
  };
}

function windowSetsSection() {
  const sets = windowSets();
  return {
    title: 'Window Sets',
    action: { icon: 'plus', title: 'Save Window Set…', action: () => saveWindowSet({ win: null }) },
    fields: [{
      type: 'list', id: 'sets', maxRows: 4, empty: 'Save the open windows as a set (+), then bring them back in one click.',
      items: sets.map(n => {
        const d = readSet(n);
        return {
          id: n.id, label: n.name.replace(/\.atelier$/, ''), icon: 'layers',
          sub: d ? `${d.windows.length} window${d.windows.length === 1 ? '' : 's'} · ${[...new Set(d.windows.map(w => apps[w.app]?.name || w.app))].slice(0, 3).join(', ')}` : 'Unreadable',
          actions: [{ icon: 'play', title: 'Restore', action: () => restoreWindowSet(n) }],
          action: () => restoreWindowSet(n),
          menu: [
            { label: 'Restore', icon: 'play', action: () => restoreWindowSet(n) },
            { label: 'Restore, Closing Other Windows', icon: 'layers', action: () => restoreWindowSet(n, { replace: true }) },
            { label: 'Update with Current Windows', icon: 'save', disabled: !wm.list().length, action: () => import('./windowsets.js').then(m => { vfs.write(n.id, JSON.stringify(m.captureSet(), null, 2)); toast(`Updated “${n.name.replace(/\.atelier$/, '')}”`); }) },
            { label: 'Copy Link', icon: 'link', action: () => copyLink(n.id) },
            { label: 'Show in Files', icon: 'folder', action: () => wm.open('files', { id: n.parent, select: n.id }) },
          ],
        };
      }),
    }, { type: 'note', text: 'Click a set to restore its windows. Right-click for more.' }],
  };
}

function desktopInspector() {
  return {
    scope: 'desktop',
    sections: [
      selectionSection(),
      {
        title: 'Open Windows',
        fields: [{
          type: 'list', id: 'wins', empty: 'No windows open. Pick an app in the Dock, or use the Launcher in the bottom-left corner.',
          items: wm.list().sort((a, b) => b.z - a.z).map(w => ({ id: w.id, label: w.title, sub: w.app.name, color: w.color || undefined, icon: w.color ? undefined : w.app.icon, action: () => wm.focus(w.id) })),
        }],
      },
      noticesSection(),
      windowSetsSection(),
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

