# Properties, queries, smart folders, mounts, versions — the vfs API

In the spirit of the Xerox Star (a property sheet on every object; file drawers on the network
appearing as icons): files carry **properties**, anything can be **found** by its properties,
**smart folders** are saved queries, apps **mount** virtual folders of their own objects, and
documents keep **versions**.

## Storage

The node map, versions and blobs live in IndexedDB (`js/core/idb.js`, database `atelier`); settings
and small app stores stay in localStorage. `await vfs.init()` runs in `js/main.js` before the shell
exists (and migrates an old localStorage `vfs` once). Writes are debounced; `vfs.flush()` forces
one. Settings → Reset Everything also deletes the database.

## File kinds

The kind comes from the extension. Apps add their own:

```js
vfs.registerKind({ ext: ['task'], kind: 'task', label: 'Task', app: 'tasks', icon: 'check' });
```

Call it at module top level, before files are created. `app` is the app that opens that kind
(`appForNode`); `icon` is the line icon Files and drag ghosts use.

## Reading

- `vfs.get(id)` resolves real and virtual ids.
- `vfs.children(id)`: the raw tree (real children; what move/remove work on).
- `vfs.list(id)`: what a folder shows — real children plus mounts placed in it, a smart folder's
  live results, or a mount's entries. `vfs.sorted(id, sort)` sorts `list`. `vfs.all()`: every real
  node.
- Helpers: `isSmart(n)`, `isVirtual(n)`, `isWritable(n)`, `mountOf(n)`, `copy(id, dest)`,
  `accepts(destId, payload)`, `drop(destId, payload)`. `drop` moves into folders, sets a smart
  folder's properties, or hands over to a writable mount. A file payload may carry `ids: [...]` for
  several files; apps that take one file just use `id`.

## Properties

`vfs.props(nodeOrId)` returns one frozen object made of three layers; stored values win over
derived ones:
1. built-ins: `id name type kind kindLabel ext size created modified path folder tags`;
2. derived: from per-kind extractors, cached per node + modified time;
3. stored: `node.props`, persisted.

- `vfs.setProp(id, key, value)` / `vfs.setProps(id, patch)`: `null` or `''` deletes; `name`
  renames, `tags` sets colour tags; built-ins are refused. Emits a vfs `update`.
- `vfs.storedProps(n)`, `vfs.derivedProps(n)`.
- `vfs.registerExtractor(kind, node => ({...}))`: pure; there may be several per kind.
- `vfs.describeProp(key, { label, type: 'text'|'number'|'date'|'bool'|'list'|'tag'|'rating', values? })`;
  `vfs.propInfo(key)` returns it (or a guess). Dates are ms or `YYYY-MM-DD[THH:MM]` strings.
- Built-in extractors (`js/core/extractors.js`):

| Kind | Properties |
|---|---|
| contact | email, phone, company, jobtitle, group, favorite, birthday |
| event | title, start, end, allday, location, calendar |
| mail | from, to, subject, date, read, unread, flagged, replied, mailbox, attachments |
| chat | with, unread, pinned, muted, messages |
| image | width, height, orientation, drawing |
| pdf | title, pages |
| doc / text | title, words (text also lines; notes add pinned, color) |
| link | url, host |

## Queries

`vfs.query(q, { root = 'root', deep = true, limit })` returns nodes. The root itself is excluded;
mounts are searched from Home only if they are `searchable`. `q` can be:
- a string;
- a parsed query;
- an object, e.g. `{ kind: 'image', album: 'Lisbon', 'rating>': 3, tag: ['red', 'blue'], text: 'words' }`.

Also exported: `vfs.matches(node, q)`, `parseQuery(str)` and `isStructured(str)` (from vfs.js).

| Syntax | Meaning |
|---|---|
| `lisbon tram` | free words: name, text and property values; case- and diacritics-insensitive |
| `"a phrase"` | an exact phrase |
| `album:Lisbon` | contains / equals / list member |
| `album="Lisbon"` | exact value |
| `rating>3` · `size<10k` · `modified<2026-01-01` | comparisons |
| `modified:today` · `yesterday` · `week` · `month` · `year` | date words |
| `read:no` · `is:flagged` · `is:unread` · `has:attachments` | booleans; `un…` means false |
| `tag:red` · `kind:image` · `in:Pictures` | colour tag · kind or extension · inside a folder (name or id, any ancestor) |
| `-album:Lisbon` | negation |
| `album:Lisbon\|Porto` · `tag:red OR tag:blue` | alternatives; OR binds its neighbours, the rest is AND |

## Smart folders

A smart folder is a dir with `meta.query` (and an optional `meta.scope` folder id).
- Create one with `vfs.createSmartFolder(parentId, name, query, { scope })`; its contents are live
  (`vfs.list`).
- It can't receive moves. Dropping a file on it calls `vfs.applyQueryProps(id, query)` instead,
  which sets the stored props implied by simple positive `key:value` / `is:x` / `tag:x` terms
  (derived keys are left alone), and only if the file would then match.

## Mounts

Apps expose their objects as virtual folders, like the Star's file drawers.

```js
vfs.mount({ id, name, parent = 'root', icon?, description?, searchable?, writable?,
  list(path), get?(localId), open?(vnode, opts), rename?, remove?, setProp?(localId, key, v),
  accepts?(dirLocalId, payload), drop?(dirLocalId, payload) })   // → { id, refresh(), unmount() }
```

- `list(path)` gets `''` for the top level or the local id of a virtual dir. It returns specs:
  `{ id, name, type?: 'file'|'dir', kind, props, open: { app, params }, icon?, appIcon?, thumb?, text?, size?, created?, modified?, parent? }`
  (`parent` is used by `get`).
- Virtual ids are `mnt:<mountId>:<localId>`; the mount's root is `mnt:<mountId>`.
- Virtual nodes are not persisted, carry `virtual: true`, and their `props` are searchable.
- Call `refresh()` when the objects change; Files re-renders on the vfs event.
- Unless the mount sets `writable` and provides the matching hook, virtual nodes can't be renamed,
  removed or edited.
- They drag as `{ type: 'file', id: 'mnt:…' }` (apps as `{ type: 'app' }`). `wm.openNode` /
  `wm.openPayload` open them via the mount's `open()` or `node.open`, so apps that mount things
  must handle those `params`.
- Example: `js/core/appmount.js` mounts Home/Applications.

## Versions

- Content writes keep earlier versions: at most one automatic snapshot every 2 minutes, up to 20
  per file, in IndexedDB.
- `vfs.snapshot(id)` takes one now (e.g. on an explicit save).
- `await vfs.versions(id)` → `[{ t, size, content }]`, newest first.
- `await vfs.restoreVersion(id, t)`: the current content becomes a version first, so the restore
  can be undone.
- The bus announces changes as `vfs:versions`.

## Blobs

- `vfs.create(parent, name, { blob })` stores the bytes in IndexedDB and records
  `node.blob = { size, type }`.
- `vfs.writeBlob(id, blob)` replaces them; `await vfs.readBlob(id)` reads them.
- `vfs.fileURL(n)` / `imageURL(n)` return an object URL. It is `''` until the bytes are loaded,
  then a vfs `blob` event fires; `await vfs.blobURL(id)` waits for it.

## Examples

```js
// an extractor and a described property (app module, top level)
vfs.registerExtractor('audio', n => ({ duration: n.meta?.duration, recorded: n.created }));
vfs.describeProp('duration', { label: 'Duration', type: 'number' });

// a mount: Music's library as a file drawer
const music = vfs.mount({ id: 'music', name: 'Music', searchable: true, description: 'Your music library',
  list: path => path ? tracksOf(path).map(t => ({ id: t.id, name: t.title, kind: 'track',
      props: { artist: t.artist, album: t.album, duration: t.secs }, open: { app: 'music', params: { track: t.id } } }))
    : albums().map(a => ({ id: a.id, name: a.title, type: 'dir' })) });
library.on('change', () => music.refresh());

// a smart folder and a query
vfs.createSmartFolder('smart', 'Five-Star Lisbon', 'album:Lisbon rating>=5');
vfs.query('kind:mail is:flagged from:maya', { limit: 20 });

// a photo with bytes and properties
const n = vfs.create('pictures', 'IMG_0042.jpg', { blob, meta: { width: 4032, height: 3024 },
  props: { album: 'Lisbon', people: ['Inês Costa'], place: 'Alfama' } });
```
