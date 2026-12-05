// Sheets for the desktop itself (no window to hang them from): the same sheet as in windows,
// sliding down from the top edge of the workspace. Used by the desktop, window sets, links.
import { h } from './util.js';
import { wm } from './wm.js';
import * as sheets from './sheet.js';

let host = null;
function deskWin() {
  if (!host) {
    const layer = h('div', { class: 'sheet-layer' });
    host = { el: h('div', { class: 'desk-sheet-host' }, layer), sheetLayer: layer };
    wm.workspace().append(host.el);
  }
  return host;
}

/** A sheet for `win` if given (or the active window), else one on the desktop. */
const target = win => (win === undefined ? wm.active() : win) || deskWin();

export const deskSheet = o => sheets.openSheet(target(o.win), o);
export const deskPrompt = o => sheets.prompt(target(o.win), o);
export const deskConfirm = o => sheets.confirm(target(o.win), o);
