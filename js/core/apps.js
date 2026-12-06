// App registry. Each app module exports { id, name, icon, create() } where create()
// returns an instance implementing the App API:
//   mount(container, params, ctx)   build UI inside the window body
//   getMenu()                       → [{ title, items: [{label, shortcut, action, icon, pin, ...}] }]
//   getInspector(selection)         → declarative inspector description
//   serialize()                     → params that reopen the window in the same state
//   unmount(), focus(), acceptsDrop(payload), onDrop(payload, {x, y})
// and emits ctx.emit('selectionchange', selection) whenever its selection changes.
import { vfs } from './vfs.js';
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
import photos from '../apps/photos.js';
import sheets from '../apps/sheets.js';
import slides from '../apps/slides.js';
import reader from '../apps/reader.js';
import maps from '../apps/maps.js';
import tasks from '../apps/tasks.js';
import clock from '../apps/clock.js';
import weather from '../apps/weather.js';
import voicememos from '../apps/voicememos.js';
import archive from '../apps/archive.js';
import fontbook from '../apps/fontbook.js';
import about from '../apps/about.js';

export const apps = { files, editor, browser, viewer, draw, mail, messages, calendar, notes, contacts, music, video, assistant, terminal, settings: settingsApp, calculator, store,
  photos, sheets, slides, reader, maps, tasks, clock, weather, voicememos, archive, fontbook, about };

/** The app a node opens in. Virtual nodes (mounts) name theirs in `node.open.app`. */
export function appForNode(node) {
  if (!node) return 'files';
  if (node.type === 'dir') return 'files';                        // folders, smart folders, mounts
  if (node.open?.app && apps[node.open.app]) return node.open.app;
  if (node.kind === 'image' && node.meta?.drawing) return 'draw'; // drawings stay editable
  if (node.kind === 'text' && node.meta?.note) return 'notes';     // notes open in Notes
  if (node.meta?.companion) return 'assistant';                   // Companion chats
  const reg = vfs.kindInfo(node.kind)?.app;                       // kinds registered by apps
  if (reg && apps[reg]) return reg;
  return { dir: 'files', image: 'viewer', pdf: 'viewer', doc: 'editor', text: 'editor', link: 'browser',
    contact: 'contacts', event: 'calendar', mail: 'mail', chat: 'messages', audio: 'voicememos', video: 'video', app: 'files' }[node.kind] || (node.virtual ? 'files' : 'editor');
}
