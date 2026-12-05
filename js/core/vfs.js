// The virtual file system: a property-based object store in the spirit of the Xerox Star.
//
//   nodes       real files and folders, persisted in IndexedDB (debounced), loaded by init()
//   properties  built-in + derived (per-kind extractors) + stored (node.props) → vfs.props(n)
//   queries     vfs.query('kind:image album:Lisbon') — syntax in query.js
//   smart dirs  folders whose meta.query lists live results (vfs.list)
//   mounts      apps expose their objects as virtual folders (ids 'mnt:<mount>:<local>')
//   versions    previous contents of files, throttled, in IndexedDB
//   blobs       binary bytes in IndexedDB; vfs.fileURL(n) gives an object URL
//
// vfs.children(id) is the raw tree (what move/remove work on); vfs.list(id) is what a folder
// shows: real children plus mounts placed in it, a smart folder's results, a mount's entries.
import { load, save, remove as removeKey } from './storage.js';
import { idb } from './idb.js';
import { bus } from './bus.js';
import { uid } from './util.js';
import { seedHome, sampleNotes, upgradeHome } from './samples.js';
import { parseQuery, matches as qmatches, norm, impliedProps } from './query.js';
import { registerBuiltins, htmlText } from './extractors.js';
export { parseQuery, norm, isStructured } from './query.js';

export const TAG_COLORS = [
  { id: 'red', color: '#ef4444', name: 'Red' }, { id: 'orange', color: '#f97316', name: 'Orange' },
  { id: 'yellow', color: '#eab308', name: 'Yellow' }, { id: 'green', color: '#22c55e', name: 'Green' },
  { id: 'blue', color: '#3b82f6', name: 'Blue' }, { id: 'purple', color: '#a855f7', name: 'Purple' },
  { id: 'gray', color: '#8e8e93', name: 'Gray' },
];

const SCHEMA = 2;          // 2: properties, smart folders (upgradeHome adds the demo content)
let nodes = {};
let gen = 0;               // bumps on every structural change (paths/folders of many nodes)

// ------------------------------------------------------------------------------ persistence
const SAVE_MS = 400, SAVE_MAX = 2000;
let saveTimer = null, firstDirty = 0, dirty = false, savedAt = 0;
function persist() {
  dirty = true;
  const now = Date.now();
  if (!firstDirty) firstDirty = now;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(flushNodes, now - firstDirty > SAVE_MAX ? 0 : SAVE_MS);
}
function flushNodes() {
  clearTimeout(saveTimer);
  saveTimer = null; firstDirty = 0;
  if (!dirty) return Promise.resolve();
  dirty = false;
  savedAt = Date.now();
  return idb.put('kv', 'vfs', { nodes, savedAt, schema: SCHEMA });
}
// IndexedDB may not finish a transaction started while the page unloads: keep a localStorage
// copy of unsaved changes as well (if it fits); init() takes whichever copy is newer.
window.addEventListener('pagehide', () => {
  if (!dirty) return;
  save('vfs-stash', { nodes, savedAt: Date.now(), schema: SCHEMA });
  flushNodes();
});
const emit = (type, id) => { gen++; persist(); bus.emit('vfs', { type, id }); };

// Kinds that apps add: vfs.registerKind({ ext: ['task'], kind: 'task', label: 'Task', app: 'tasks', icon: 'check' }).
// Call it at module top level (before files are created). `app` opens files of that kind.
const EXT_KINDS = new Map(), KIND_INFO = new Map();
export function registerKind({ ext = [], kind, label, app, icon }) {
  for (const e of [].concat(ext)) EXT_KINDS.set(String(e).toLowerCase(), kind);
  KIND_INFO.set(kind, { kind, label, app, icon });
  if (label) KIND_LABEL[kind] = label;
}
export const kindInfo = kind => KIND_INFO.get(kind) || null;

export function kindFromName(name) {
  const ext = (name.split('.').pop() || '').toLowerCase();
  if (EXT_KINDS.has(ext)) return EXT_KINDS.get(ext);
  if (['svg', 'png', 'jpg', 'jpeg', 'gif', 'webp', 'avif', 'heic'].includes(ext)) return 'image';
  if (['doc', 'html', 'rtf'].includes(ext)) return 'doc';
  if (['url', 'webloc'].includes(ext)) return 'link';
  if (ext === 'pdf') return 'pdf';
  if (['vcf', 'contact'].includes(ext)) return 'contact';
  if (['ics', 'event'].includes(ext)) return 'event';
  if (ext === 'eml') return 'mail';
  if (ext === 'chat') return 'chat';
  if (['mp3', 'wav', 'm4a', 'ogg', 'oga', 'aac', 'flac'].includes(ext)) return 'audio';
  if (['mp4', 'mov', 'webm', 'm4v'].includes(ext)) return 'video';
  return 'text';
}

export const KIND_LABEL = {
  dir: 'Folder', doc: 'Document', text: 'Plain Text', image: 'Image', link: 'Web Link',
  pdf: 'PDF Document', contact: 'Contact Card', event: 'Calendar Event', mail: 'Mail Message', chat: 'Conversation',
  audio: 'Audio', video: 'Video', app: 'Application', track: 'Song', album: 'Album', smart: 'Smart Folder', mount: 'File Drawer',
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
  if (props.props && Object.keys(props.props).length) n.props = { ...props.props };
  if (props.blob) n.blob = props.blob;
  if (n.type === 'dir') n.children = [];
  nodes[n.id] = n;
  if (parent) nodes[parent].children.push(n.id);
  return n;
}

function seed() {
  nodes = {};
  mk(null, 'Home', { type: 'dir', id: 'root' });
  seedHome(mk); // Documents, Project X, Pictures, Notes, Downloads, Smart Folders (js/core/samples.js)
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

// ------------------------------------------------------------------------------ properties
const extractors = new Map();   // kind → [fn]
const described = new Map();    // key → { label, type, values }
const derivedCache = new Map(); // id → { key, props }
const textCache = new Map();    // id → { key, text }
const BUILTIN = new Set(['id', 'name', 'kind', 'kindlabel', 'ext', 'size', 'created', 'modified', 'path', 'folder', 'tags', 'type']);

const stamp = n => `${n.modified}|${n.parent}|${n.pv || 0}|${n.virtual ? mounts.get(n.mount)?.gen : ''}`;
function utf8Len(s) {
  let len = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    len += c < 0x80 ? 1 : c < 0x800 ? 2 : (c >= 0xd800 && c < 0xdc00) ? (i++, 4) : 3;
  }
  return len;
}
function fileSize(n) {
  if (n.type === 'dir') return 0;
  if (n.blob) return n.blob.size || 0;
  if (n.virtual) return n.size || 0;
  if (n.src && !n.content) return n.meta?.size || 0;
  return utf8Len(String(n.content || n.url || ''));
}
function derived(n) {
  const key = stamp(n);
  const hit = derivedCache.get(n.id);
  if (hit && hit.key === key) return hit.props;
  const out = { size: fileSize(n) };
  for (const fn of extractors.get(n.kind) || []) {
    try { Object.assign(out, fn(n)); } catch (e) { console.warn('[vfs] extractor failed', n.kind, n.name, e); }
  }
  for (const k of Object.keys(out)) if (out[k] === undefined) delete out[k];
  derivedCache.set(n.id, { key, props: out });
  return out;
}
function isSmart(n) { return !!n && n.type === 'dir' && !n.virtual && typeof n.meta?.query === 'string'; }

function propsOf(n) {
  const dot = n.type === 'dir' ? -1 : n.name.lastIndexOf('.');
  const parent = get(n.parent);
  const kind = isSmart(n) ? 'smart' : n.mountRoot ? 'mount' : n.kind;
  return Object.freeze({
    id: n.id, name: n.name, type: n.type, kind: n.kind, kindLabel: KIND_LABEL[kind] || KIND_LABEL[n.kind] || 'File',
    ext: dot > 0 ? n.name.slice(dot + 1).toLowerCase() : '',
    created: n.created, modified: n.modified, path: vfs.pathOf(n.id), folder: parent ? (parent.id === 'root' ? 'Home' : parent.name) : '',
    tags: n.tags || [],
    ...derived(n),
    ...(n.props || {}),
  });
}

/** Normalized searchable text: name, text content, and property values. */
function textOf(n) {
  const key = stamp(n);
  const hit = textCache.get(n.id);
  if (hit && hit.key === key) return hit.text;
  let body = '';
  if (n.virtual) body = n.text || '';
  else if (n.type === 'dir' || n.blob) body = '';
  else if (n.kind === 'doc') body = htmlText(n.content);
  else if (n.kind === 'link') body = n.url || '';
  else if (n.kind === 'image' || n.kind === 'pdf') body = '';
  else body = String(n.content || '');
  const vals = [];
  const add = v => { if (Array.isArray(v)) v.forEach(add); else if (typeof v === 'string') vals.push(v); };
  const d = derived(n);
  for (const k in d) add(d[k]);
  for (const k in n.props || {}) add(n.props[k]);
  const text = norm(n.name + '\n' + body + '\n' + vals.join('\n'));
  textCache.set(n.id, { key, text });
  return text;
}

const queryEnv = {
  props: n => propsOf(n),
  text: n => textOf(n),
  type: key => described.get(key)?.type || (key === 'created' || key === 'modified' ? 'date' : undefined),
  inFolder(n, v) {
    const w = norm(v);
    for (let p = get(n.parent); p; p = get(p.parent)) {
      if (p.id === v || norm(p.name) === w || (p.id === 'root' && w === 'home')) return true;
    }
    return false;
  },
};

/** Does `node` satisfy `q` (a query string, a parsed query, or an object)? */
export function matches(node, q) {
  const n = typeof node === 'string' ? get(node) : node;
  return !!n && qmatches(n, toParsed(q), queryEnv);
}

/** Object form → parsed: { kind: 'image', album: 'Lisbon', tag: ['red', 'blue'], text: 'words' }. */
function toParsed(q) {
  if (q && q.clauses) return q;
  if (typeof q === 'string' || q == null) return parseQuery(q || '');
  const clauses = [];
  for (const [k, v] of Object.entries(q)) {
    if (v == null) continue;
    if (k === 'text' || k === 'words') { clauses.push(...parseQuery(String(v)).clauses); continue; }
    const neg = k.startsWith('-'), key = (neg ? k.slice(1) : k).toLowerCase();
    const values = (Array.isArray(v) ? v : [v]).map(x => (typeof x === 'boolean' ? (x ? 'yes' : 'no') : String(x)));
    const m = /^(.*?)(>=|<=|>|<)$/.exec(key);
    clauses.push([{ neg, key: m ? m[1] : key, op: m ? m[2] : ':', values }]);
  }
  return { clauses, source: '', empty: !clauses.length };
}

/** The stored-property patch that makes `n` satisfy a query's simple terms (derived and
 *  built-in keys are left alone; `tag:x` adds the colour tag; list properties gain the value). */
function queryPatch(n, parsed) {
  const { set, tags } = impliedProps(parsed);
  const own = derived(n);
  const patch = {};
  for (const [k, v] of Object.entries(set)) {
    if (BUILTIN.has(k) || k in own) continue;
    if (described.get(k)?.type === 'list') {
      const cur = Array.isArray(n.props?.[k]) ? n.props[k] : n.props?.[k] ? [n.props[k]] : [];
      if (!cur.some(x => norm(x) === norm(v))) patch[k] = [...cur, v];
    } else if (n.props?.[k] !== v) patch[k] = v;
  }
  const valid = tags.filter(t => TAG_COLORS.some(c => c.id === t) && !(n.tags || []).includes(t));
  if (valid.length && !n.virtual) patch.tags = [...new Set([...(n.tags || []), ...valid])];
  return patch;
}

// ------------------------------------------------------------------------------ mounts
const mounts = new Map();     // mount id → spec (+ gen, root)
const vcache = new Map();     // virtual id → node
const lcache = new Map();     // mount id + '\0' + local dir → { gen, list }
const vidOf = (m, local) => (local ? `mnt:${m}:${local}` : `mnt:${m}`);
function splitVid(id) {
  const rest = id.slice(4), i = rest.indexOf(':');
  return i < 0 ? { mount: rest, local: '' } : { mount: rest.slice(0, i), local: rest.slice(i + 1) };
}
function vnode(m, spec, parentId) {
  const isDir = spec.type === 'dir';
  const n = {
    id: vidOf(m.id, spec.id), virtual: true, mount: m.id, local: spec.id,
    name: String(spec.name ?? spec.id), type: isDir ? 'dir' : 'file',
    kind: isDir ? 'dir' : (spec.kind || kindFromName(String(spec.name || ''))),
    parent: parentId, props: spec.props || {}, open: spec.open || null, icon: spec.icon || null,
    appIcon: spec.appIcon || null, thumb: spec.thumb || null, text: spec.text || '', url: spec.url, src: spec.src,
    content: spec.content ?? '', tags: spec.tags || [], meta: spec.meta || {}, size: spec.size || 0,
    created: spec.created || m.created, modified: spec.modified || spec.created || m.created,
  };
  if (isDir) n.children = [];
  vcache.set(n.id, n);
  return n;
}
function mountRoot(m) {
  return {
    id: vidOf(m.id), virtual: true, mountRoot: true, mount: m.id, local: '', name: m.name, type: 'dir', kind: 'dir',
    parent: nodes[m.parent] ? m.parent : 'root', icon: m.icon || null, children: [], tags: [], meta: {}, props: m.props || {},
    content: '', created: m.created, modified: m.created, text: m.description || '',
  };
}
function mountList(dir) {
  const m = mounts.get(dir.mount);
  if (!m) return [];
  const ck = m.id + '\0' + dir.local;
  const hit = lcache.get(ck);
  if (hit && hit.gen === m.gen) return hit.list;
  let specs = [];
  try { specs = m.list(dir.local) || []; } catch (e) { console.warn('[vfs] mount list failed', m.id, e); }
  const list = specs.filter(s => s && s.id != null).map(s => vnode(m, s, dir.id));
  lcache.set(ck, { gen: m.gen, list });
  return list;
}
function getVirtual(id) {
  const { mount, local } = splitVid(id);
  const m = mounts.get(mount);
  if (!m) return null;
  if (!local) return m.root;
  const hit = vcache.get(id);
  if (hit) return hit;
  if (m.get) {
    try {
      const spec = m.get(local);
      if (spec) return vnode(m, { id: local, ...spec }, spec.parent ? vidOf(m.id, spec.parent) : m.root.id);
    } catch (e) { console.warn('[vfs] mount get failed', m.id, e); }
    return null;
  }
  mountList(m.root); // populate the cache from the top level
  return vcache.get(id) || null;
}

function get(id) {
  if (!id) return null;
  return nodes[id] || (typeof id === 'string' && id.startsWith('mnt:') ? getVirtual(id) : null);
}
const mountsIn = id => [...mounts.values()].filter(m => m.root.parent === id || (id === 'root' && !nodes[m.root.parent])).map(m => m.root);

// ------------------------------------------------------------------------------ versions
const VMAX = 20, VGAP = 120e3;
const lastSnap = new Map(); // id → time of the last automatic snapshot
const vlists = new Map();   // id → Promise<[{ t, size, content }]>
function loadVersions(id) {
  if (!vlists.has(id)) vlists.set(id, idb.get('versions', id).then(l => (Array.isArray(l) ? l : [])));
  return vlists.get(id);
}
async function addVersion(id, content, t) {
  if (typeof content !== 'string') return;
  const list = await loadVersions(id);
  if (list[0] && list[0].content === content) return;
  while (list.some(v => v.t === t)) t++; // versions are addressed by time: keep it unique
  list.unshift({ t, size: utf8Len(content), content });
  list.sort((a, b) => b.t - a.t);
  if (list.length > VMAX) list.length = VMAX;
  await idb.put('versions', id, list);
  bus.emit('vfs:versions', { id });
}

// ------------------------------------------------------------------------------ blobs
const blobMem = new Map();  // id → Blob (loaded this session)
const blobURLs = new Map(); // id → object URL
const blobLoads = new Map();// id → Promise<Blob|null>
function dropBlob(id) {
  const u = blobURLs.get(id);
  if (u) URL.revokeObjectURL(u);
  blobURLs.delete(id); blobMem.delete(id); blobLoads.delete(id);
}
function readBlob(id) {
  if (blobMem.has(id)) return Promise.resolve(blobMem.get(id));
  if (!blobLoads.has(id)) {
    blobLoads.set(id, idb.get('blobs', id).then(b => {
      if (b instanceof Blob) { blobMem.set(id, b); bus.emit('vfs', { type: 'blob', id }); return b; }
      return null;
    }));
  }
  return blobLoads.get(id);
}

// ------------------------------------------------------------------------------ the API
export const vfs = {
  registerKind,
  kindInfo,
  /** Load the node map from IndexedDB (migrating the old localStorage copy once). */
  async init() {
    let rec = null;
    try { rec = await idb.get('kv', 'vfs'); } catch { /* no IndexedDB */ }
    let d = rec?.nodes?.root ? rec : null, fromElsewhere = false;
    const stash = load('vfs-stash', null);
    if (stash?.nodes?.root && (!d || (stash.savedAt || 0) > (d.savedAt || 0))) { d = stash; fromElsewhere = true; }
    if (stash) removeKey('vfs-stash');
    let migrated = false;
    if (!d) {
      const old = load('vfs', null); // the pre-IndexedDB store
      if (old?.nodes?.root) { d = { ...old, schema: 1 }; fromElsewhere = migrated = true; }
    }
    if (d) {
      nodes = d.nodes;
      if ((d.schema || 1) < SCHEMA) { upgradeHome(mk, nodes); fromElsewhere = true; }
    } else seed();
    if (fromElsewhere || !rec) { dirty = true; await flushNodes(); }
    if (migrated) removeKey('vfs');
  },
  /** Write pending changes now (resolves when IndexedDB has them). */
  flush: () => { if (saveTimer) dirty = true; return flushNodes(); },
  reset() { seed(); gen++; bus.emit('vfs', { type: 'reset' }); },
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

  // ---- reading the tree
  get,
  root: () => nodes.root,
  /** Every real node except Home (no virtual nodes). */
  all: () => Object.values(nodes).filter(n => n.id !== 'root'),
  /** The raw tree: real children only. */
  children(id) {
    const n = nodes[id];
    return (n?.children || []).map(c => nodes[c]).filter(Boolean);
  },
  /** What a folder shows: real children + mounts placed here, smart results, or mount entries. */
  list(id) {
    const n = get(id);
    if (!n || n.type !== 'dir') return [];
    if (n.virtual) return mountList(n).slice();
    if (isSmart(n)) {
      return this.query(n.meta.query, { root: n.meta.scope && get(n.meta.scope) ? n.meta.scope : 'root', limit: 1000 })
        .filter(x => x.id !== id && !isSmart(x) && !x.mountRoot);
    }
    return [...this.children(id), ...mountsIn(id)];
  },
  sorted(id, sort = 'name') {
    const list = this.list(id);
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
    let n = get(id);
    while (n && n.id !== 'root') { parts.unshift(n.name); n = get(n.parent); }
    return '/' + parts.join('/');
  },
  /** Resolve a POSIX-ish path. `~` and `/` are Home. Walks into smart folders and mounts too. */
  resolve(path, cwd = 'root') {
    if (!path) return get(cwd);
    let cur = path.startsWith('/') || path.startsWith('~') ? nodes.root : get(cwd);
    for (const part of path.replace(/^~/, '').split('/')) {
      if (!part || part === '.') continue;
      if (part === '..') { cur = get(cur.parent) || cur; continue; }
      if (cur?.type !== 'dir') return null;
      const kids = this.list(cur.id);
      const next = kids.find(c => c.name === part) || kids.find(c => c.name.toLowerCase() === part.toLowerCase());
      if (!next) return null;
      cur = next;
    }
    return cur || null;
  },
  isAncestor(a, b) { // is a an ancestor of (or equal to) b?
    for (let n = get(b); n; n = get(n.parent)) if (n.id === a) return true;
    return false;
  },
  size(id) {
    const n = get(id);
    if (!n) return 0;
    if (n.type === 'dir') return n.virtual || isSmart(n) ? 0 : n.children.reduce((s, c) => s + this.size(c), 0);
    return fileSize(n);
  },
  isSmart: n => isSmart(typeof n === 'string' ? get(n) : n),
  isVirtual: n => !!(typeof n === 'string' ? get(n) : n)?.virtual,
  /** The mount spec a virtual node belongs to (null for real nodes). */
  mountOf(n) { n = typeof n === 'string' ? get(n) : n; return n?.virtual ? mounts.get(n.mount) || null : null; },
  /** Can this node be renamed, edited, moved, deleted? */
  isWritable(n) {
    n = typeof n === 'string' ? get(n) : n;
    if (!n || n.id === 'root') return false;
    return n.virtual ? !!mounts.get(n.mount)?.writable && !n.mountRoot : true;
  },

  // ---- writing
  uniqueName(parentId, name, exceptId) {
    const sib = new Set(this.children(parentId).filter(c => c.id !== exceptId).map(c => c.name.toLowerCase()));
    if (!sib.has(name.toLowerCase())) return name;
    const dot = name.lastIndexOf('.');
    const base = dot > 0 ? name.slice(0, dot) : name, ext = dot > 0 ? name.slice(dot) : '';
    for (let i = 2; ; i++) { const c = `${base} ${i}${ext}`; if (!sib.has(c.toLowerCase())) return c; }
  },
  /** Create a file or folder. props: { type, kind, content, url, src, tags, meta, props, id, blob: Blob }. */
  create(parentId, name, props = {}) {
    if (nodes[parentId]?.type !== 'dir' || isSmart(nodes[parentId])) throw new Error('Not a folder');
    const { blob, ...rest } = props;
    if (blob instanceof Blob) rest.blob = { size: blob.size, type: blob.type };
    const n = mk(parentId, this.uniqueName(parentId, name), { ...rest, created: Date.now(), modified: Date.now() });
    if (blob instanceof Blob) { blobMem.set(n.id, blob); idb.put('blobs', n.id, blob); }
    emit('create', n.id);
    return n;
  },
  mkdir(parentId, name) { return this.create(parentId, name, { type: 'dir' }); },
  /** A smart folder: a saved query, listed live. opts.scope: the folder searched (default Home). */
  createSmartFolder(parentId, name, query, opts = {}) {
    return this.create(parentId, name, { type: 'dir', meta: { query: String(query || ''), ...(opts.scope ? { scope: opts.scope } : {}) } });
  },
  update(id, patch) {
    const n = nodes[id];
    if (!n) return;
    if ('content' in patch && n.type === 'file' && patch.content !== n.content) {
      const now = Date.now();
      if (now - (lastSnap.get(id) || 0) >= VGAP) { lastSnap.set(id, now); addVersion(id, n.content, n.modified); }
    }
    Object.assign(n, patch, { modified: Date.now() });
    emit('update', id);
  },
  write(id, content) { this.update(id, { content }); },
  /** Keep the current content as a version now (call it on an explicit save). */
  snapshot(id) {
    const n = nodes[id];
    if (!n || n.type !== 'file') return Promise.resolve();
    lastSnap.set(id, Date.now());
    return addVersion(id, n.content, n.modified);
  },
  /** Previous contents, newest first: [{ t, size, content }]. */
  async versions(id) { return (await loadVersions(id)).map(v => ({ ...v })); },
  /** Put back the version saved at `t`; the current content becomes a version first (undoable). */
  async restoreVersion(id, t) {
    const n = nodes[id];
    const v = n && (await loadVersions(id)).find(x => x.t === t);
    if (!v) return false;
    await addVersion(id, n.content, n.modified);
    lastSnap.set(id, Date.now());
    this.update(id, { content: v.content });
    return true;
  },
  rename(id, name) {
    const n = get(id);
    name = (name || '').trim().replace(/\//g, '-');
    if (!n || !name || n.id === 'root' || name === n.name) return n;
    if (n.virtual) { const m = mounts.get(n.mount); if (m?.writable && m.rename) { m.rename(n.local, name); this.refreshMount(m.id); } return get(id); }
    n.name = this.uniqueName(n.parent, name, id);
    n.modified = Date.now();
    emit('rename', id);
    return n;
  },
  /** Move a real node into a real folder (not into smart folders or mounts: see accepts/drop). */
  move(id, destId) {
    const n = nodes[id], dest = nodes[destId];
    if (!n || !dest || dest.type !== 'dir' || isSmart(dest) || n.parent === destId || this.isAncestor(id, destId)) return false;
    const old = nodes[n.parent];
    old.children = old.children.filter(c => c !== id);
    n.name = this.uniqueName(destId, n.name);
    n.parent = destId;
    dest.children.push(id);
    emit('move', id);
    return true;
  },
  /** Copy a real node (folders deeply, blobs and stored props included) into `destId`. */
  copy(id, destId = nodes[id]?.parent) {
    const n = nodes[id];
    if (!n || !nodes[destId] || this.isAncestor(id, destId) && n.type === 'dir') return null;
    const { id: _i, parent, name, children, created, modified, blob, ...props } = n;
    const c = this.create(destId, name, structuredClone(props));
    if (blob) { c.blob = { ...blob }; readBlob(id).then(b => { if (b && nodes[c.id]) { blobMem.set(c.id, b); idb.put('blobs', c.id, b); bus.emit('vfs', { type: 'blob', id: c.id }); } }); }
    if (n.type === 'dir') n.children.slice().forEach(k => this.copy(k, c.id));
    return c;
  },
  remove(id) {
    const n = get(id);
    if (!n || id === 'root') return;
    if (n.virtual) { const m = mounts.get(n.mount); if (m?.writable && m.remove) { m.remove(n.local); this.refreshMount(m.id); } return; }
    const kill = x => {
      (x.children || []).forEach(c => nodes[c] && kill(nodes[c]));
      delete nodes[x.id];
      derivedCache.delete(x.id); textCache.delete(x.id);
      if (x.blob) { dropBlob(x.id); idb.del('blobs', x.id); }
      vlists.delete(x.id); idb.del('versions', x.id);
    };
    const p = nodes[n.parent];
    if (p) p.children = p.children.filter(c => c !== id);
    kill(n);
    emit('remove', id);
  },

  // ---- properties
  /** One merged, read-only object: built-in, derived (extractors) and stored properties. */
  props(nodeOrId) {
    const n = typeof nodeOrId === 'string' ? get(nodeOrId) : nodeOrId;
    return n ? propsOf(n) : Object.freeze({});
  },
  /** Only the stored (user) properties of a node. */
  storedProps(nodeOrId) {
    const n = typeof nodeOrId === 'string' ? get(nodeOrId) : nodeOrId;
    return { ...(n?.props || {}) };
  },
  /** The derived properties (from the kind's extractors). */
  derivedProps(nodeOrId) {
    const n = typeof nodeOrId === 'string' ? get(nodeOrId) : nodeOrId;
    if (!n) return {};
    const { size, ...rest } = derived(n);
    return rest;
  },
  setProp(id, key, value) { return this.setProps(id, { [key]: value }); },
  /** Set stored properties; null/undefined/'' deletes. `name` renames, `tags` sets colour tags. */
  setProps(id, patch) {
    const n = get(id);
    if (!n || !patch) return false;
    const clean = {};
    for (let [k, v] of Object.entries(patch)) {
      k = String(k).trim().toLowerCase().replace(/\s+/g, '-');
      if (!k) continue;
      if (k === 'name') { if (v) this.rename(id, String(v)); continue; }
      if (k === 'tags') { if (!n.virtual) this.update(id, { tags: Array.isArray(v) ? [...new Set(v)] : [] }); continue; }
      if (BUILTIN.has(k)) { console.warn(`[vfs] “${k}” is a built-in property`); continue; }
      clean[k] = v === '' || v === undefined ? null : v;
    }
    if (!Object.keys(clean).length) return true;
    if (n.virtual) {
      const m = mounts.get(n.mount);
      if (!m?.setProp) return false;
      for (const [k, v] of Object.entries(clean)) m.setProp(n.local, k, v);
      this.refreshMount(m.id);
      return true;
    }
    const props = { ...(n.props || {}) };
    for (const [k, v] of Object.entries(clean)) { if (v == null) delete props[k]; else props[k] = v; }
    if (Object.keys(props).length) n.props = props; else delete n.props;
    n.pv = (n.pv || 0) + 1;
    emit('update', id);
    return true;
  },
  /** extractor(node) → { key: value } derived from the content. Pure; cached per node + modified. */
  registerExtractor(kind, fn) {
    if (!extractors.has(kind)) extractors.set(kind, []);
    extractors.get(kind).push(fn);
    derivedCache.clear(); textCache.clear();
  },
  /** Describe a property for UIs: { label, type: 'text'|'number'|'date'|'bool'|'list'|'tag'|'rating', values? }. */
  describeProp(key, desc = {}) { described.set(String(key).toLowerCase(), { type: 'text', ...desc, key: String(key).toLowerCase() }); },
  /** The description of `key` (a guessed one if nobody described it). */
  propInfo(key, sample) {
    const k = String(key).toLowerCase();
    const d = described.get(k);
    if (d) return d;
    const type = typeof sample === 'boolean' ? 'bool' : typeof sample === 'number' ? 'number' : Array.isArray(sample) ? 'list' : /^\d{4}-\d\d-\d\d/.test(sample || '') ? 'date' : 'text';
    return { key: k, label: k.charAt(0).toUpperCase() + k.slice(1).replace(/[-_]/g, ' '), type };
  },
  describedProps: () => [...described.values()],

  // ---- queries
  /** Nodes matching `q` below `root` (string syntax, parsed, or object). Excludes `root` itself. */
  query(q, { root = 'root', deep = true, limit = Infinity } = {}) {
    const parsed = toParsed(q);
    const out = [];
    const start = get(root);
    if (!start) return out;
    const insideMount = !!start.virtual;
    // the Trash is searched only from inside it, or when the query asks for it (in:trash)
    const wantTrash = root === 'trash' || this.isAncestor('trash', root) || /\bin:trash\b/i.test(typeof q === 'string' ? q : '');
    const visit = id => {
      for (const n of this.list(id)) {
        if (out.length >= limit) return;
        if (n.id === 'trash' && !wantTrash) continue;
        if (n.mountRoot && !insideMount && !mounts.get(n.mount)?.searchable) continue;
        if (qmatches(n, parsed, queryEnv)) out.push(n);
        if (deep && n.type === 'dir' && !isSmart(n)) visit(n.id);
      }
    };
    if (isSmart(start)) return this.list(root).filter(n => qmatches(n, parsed, queryEnv)).slice(0, limit);
    visit(root);
    return out;
  },
  matches,
  parseQuery,
  /** Set the properties a query implies on a node (e.g. dropping onto smart folder `album:Lisbon`).
   *  Derived and built-in keys are left alone; `tag:x` adds the colour tag. → the applied patch. */
  applyQueryProps(nodeId, query) {
    const n = get(nodeId);
    if (!n) return null;
    const patch = queryPatch(n, toParsed(query));
    if (Object.keys(patch).length) this.setProps(nodeId, patch);
    return patch;
  },
  /** Can `payload` be dropped into folder `destId`? (real folder, smart folder or mount; a file
   *  payload with `ids` — several files — is accepted if any of them is) */
  accepts(destId, p) {
    const dest = get(destId);
    if (!dest || dest.type !== 'dir' || !p) return false;
    if (p.type === 'file' && p.ids?.length > 1) return p.ids.some(id => this.accepts(destId, { ...p, id, ids: null }));
    if (dest.virtual) { const m = mounts.get(dest.mount); return !!(m?.writable && m.accepts?.(dest.local, p)); }
    if (p.type !== 'file') return false;
    const n = get(p.id);
    if (!n || n.id === destId) return false;
    if (isSmart(dest)) {
      // only if the properties the query implies would make the node match it
      if (n.virtual && !mounts.get(n.mount)?.setProp) return false;
      const parsed = parseQuery(dest.meta.query);
      const patch = queryPatch(n, parsed);
      if (!Object.keys(patch).length) return false;
      const { tags, ...rest } = patch;
      const probe = { ...n, id: n.id + '\u0000probe', props: { ...(n.props || {}), ...rest }, tags: tags || n.tags };
      const ok = qmatches(probe, parsed, queryEnv);
      derivedCache.delete(probe.id); textCache.delete(probe.id);
      return ok;
    }
    return !n.virtual && n.parent !== destId && !this.isAncestor(n.id, destId);
  },
  /** Drop `payload` into `destId`: move, set a smart folder's properties, or hand it to the mount. */
  drop(destId, p) {
    if (p?.type === 'file' && p.ids?.length > 1) return p.ids.map(id => this.drop(destId, { ...p, id, ids: null })).some(Boolean);
    const dest = get(destId);
    if (!this.accepts(destId, p)) return false;
    if (dest.virtual) { const m = mounts.get(dest.mount); const r = m.drop?.(dest.local, p); this.refreshMount(m.id); return r !== false; }
    if (isSmart(dest)) return !!this.applyQueryProps(p.id, dest.meta.query);
    return this.move(p.id, destId);
  },

  // ---- mounts
  /** Expose objects as a virtual folder. See CLAUDE.md for the spec. → { id, refresh(), unmount() } */
  mount(spec) {
    if (!spec?.id || /:/.test(spec.id) || typeof spec.list !== 'function') throw new Error('vfs.mount: needs an id without “:” and list(path)');
    const m = { parent: 'root', searchable: false, writable: false, created: Date.now(), ...spec, gen: 1 };
    m.root = mountRoot(m);
    mounts.set(m.id, m);
    gen++;
    bus.emit('vfs', { type: 'mount', id: m.root.id });
    return { id: m.root.id, refresh: () => this.refreshMount(m.id), unmount: () => this.unmount(m.id) };
  },
  /** The mount's objects changed: drop cached listings and tell every window. */
  refreshMount(mountId) {
    const m = mounts.get(mountId);
    if (!m) return;
    m.gen++;
    for (const k of [...vcache.keys()]) if (k.startsWith(`mnt:${mountId}:`)) vcache.delete(k);
    gen++;
    bus.emit('vfs', { type: 'mount', id: m.root.id });
  },
  unmount(mountId) {
    if (!mounts.delete(mountId)) return;
    for (const k of [...vcache.keys()]) if (k.startsWith(`mnt:${mountId}:`)) vcache.delete(k);
    gen++;
    bus.emit('vfs', { type: 'unmount', id: vidOf(mountId) });
  },
  mounts: () => [...mounts.values()].map(m => m.root),

  // ---- bytes
  /** The bytes of a binary file (Blob), or null. */
  readBlob(id) { return nodes[id]?.blob ? readBlob(id) : Promise.resolve(null); },
  /** Replace a file's bytes. */
  writeBlob(id, blob) {
    const n = nodes[id];
    if (!n || !(blob instanceof Blob)) return;
    dropBlob(id);
    blobMem.set(id, blob);
    idb.put('blobs', id, blob);
    this.update(id, { blob: { size: blob.size, type: blob.type } });
  },
  /** URL of a file's bytes: an asset (`src`), a blob's object URL, or its content as a data: URL.
   *  For a blob not loaded yet it returns '' and emits a vfs 'blob' event once it is ready. */
  fileURL(n) {
    if (!n) return '';
    if (n.blob && !n.virtual) {
      if (blobURLs.has(n.id)) return blobURLs.get(n.id);
      const b = blobMem.get(n.id);
      if (b) { const u = URL.createObjectURL(b); blobURLs.set(n.id, u); return u; }
      readBlob(n.id);
      return '';
    }
    if (n.src) return n.src;
    if (n.thumb && n.virtual) return n.thumb;
    return n.kind === 'image' ? this.imageURL(n) : 'data:text/plain;charset=utf-8,' + encodeURIComponent(n.content || '');
  },
  /** Promise of a URL for the bytes (waits for a blob to load). */
  async blobURL(id) { const n = nodes[id]; if (n?.blob) await readBlob(id); return this.fileURL(get(id)); },
  imageURL(n) {
    if (!n) return '';
    if (n.blob && !n.virtual) return this.fileURL(n);
    if (n.src) return n.src;
    if (n.thumb) return n.thumb;
    if (/^data:/.test(n.content)) return n.content;
    return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(n.content || '');
  },
  imageSize(n) {
    if (n?.meta?.width && n?.meta?.height) return { w: n.meta.width, h: n.meta.height };
    const m = /viewBox="\s*[\d.-]+\s+[\d.-]+\s+([\d.]+)\s+([\d.]+)/.exec(n?.content || '');
    return m ? { w: +m[1], h: +m[2] } : { w: 1600, h: 1000 };
  },
};

registerBuiltins(vfs);
