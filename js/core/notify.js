// Notifications as documents. notify() shows the toast AND files a small `.notice` document in
// Home/Notifications (kind 'notice'; stored props app, read, time). The Notification Centre is the
// desktop inspector's "Notifications" section; a notice opens its target (an app + params, or a
// node), can be dragged into a note, filed elsewhere or cleared like any file.
//
//   notify({ title, body, app, open: { app, params } | nodeId: 'f-…', silent })
//
// Use it for events (new mail, an incoming message, a timer, a reminder), not for confirmations.
import { toast } from './util.js';
import { vfs } from './vfs.js';
import { apps } from './apps.js';
import { wm } from './wm.js';

export const NOTICES = 'notifications';
const KEEP = 60; // the oldest read notices beyond this are pruned

vfs.registerKind({ ext: ['notice'], kind: 'notice', label: 'Notification', icon: 'bell' });
vfs.registerExtractor('notice', n => {
  const d = readNotice(n);
  return d ? { title: d.title, body: d.body, source: apps[d.app]?.name || d.app || '' } : {};
});
vfs.describeProp('read', { label: 'Read', type: 'bool' });
vfs.describeProp('time', { label: 'Time', type: 'date' });
vfs.describeProp('source', { label: 'From App', type: 'text' });

const ago = m => Date.now() - m * 6e4;
vfs.registerFolder({
  id: NOTICES, name: 'Notifications',
  fill(dir, add) {
    const seed = [
      { title: 'Maya Lindqvist', body: 'Sent you an email with the notes', app: 'messages', open: { app: 'messages', params: {} }, t: ago(22), read: false },
      { title: 'Climbing Thursday?', body: 'Tomás Ferreira: New wall opened', app: 'messages', open: { app: 'messages', params: {} }, t: ago(69), read: false },
      { title: 'Design review', body: 'Tomorrow at 10:00 · Studio', app: 'calendar', open: { app: 'calendar', params: {} }, t: ago(60 * 5), read: true },
    ];
    for (const s of seed) add(dir, fileName(s.title), { kind: 'notice', content: JSON.stringify(s, null, 2), created: s.t, modified: s.t, props: { app: s.app, read: s.read, time: s.t } });
  },
});

const fileName = t => String(t || 'Notification').replace(/[/\\:]/g, '-').slice(0, 48).trim() + '.notice';

export function readNotice(n) {
  n = typeof n === 'string' ? vfs.get(n) : n;
  try { return JSON.parse(n?.content || '') || null; } catch { return n ? { title: n.name.replace(/\.notice$/, ''), body: n.content || '' } : null; }
}

/** Show a notification and keep it as a document. → the notice node. */
export function notify({ title, body = '', app = '', open = null, nodeId = null, silent = false } = {}) {
  if (!silent) toast(body ? `${title} — ${body}` : title);
  const dir = vfs.ensureFolder(NOTICES);
  const t = Date.now();
  const data = { title: String(title || 'Notification'), body: String(body || ''), app, t, ...(open ? { open } : {}), ...(nodeId ? { nodeId } : {}) };
  const n = vfs.create(dir.id, fileName(data.title), { kind: 'notice', content: JSON.stringify(data, null, 2), props: { app, read: false, time: t } });
  prune();
  return n;
}

/** All notices in Home/Notifications (or anywhere), newest first. */
export function notices() {
  const trash = vfs.get('trash');
  return vfs.all().filter(n => n.kind === 'notice' && n.type === 'file' && !(trash && vfs.isAncestor(trash.id, n.id)))
    .sort((a, b) => (b.props?.time || b.created) - (a.props?.time || a.created));
}
export const isRead = n => !!n?.props?.read;
export const unreadCount = () => notices().filter(n => !isRead(n)).length;

export function markRead(ids, read = true) {
  [].concat(ids).forEach(id => { const n = vfs.get(id); if (n && isRead(n) !== read) vfs.setProp(id, 'read', read); });
}

/** Open what the notice is about (and mark it read). */
export function openNotice(nodeOrId, o = {}) {
  const n = typeof nodeOrId === 'string' ? vfs.get(nodeOrId) : nodeOrId;
  if (!n) return null;
  markRead(n.id);
  const d = readNotice(n) || {};
  if (d.nodeId && vfs.get(d.nodeId)) return wm.openNode(vfs.get(d.nodeId), o);
  const target = d.open?.app ? d.open : d.app ? { app: d.app, params: {} } : null;
  if (target && apps[target.app]) return wm.open(target.app, target.params || {});
  toast(d.body ? `${d.title} — ${d.body}` : d.title || n.name);
  return null;
}

/** Clear notices at once: into the Trash when there is one (else deleted); Undo puts them back. */
export function clearNotices(ids) {
  const list = [].concat(ids).map(id => vfs.get(id)).filter(Boolean);
  if (!list.length) return;
  const msg = list.length === 1 ? 'Cleared 1 notification' : `Cleared ${list.length} notifications`;
  const trash = vfs.get('trash');
  if (trash?.type === 'dir') {
    const moved = list.map(n => ({ id: n.id, from: n.parent, name: n.name }));
    moved.forEach(m => vfs.move(m.id, trash.id));
    toast(msg, { undo: () => moved.forEach(m => { if (vfs.get(m.id) && vfs.get(m.from)) { vfs.move(m.id, m.from); if (vfs.get(m.id).name !== m.name) vfs.rename(m.id, m.name); } }) });
    return;
  }
  const saved = list.map(n => ({ parent: n.parent, name: n.name, id: n.id, content: n.content, props: { ...(n.props || {}) }, tags: n.tags }));
  list.forEach(n => vfs.remove(n.id));
  toast(msg, { undo: () => saved.forEach(s => { if (vfs.get(s.parent) && !vfs.get(s.id)) vfs.create(s.parent, s.name, { id: s.id, kind: 'notice', content: s.content, props: s.props, tags: s.tags }); }) });
}

function prune() {
  const list = notices();
  if (list.length <= KEEP) return;
  list.slice(KEEP).filter(isRead).forEach(n => vfs.remove(n.id));
}
