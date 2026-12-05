// Draggable "objects": files, links, text, apps ({ type: 'app', id }). Shared helpers for drag ghosts and the launcher.
// A file payload is { type: 'file', id, name, kind }; `id` may be a virtual (mounted) node id
// ('mnt:music:t-12'): vfs.get(id) resolves it, and wm.openPayload opens it through its mount.
// Several files dragged together: { type: 'file', id: <first>, ids: [all ids], name: 'N Items' }.
// Apps that take one file just use `id`; vfs.accepts/vfs.drop handle `ids`.
import { h } from './util.js';
import { icon } from './icons.js';
import { vfs } from './vfs.js';
import { apps } from './apps.js';
import { appIcon } from './appicons.js';

export const KIND_ICON = { dir: 'folder', doc: 'file-text', text: 'note', image: 'image', link: 'link', pdf: 'file-text', contact: 'contact', event: 'calendar', mail: 'mail', chat: 'message-circle',
  audio: 'mic', video: 'video', app: 'grid', track: 'music', album: 'disc', playlist: 'list-music', smart: 'search' };

export function payloadLabel(p) {
  if (!p) return '';
  if (p.type === 'file') return p.ids?.length > 1 ? `${p.ids.length} Items` : vfs.get(p.id)?.name || p.name || 'File';
  if (p.type === 'link') return p.title || p.url;
  if (p.type === 'app') return apps[p.id]?.name || p.name || 'App';
  if (p.type === 'text') return '“' + (p.text.length > 40 ? p.text.slice(0, 40) + '…' : p.text) + '”';
  return 'Item';
}

export function payloadIcon(p, size = 18) {
  if (p?.type === 'file') {
    const n = vfs.get(p.id);
    if (n?.appIcon && apps[n.appIcon]) return appIcon(apps[n.appIcon], Math.max(size, 36));
    if (n?.kind === 'image' || n?.thumb) { const src = vfs.imageURL(n); if (src) return h('img', { src, alt: '' }); }
    return icon(n?.icon || KIND_ICON[n?.kind || p.kind] || vfs.kindInfo(n?.kind || p.kind)?.icon || 'file', size);
  }
  if (p?.type === 'link') return icon('link', size);
  if (p?.type === 'app') return appIcon(apps[p.id] || { id: p.id, icon: p.icon }, Math.max(size, 36));
  return icon('type', size);
}

/** The drag payload of a node. Mounted applications travel as apps (so the Dock can pin them). */
/** One payload for several nodes (a multi-selection): a single node gives its own payload. */
export function nodesToPayload(list) {
  if (list.length === 1) return fileToPayload(list[0]);
  return { type: 'file', id: list[0].id, ids: list.map(n => n.id), name: `${list.length} Items`, kind: list[0].kind };
}

export function fileToPayload(n) {
  if (n.virtual && n.kind === 'app' && apps[n.appIcon || n.local]) return { type: 'app', id: n.appIcon || n.local };
  return { type: 'file', id: n.id, name: n.name, kind: n.kind };
}
