# Atelier architecture — a guide for contributors

Atelier is a browser-simulated desktop built as a design experiment: what it feels like to work in a
**document-oriented** interface. Every document, folder, conversation or album is its own window
(no tabs). Windows show only content, and every tool lives in one system-wide **inspector** on the
left panel. The apps behind the windows can be simple, and all data is fake. README.md has the user
tour; CLAUDE.md has the design rules and app conventions; docs/vfs-api.md is the file system API.

## Ground rules

- **Vanilla ES modules + CSS. No build step, no frameworks, no npm runtime dependencies.**
  `package.json` only holds dev tooling (`playwright-core`).
- Serve with `python3 tools/serve.py 8000` (static server with caching disabled) and open
  http://localhost:8000. `file://` does not work, because browsers block modules there.
- All colours, radii, gaps and timings are CSS variables in `css/tokens.css`. Support light and
  dark themes, and respect `prefers-reduced-motion`.

## Layers

```
index.html ── css/*.css (tokens → shell → window → inspector → apps → per-app sheets)
   └─ js/main.js            boot: settings → await vfs.init() → shell → welcome document
        ├─ js/core/         the shell (window manager, panel, Dock, Launcher …)
        │    └─ vfs.js       the property file system (+ query.js, extractors.js, idb.js)
        ├─ js/apps/*.js     one module per app, registered in js/core/apps.js
        └─ js/apps/lib/     shared stores, file formats and engines used by apps
```

Dependencies point downwards. Apps use the core through the `ctx` object they get at mount time and
through a few core modules (`util.js`, `icons.js`, `vfs.js`, `bus.js`). The core never imports a
specific app, apart from the registry (`apps.js`) and the welcome document in `main.js`.

### 1. Core shell (`js/core/`)

| Module | Role |
|---|---|
| `wm.js` | Windows: open/close, focus and z-order, move/resize, snapping (`snapping.js`), minimize into the Dock, window colours. `makeCtx(win)` builds the API an app receives. |
| `panel.js` | Left panel: window title, app name, colour chip, the menu bar (the app's menus + Window), quick-action pins, and the inspector host. |
| `inspector.js` | Declarative form renderer. Apps return a description; they never build inspector DOM. |
| `dock.js` + `pins.js` | The Dock (right edge) and its persisted pin list. |
| `launcher.js` | App grid, search (apps, windows, files, settings, web, calculator via `mathparse.js`), drop mode. |
| `overview.js`, `colorfilter.js` | All Windows (real windows scaled into a grid) and the shared window-colour filter. |
| `thumbs.js` | Window thumbnails (scaled clones) for the Dock and previews. |
| `contextmenu.js`, `popover.js` | Right-click menus (the app's `getContextMenu(event)`) and menus/popovers. |
| `commands.js` | Generic Star-style object commands (Show Properties, Move, Copy, Again, Delete, Undo) on whatever is selected. |
| `dnd.js` + `payload.js` | Pointer-based drag and drop of `file`, `link`, `text` and `app` payloads. |
| `sheet.js`, `desksheet.js` | Dialogs that slide down from a title bar (or from the top of the desktop). |
| `links.js`, `notify.js`, `windowsets.js` | `atelier://` addresses, notifications as documents, saved window sets. |
| `hotcorners.js`, `touch.js`, `focus.js` | Hot corners, touch gestures, focus mode. |
| `settings.js`, `wallpapers.js`, `storage.js` | Settings applied as CSS variables, wallpapers, localStorage (prefix `atelier.v1.`). |
| `bus.js` | A tiny synchronous event bus (`wm:change`, `panel:refresh`, `vfs:*` …). |
| `icons.js`, `appicons.js` | Line icons (`icon(name, size)`) and flat app icons (`appIcon(app, size)`). |
| `util.js` | `h()` for building DOM, `toast()`, shortcut matching, formatting. |
| `pwa.js` | Service worker registration (offline + installable; see "PWA" below). |

### 2. File system: vfs + properties (`js/core/vfs.js`)

Everything is a document, as on the Xerox Star. Contacts are `.vcf` files, events `.ics`, mail
`.eml`, conversations `.chat`, bookmarks `.url`, all readable and browsable in Files. The vfs
provides:

- **Kinds** from extensions. Apps add their own with `vfs.registerKind({ ext, kind, label, app, icon })`.
- **Properties**: built-in, derived by per-kind extractors (`vfs.registerExtractor`), and stored
  (`vfs.setProp`). Read them all with `vfs.props(id)`.
- **Queries** (`kind:image album:Lisbon`, `is:unread`, `modified:week`) and **smart folders**
  (saved queries).
- **Mounts**: virtual folders of an app's own objects (catalogs that aren't the user's files). See
  `appmount.js` for Home/Applications.
- **Versions** and **blobs** in IndexedDB (`idb.js`). `await vfs.init()` runs before the shell is
  built.

Read docs/vfs-api.md before touching data. Prefer files, properties and smart folders over private
stores.

### 3. Apps (`js/apps/*.js`)

There is one module per app. `js/core/apps.js` imports them all and maps document kinds to apps
(`appForNode`).

### 4. Libraries (`js/apps/lib/`)

Shared code used by several apps or by Companion:

- personal-data layers over the files: `people.js` + `vcard.js`, `calstore.js` + `ical.js`,
  `mailstore.js` + `eml.js`, `chatfile.js`, `taskfile.js`, `companionfile.js`;
- small persisted stores: `store.js`;
- generated media and catalogs: `synth.js`, `music-catalog.js`, `music-library.js`, `reels.js`,
  `store-catalog.js`, `media-mount.js`;
- engines: `sheet-engine.js`, `shell-parse.js`, and `brain.js` + `intents/` (Companion's intent
  parser).

## The app API

An app module's default export:

```js
export default {
  id: 'notes', name: 'Notes', icon: 'note', description: '…', keywords: '…',
  defaultSize: { w: 900, h: 640 },          // optional
  iconSpec: { color: '#hex', glyph: c => '<svg …>' }, // optional designed icon (32-unit grid)
  create() { return new NotesInstance(); },
};
```

`create()` returns an instance:

| Method | Required | Purpose |
|---|---|---|
| `mount(el, params, ctx)` | yes | Build the UI in the window body. `params.id` is the file to open, if any. |
| `getMenu()` | yes | `[{ title, items: [{ label, icon, shortcut, action, disabled, checked, pin }] }]` |
| `getInspector(selection)` | yes | The declarative inspector description (sections, fields, lists). |
| `serialize()` | yes | Params that would reopen the window in the same state. |
| `unmount()`, `focus()` | no | Clean-up and focus handling. |
| `acceptsDrop(payload)`, `onDrop(payload, { x, y })` | no | Drag and drop targets. |

The instance calls `ctx.emit('selectionchange', state)` whenever what the inspector shows changes.
Useful `ctx` members include `setTitle`, `open(appId, params)`, `openNode`, `openURL`, `reveal(nodeId)`
(Show in Files), `sheet`, `prompt`, `confirm`, `close` and `refresh`.

### Shared hooks every app implements

System features rely on these optional instance methods. Implement them wherever they make sense:

- **`document()`** returns the vfs node id of the document the window shows, or `null`. It is used
  by Quick Look, the generic Versions section, Show Properties/Copy/Move, Copy Link and window sets.
- **`selectedNodes()`** returns the vfs node ids currently selected in the window, or `[]`. It is used
  by Quick Look (Space), the generic commands in `commands.js` and multi-item drags.
- **`getContextMenu(event)`** returns menu items for what is under the pointer, or `null`. Text
  fields keep the browser's own menu.

## Conventions (summary; CLAUDE.md is the full list)

- **Inspector tiers**: (1) always-open navigation and main actions; (2) the selection and what you
  do with it; (3) `collapsed: true` sections for details and settings.
- **Inspector rebuilds** happen when its *structure* changes (section titles, field ids/types,
  list item labels). Keep these stable while typing, dragging or playing.
- **Menus**: File · Edit · view menus · Go · app menus · Window (added by the panel). Use at most
  5 menus before Window. File starts with `New ‹Thing›` (Alt+N, new window), then `Open in New
  Window`, Rename…, Duplicate, Show in Files, Delete….
- **Opening**: opening an existing thing navigates in place, and Alt opens a new window. A *new*
  document always gets a new window. Another document type opens in its own app.
- **Confirm or undo**: an irreversible action asks with `ctx.confirm` and its label ends in "…".
  A reversible action happens at once and shows `toast(msg, { undo })`.
- **Selection**: lists and grids support click, Mod-click, Shift-click and rubber-band selection,
  drag of the whole selection, a right-click menu, and an "N Selected" inspector section.
- **Shortcuts**: `⌘/Ctrl+W/N/T` are reserved by the browser, so use `Alt`.
- **DOM**: build it with `h()` from `util.js`. Use `icon(name, size)` for UI glyphs and
  `appIcon(app, size)` for apps.
- Shared files (`apps.js`, `appicons.js`, `icons.js`, `index.html`, `shell.css`) take small,
  surgical edits only.

## Adding an app

1. Read a reference app first: `js/apps/files.js` (properties, smart folders, selection, context
   menus), `notes.js`, `draw.js` or `music.js` (app structure).
2. Create `js/apps/<id>.js` exporting the module above, plus `css/<id>.css` if needed.
3. Register it: import it in `js/core/apps.js`, add it to `apps`, and link the CSS in `index.html`.
4. Give it a designed icon: either `iconSpec` on the module or an entry in `js/core/appicons.js`.
5. Store its data as files. Register a folder with `vfs.registerFolder`, register its kinds with
   `vfs.registerKind`, add properties through an extractor, and open a file passed as `params.id`.
   Use a mount for catalogs that aren't the user's files.
6. Implement `document()`, `selectedNodes()` and `getContextMenu(event)`.
7. Check it in the browser (below), in light and dark, including All Windows and the minimized
   Dock thumbnail.

## Checking your work

- `npm install` once (it installs `playwright-core`; Google Chrome is used if installed).
- `npm run check` (`node tools/check.mjs`) opens every registered app in a fresh headless browser
  context. For each app it renders the window, calls `getMenu()`, `getInspector()` and the shared
  hooks, right-clicks the window body, minimizes and restores, opens All Windows, and switches the
  theme. It fails on any console error or page error. It also reports the boot time and warns
  about missing shared hooks. Options:
  - `--app=mail,files` checks only those apps;
  - `--dark` starts in the dark theme;
  - `--shots=dir` saves a screenshot per app;
  - `--json` prints machine-readable output;
  - `--browser=chromium` uses Playwright's bundled Chromium (`npx playwright-core install chromium`);
  - `--jobs=N` sets how many apps are checked in parallel.
- `node tools/shot.mjs out.png [scenario.mjs] [--dark]` takes one screenshot after a custom
  scenario (`export default async (page, logs) => {}`).
- GitLab CI (`.gitlab-ci.yml`) serves the folder and runs the check in the Playwright image, in
  light and dark themes. Keep the image tag in step with `playwright-core` in package-lock.json.

## PWA and offline

`manifest.webmanifest` + `sw.js` make Atelier installable and usable offline after one online visit.
On install the service worker crawls the shell from index.html (HTML, CSS and JS imports, plus
`assets/…` paths) and precaches it. It then serves local files stale-while-revalidate and caches
Google Fonts. It never caches other cross-origin requests. Bump `VERSION` in sw.js to force a full
re-cache.

**During development the service worker is off**: `js/core/pwa.js` skips registration on
localhost / 127.0.0.1, and removes any earlier registration, unless you open
`http://localhost:8000/?sw=1`. That choice is remembered; `?sw=0` turns it off again.
