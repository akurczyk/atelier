// In-memory virtual file system persisted to localStorage.
import { load, saveLater } from './storage.js';
import { bus } from './bus.js';
import { uid } from './util.js';
import { pictures, welcomeDoc, briefDoc, roadmapDoc, sampleNotes } from './samples.js';

export const TAG_COLORS = [
  { id: 'red', color: '#ef4444', name: 'Red' }, { id: 'orange', color: '#f97316', name: 'Orange' },
  { id: 'yellow', color: '#eab308', name: 'Yellow' }, { id: 'green', color: '#22c55e', name: 'Green' },
  { id: 'blue', color: '#3b82f6', name: 'Blue' }, { id: 'purple', color: '#a855f7', name: 'Purple' },
  { id: 'gray', color: '#8e8e93', name: 'Gray' },
];

let nodes = {};
const persist = () => saveLater('vfs', () => ({ nodes }), 400);
const emit = (type, id) => { persist(); bus.emit('vfs', { type, id }); };

export function kindFromName(name) {
  const ext = (name.split('.').pop() || '').toLowerCase();
  if (['svg', 'png', 'jpg', 'jpeg', 'gif', 'webp'].includes(ext)) return 'image';
  if (['doc', 'html', 'rtf'].includes(ext)) return 'doc';
  if (['url', 'webloc'].includes(ext)) return 'link';
  if (ext === 'pdf') return 'pdf';
  if (['vcf', 'contact'].includes(ext)) return 'contact';
  if (['ics', 'event'].includes(ext)) return 'event';
  if (ext === 'eml') return 'mail';
  if (ext === 'chat') return 'chat';
  return 'text';
}

export const KIND_LABEL = {
  dir: 'Folder', doc: 'Document', text: 'Plain Text', image: 'Image', link: 'Web Link',
  pdf: 'PDF Document', contact: 'Contact Card', event: 'Calendar Event', mail: 'Mail Message', chat: 'Conversation',
};

// Folders that apps keep their documents in (Home/Contacts, Home/Mail…). An app's module
// registers its folder with a `fill(folderId, add)` seeder; the folder is created with the
// sample content on a fresh file system, or later on demand via vfs.ensureFolder(id).
// `add(parentId, name, props)` creates a node without announcing it (used while seeding).
const folders = new Map();

function mk(parent, name, props = {}) {
  const now = Date.now() - Math.floor(Math.random() * 1e9);
  const n = {
    id: props.id || uid(props.type === 'dir' ? 'd' : 'f'),
    name, type: props.type || 'file', parent,
    kind: props.type === 'dir' ? 'dir' : (props.kind || kindFromName(name)),
    content: props.content ?? '', url: props.url, src: props.src, tags: props.tags || [], meta: props.meta || {},
    created: props.created || now, modified: props.modified || now,
  };
  if (n.type === 'dir') n.children = [];
  nodes[n.id] = n;
  if (parent) nodes[parent].children.push(n.id);
  return n;
}

function seed() {
  nodes = {};
  mk(null, 'Home', { type: 'dir', id: 'root' });
  const docs = mk('root', 'Documents', { type: 'dir', id: 'documents' });
  const pics = mk('root', 'Pictures', { type: 'dir', id: 'pictures' });
  const dl = mk('root', 'Downloads', { type: 'dir', id: 'downloads' });
  mk(docs.id, 'Welcome.doc', { content: welcomeDoc, id: 'welcome', tags: ['blue'] });
  const px = mk(docs.id, 'Project X', { type: 'dir', id: 'projectx', tags: ['purple'] });
  mk(px.id, 'Brief.doc', { content: briefDoc, tags: ['purple'] });
  mk(px.id, 'Roadmap.doc', { content: roadmapDoc });
  mk(px.id, 'Meeting notes.txt', { content: 'Meeting — Tuesday\n\n- Windows can wear colors\n- Inspector must never live inside a window\n- Minimized windows live in the Dock\n\nNext: ask design for wallpaper options.' });
  mk(docs.id, 'Shopping list.txt', { content: 'Coffee beans\nOat milk\nLemons\nNotebook (dotted)\nAA batteries' });
  for (const [name, content] of Object.entries(pictures)) mk(pics.id, name, { content });
  const notes = mk('root', 'Notes', { type: 'dir', id: 'notes' });
  sampleNotes.forEach(([name, content, meta], i) => mk(notes.id, name, { content, meta: { note: true, ...meta }, modified: Date.now() - i * 5e6 }));
  mk(dl.id, 'readme.txt', { content: 'Downloads land here.\n\nTry dragging a file from this window onto another window.' });
  mk(dl.id, 'NeXTSTEP — Wikipedia.url', { url: 'https://en.wikipedia.org/wiki/NeXTSTEP' });
  mk(dl.id, 'Xerox Star — Wikipedia.url', { url: 'https://en.wikipedia.org/wiki/Xerox_Star' });
  mk(dl.id, 'Aqua (user interface).url', { url: 'https://en.wikipedia.org/wiki/Aqua_(user_interface)' });
  for (const id of folders.keys()) makeFolder(id);
  persist();
}

function makeFolder(id) {
  const f = folders.get(id);
  if (!f) return null;
  const parent = nodes[f.parent] ? f.parent : 'root';
  const dir = mk(parent, f.name, { type: 'dir', id, tags: f.tags, meta: f.meta });
  f.fill?.(dir.id, (p, name, props = {}) => mk(p, name, props));
  return dir;
}

export const vfs = {
  init() {
    const d = load('vfs', null);
    if (d && d.nodes && d.nodes.root) nodes = d.nodes; else seed();
  },
  reset() { seed(); bus.emit('vfs', { type: 'reset' }); },
  /** Home/Notes; recreated with the sample notes if it is missing. */
  ensureNotes() {
    if (nodes.notes) return nodes.notes;
    const f = mk('root', 'Notes', { type: 'dir', id: 'notes' });
    sampleNotes.forEach(([name, content, meta], i) => mk(f.id, name, { content, meta: { note: true, ...meta }, modified: Date.now() - i * 5e6 }));
    emit('create', f.id);
    return f;
  },
  /** Register an app folder: { id, name, parent = 'root', fill(folderId, add) }. */
  registerFolder(spec) { folders.set(spec.id, { parent: 'root', ...spec }); },
  /** The registered folder `id`, created (with its sample content) if it is missing. */
  ensureFolder(id) {
    if (nodes[id]) return nodes[id];
    const dir = makeFolder(id);
    if (dir) emit('create', dir.id);
    return dir;
  },
  get: id => nodes[id] || null,
  root: () => nodes.root,
  all: () => Object.values(nodes).filter(n => n.id !== 'root'),
  children(id) {
    const n = nodes[id];
    return (n?.children || []).map(c => nodes[c]).filter(Boolean);
  },
  sorted(id, sort = 'name') {
    const list = this.children(id);
    const cmp = {
      name: (a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }),
      kind: (a, b) => a.kind.localeCompare(b.kind) || a.name.localeCompare(b.name),
      modified: (a, b) => b.modified - a.modified,
      size: (a, b) => this.size(b.id) - this.size(a.id),
    }[sort] || ((a, b) => a.name.localeCompare(b.name));
    return list.sort((a, b) => (a.type === b.type ? cmp(a, b) : a.type === 'dir' ? -1 : 1));
  },
  pathOf(id) {
    const parts = [];
    let n = nodes[id];
    while (n && n.id !== 'root') { parts.unshift(n.name); n = nodes[n.parent]; }
    return '/' + parts.join('/');
  },
  /** Resolve a POSIX-ish path. `~` and `/` are Home. */
  resolve(path, cwd = 'root') {
    if (!path) return nodes[cwd];
    let cur = path.startsWith('/') || path.startsWith('~') ? nodes.root : nodes[cwd];
    for (const part of path.replace(/^~/, '').split('/')) {
      if (!part || part === '.') continue;
      if (part === '..') { cur = nodes[cur.parent] || cur; continue; }
      if (cur?.type !== 'dir') return null;
      const next = this.children(cur.id).find(c => c.name === part) || this.children(cur.id).find(c => c.name.toLowerCase() === part.toLowerCase());
      if (!next) return null;
      cur = next;
    }
    return cur || null;
  },
  uniqueName(parentId, name, exceptId) {
    const sib = new Set(this.children(parentId).filter(c => c.id !== exceptId).map(c => c.name.toLowerCase()));
    if (!sib.has(name.toLowerCase())) return name;
    const dot = name.lastIndexOf('.');
    const base = dot > 0 ? name.slice(0, dot) : name, ext = dot > 0 ? name.slice(dot) : '';
    for (let i = 2; ; i++) { const c = `${base} ${i}${ext}`; if (!sib.has(c.toLowerCase())) return c; }
  },
  create(parentId, name, props = {}) {
    if (nodes[parentId]?.type !== 'dir') throw new Error('Not a folder');
    const n = mk(parentId, this.uniqueName(parentId, name), { ...props, created: Date.now(), modified: Date.now() });
    emit('create', n.id);
    return n;
  },
  mkdir(parentId, name) { return this.create(parentId, name, { type: 'dir' }); },
  update(id, patch) {
    const n = nodes[id];
    if (!n) return;
    Object.assign(n, patch, { modified: Date.now() });
    emit('update', id);
  },
  write(id, content) { this.update(id, { content }); },
  rename(id, name) {
    const n = nodes[id];
    name = (name || '').trim().replace(/\//g, '-');
    if (!n || !name || n.id === 'root' || name === n.name) return n;
    n.name = this.uniqueName(n.parent, name, id);
    n.modified = Date.now();
    emit('rename', id);
    return n;
  },
  isAncestor(a, b) { // is a an ancestor of (or equal to) b?
    for (let n = nodes[b]; n; n = nodes[n.parent]) if (n.id === a) return true;
    return false;
  },
  move(id, destId) {
    const n = nodes[id], dest = nodes[destId];
    if (!n || !dest || dest.type !== 'dir' || n.parent === destId || this.isAncestor(id, destId)) return false;
    const old = nodes[n.parent];
    old.children = old.children.filter(c => c !== id);
    n.name = this.uniqueName(destId, n.name);
    n.parent = destId;
    dest.children.push(id);
    emit('move', id);
    return true;
  },
  remove(id) {
    const n = nodes[id];
    if (!n || id === 'root') return;
    const kill = x => { (x.children || []).forEach(c => nodes[c] && kill(nodes[c])); delete nodes[x.id]; };
    const p = nodes[n.parent];
    if (p) p.children = p.children.filter(c => c !== id);
    kill(n);
    emit('remove', id);
  },
  size(id) {
    const n = nodes[id];
    if (!n) return 0;
    if (n.type === 'dir') return n.children.reduce((s, c) => s + this.size(c), 0);
    return new Blob([n.content || n.url || '']).size;
  },
  /** URL of a file's bytes: an asset (`src`) or its content as a data: URL. */
  fileURL(n) {
    if (!n) return '';
    if (n.src) return n.src;
    return n.kind === 'image' ? this.imageURL(n) : 'data:text/plain;charset=utf-8,' + encodeURIComponent(n.content || '');
  },
  imageURL(n) {
    if (!n) return '';
    if (n.src) return n.src;
    if (/^data:/.test(n.content)) return n.content;
    return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(n.content || '');
  },
  imageSize(n) {
    const m = /viewBox="\s*[\d.-]+\s+[\d.-]+\s+([\d.]+)\s+([\d.]+)/.exec(n?.content || '');
    return m ? { w: +m[1], h: +m[2] } : { w: 1600, h: 1000 };
  },
};
