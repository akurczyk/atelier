// Boot: apply settings, load the file system (async, IndexedDB), build the shell. The only window opened at
// start is the welcome document (Atelier.pdf in Preview), unless the user turned it off.
import { apply as applySettings, settings } from './core/settings.js';
import { vfs } from './core/vfs.js';
import { wm } from './core/wm.js';
import { panel, getMenus } from './core/panel.js';
import { dock } from './core/dock.js';
import { launcher } from './core/launcher.js';
import { overview } from './core/overview.js';
import { hotcorners } from './core/hotcorners.js';
import { matchShortcut, isEditable } from './core/util.js';
import { isPopoverOpen } from './core/popover.js';
import { load, save } from './core/storage.js';
import { WELCOME_PDF } from './apps/viewer.js';
import { mountApplications } from './core/appmount.js';
import './core/pwa.js'; // service worker (offline + installable); off on localhost unless ?sw=1

applySettings();
await vfs.init(); // IndexedDB: one read, usually a few milliseconds
mountApplications();
wm.init(document.getElementById('workspace'));
panel.init(document.getElementById('panel'));
dock.init(document.getElementById('dock'));
launcher.init(document.getElementById('launcher'));
overview.init();
hotcorners.init();
seedWelcome();
openWelcome();
window.__atelierBooted = true; // windows are never restored: only the welcome document opens

/** Put Atelier.pdf into Home/Documents once per profile; a user who deletes it keeps it deleted. */
function seedWelcome() {
  if (load('welcomeSeeded', false)) return;
  if (!vfs.get(WELCOME_PDF.id)) {
    const parent = vfs.get('documents')?.type === 'dir' ? 'documents' : 'root';
    vfs.create(parent, WELCOME_PDF.name, { id: WELCOME_PDF.id, kind: 'pdf', src: WELCOME_PDF.src, tags: ['blue'] });
  }
  save('welcomeSeeded', true);
}

/** Open the welcome document as the only window: large, A4-ish, centred, focused. */
function openWelcome() {
  if (!settings.get('welcomeAtStartup') || !vfs.get(WELCOME_PDF.id)) return;
  const a = wm.area(), g = settings.get('gap');
  const hh = Math.max(320, a.h - 2 * g);
  const w = Math.max(420, Math.min(Math.round(a.w * 0.72), Math.round(hh * 1.02), a.w - 2 * g));
  wm.open('viewer', { id: WELCOME_PDF.id }, { rect: { x: Math.round((a.w - w) / 2), y: Math.round((a.h - hh) / 2), w, h: hh } });
}

// ---------------------------------------------------------------------------
// Global keyboard: menu shortcuts of the active window (+ the Window menu).
const NATIVE_IN_FIELDS = new Set(['Mod+A', 'Mod+C', 'Mod+V', 'Mod+X', 'Mod+Z', 'Mod+Shift+Z', 'Mod+ArrowUp', 'Mod+ArrowDown', 'Mod+Backspace']);
document.addEventListener('keydown', e => {
  if (launcher.isOpen() || overview.isOpen() || isPopoverOpen('menu')) return;
  if (e.target.closest?.('.sheet') || e.defaultPrevented) return;
  const win = wm.active();
  if (win?.el.classList.contains('has-sheet')) return;
  const editable = isEditable(e.target);
  const inWindow = win && win.body.contains(e.target);
  for (const m of getMenus(win)) {
    for (const it of m.items) {
      if (!it || !it.shortcut || it.native || it.disabled) continue;
      if (!matchShortcut(e, it.shortcut)) continue;
      const hasMod = /Mod|Ctrl|Alt/.test(it.shortcut);
      if (editable && !hasMod) continue;                       // plain keys go to the field
      if (editable && NATIVE_IN_FIELDS.has(it.shortcut) && !(inWindow && it.inEditable)) continue;
      if (editable && !inWindow && !/Ctrl\+Alt|Alt\+W/.test(it.shortcut)) continue; // inspector fields keep their keys
      e.preventDefault();
      it.action?.();
      return;
    }
  }
});
