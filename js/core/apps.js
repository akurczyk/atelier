// App registry. Each app module exports { id, name, icon, create() } where create()
// returns an instance implementing the App API:
//   mount(container, params, ctx)   build UI inside the window body
//   getMenu()                       → [{ title, items: [{label, shortcut, action, icon, pin, ...}] }]
//   getInspector(selection)         → declarative inspector description
//   serialize()                     → params that reopen the window in the same state
//   unmount(), focus(), acceptsDrop(payload), onDrop(payload, {x, y})
// and emits ctx.emit('selectionchange', selection) whenever its selection changes.
import files from '../apps/files.js';
import editor from '../apps/editor.js';
import browser from '../apps/browser.js';
import viewer from '../apps/viewer.js';
import terminal from '../apps/terminal.js';
import settingsApp from '../apps/settings.js';
import calculator from '../apps/calculator.js';
import draw from '../apps/draw.js';
import mail from '../apps/mail.js';
import messages from '../apps/messages.js';
import calendar from '../apps/calendar.js';
import notes from '../apps/notes.js';
import contacts from '../apps/contacts.js';
import music from '../apps/music.js';
import assistant from '../apps/assistant.js';
import video from '../apps/video.js';
import store from '../apps/store.js';

export const apps = { files, editor, browser, viewer, draw, mail, messages, calendar, notes, contacts, music, video, assistant, terminal, settings: settingsApp, calculator, store };
/** Curated order of the Launcher grid; apps not listed follow A–Z. */
export const launcherOrder = ['files', 'browser', 'editor', 'mail', 'messages', 'calendar', 'notes', 'music', 'draw', 'viewer', 'contacts', 'terminal', 'calculator', 'settings', 'store'];

export function appForNode(node) {
  if (!node) return 'files';
  if (node.kind === 'image' && node.meta?.drawing) return 'draw'; // drawings stay editable
  if (node.kind === 'text' && node.meta?.note) return 'notes';     // notes open in Notes
  return { dir: 'files', image: 'viewer', pdf: 'viewer', doc: 'editor', text: 'editor', link: 'browser',
    contact: 'contacts', event: 'calendar', mail: 'mail', chat: 'messages' }[node.kind] || 'editor';
}
