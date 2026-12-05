// Draggable "objects": files, links, text, apps ({ type: 'app', id }). Shared helpers for drag ghosts and the launcher.
import { h } from './util.js';
import { icon } from './icons.js';
import { vfs } from './vfs.js';
import { apps } from './apps.js';
import { appIcon } from './appicons.js';

export const KIND_ICON = { dir: 'folder', doc: 'file-text', text: 'note', image: 'image', link: 'link', pdf: 'file-text', contact: 'contact', event: 'calendar', mail: 'mail', chat: 'message-circle' };

export function payloadLabel(p) {
  if (!p) return '';
  if (p.type === 'file') return vfs.get(p.id)?.name || p.name || 'File';
  if (p.type === 'link') return p.title || p.url;
  if (p.type === 'app') return apps[p.id]?.name || p.name || 'App';
  if (p.type === 'text') return '“' + (p.text.length > 40 ? p.text.slice(0, 40) + '…' : p.text) + '”';
  return 'Item';
}

export function payloadIcon(p, size = 18) {
  if (p?.type === 'file') {
    const n = vfs.get(p.id);
    if (n?.kind === 'image') return h('img', { src: vfs.imageURL(n), alt: '' });
    return icon(KIND_ICON[n?.kind || p.kind] || 'file', size);
  }
  if (p?.type === 'link') return icon('link', size);
  if (p?.type === 'app') return appIcon(apps[p.id] || { id: p.id, icon: p.icon }, Math.max(size, 36));
  return icon('type', size);
}

export function fileToPayload(n) { return { type: 'file', id: n.id, name: n.name, kind: n.kind }; }
