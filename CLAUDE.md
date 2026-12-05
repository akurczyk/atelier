# CLAUDE.md — Atelier (document-oriented GUI prototype)

A browser-simulated desktop OS used as a **design experiment**: what it feels like to work in a
document-oriented interface. Interactions must feel smooth and polished; the apps behind them can be
simplified and all their data is fake. See README.md for the user-facing tour.

## Run & check

- Serve: `python3 tools/serve.py 8000` (no-cache static server) → http://localhost:8000.
  `file://` does not work (ES modules are blocked; the page shows an explanation).
- Vanilla ES modules + CSS. **No build step, no frameworks, no npm runtime deps.**
  `package.json` only holds the dev tool `playwright-core`.
- Browser check after every change: `npm install` once, then
  `node tools/shot.mjs out.png [scenario.mjs] [--dark]`. It opens Chrome at 1440×900, runs the
  scenario (`export default async (page, logs) => {}`), screenshots, and prints console errors.
  Look at the screenshot (Read tool). Target: **zero console errors**, light and dark theme.
  Useful in scenarios:
  - `await page.evaluate(async () => (await import('/js/core/wm.js')).wm.open('mail', {}))`
  - `(await import('/js/core/settings.js')).settings.set('theme', 'dark')`
  - Dock buttons: `#dock .dock-sys[aria-label="Launcher"]`, `[aria-label="All Windows"]`.
- Each Playwright context starts with empty localStorage, so you get fresh seed data. On start
  the desktop shows one window: the welcome document `Home/Documents/Atelier.pdf` in Preview
  (Settings → Startup). In scenarios close it with `wm.list().forEach(w => wm.close(w.id))`, or
  preset `localStorage['atelier.v1.settings'] = '{"welcomeAtStartup":false}'` via addInitScript.
- The welcome PDF is generated: `node tools/makedoc.mjs [--no-shots]` (sources in `tools/doc/`).

## Design rules (keep them)

1. **Document-centric.** Every document, folder, page, conversation, album or video is its own
   window. No tabs.
2. **No toolbars, address bars or side panes inside windows.** A window shows only its content.
   Every tool lives in the **inspector** in the left panel.
3. **Inspector tiers**, ordered by frequency of use:
   - (1) always-open sections at the top: navigation and the main actions;
   - (2) open sections: the selection and what you do with it;
   - (3) `collapsed: true` disclosure sections for details and settings, kept out of the way.
4. **Opening rules.**
   - Opening an existing thing (folder, link, conversation, album…) navigates **in the current
     window**; Alt opens a new one.
   - Creating a **new** document (new email, conversation, playlist, chat…) opens a **new window**.
   - A document of another type opens in its own app.
5. **Windows.**
   - Rounded, no frame. Only the **title bar** carries the window color: grey by default, or the
     user's color set from the color chip next to the app name in the panel (or by right-clicking
     the title bar).
   - Window colours and colour tags share ONE palette in rainbow order (`js/core/colors.js`:
     red, orange, yellow, green, teal, blue, purple, pink, graphite). No custom colours.
   - macOS-style traffic lights on the left; the title is centred.
   - Minimize flies the window into the Dock.
6. **Dock** (right edge, vertically centred, only as tall as its content):
   - Order: Launcher, All Windows, pinned apps, running unpinned apps, minimized windows.
   - The default pins are a small curated set (`js/core/pins.js`). Pins are added and removed by
     dragging, including from the Launcher grid while the Launcher is open.
7. **Visual style.**
   - Light, translucent materials and soft shadows; no skeuomorphism.
   - App icons are flat, colourful rounded tiles (`js/core/appicons.js`), not glossy "candy".
   - UI icons are clean line icons.
   - All colours, radii, gaps and timings are CSS variables in `css/tokens.css`. Respect
     `prefers-reduced-motion`.
8. No clock or menu-bar extras: Atelier runs in a browser tab, and the host shows the time.
9. **Everything is a document** (the Xerox Star idea). Personal data live as ordinary files in
   the virtual file system, readable as text: contacts `Home/Contacts/*.vcf`, events
   `Home/Calendar/<calendar>/*.ics`, mail `Home/Mail/<mailbox>/*.eml`, conversations
   `Home/Messages/*.chat`, bookmarks `Home/Bookmarks/*.url`, templates `Home/Stationery`.
   Apps register their folder with `vfs.registerFolder` and open a file passed as `params.id`.
   Fake streaming catalogs (Music, Watch, App Store) are the exception.

## App conventions (every app follows these)

1. **Menus**, in this order: `File` · `Edit` · view-type menus (`View`, `Format`, `Insert`…) · `Go` ·
   app-specific menus · `Window` (added by the panel). At most 5 menus before Window, so the menu
   bar fits on one line. The first menu is always **File** and holds, as they apply:
   `New ‹Thing›` (Alt+N, opens a new window; apps with nothing to create: `New Window`),
   `Open in New Window`, ─, `Rename…`, `Duplicate`, `Show in Files`, ─, `Delete…`.
2. **"New" appears once on screen**: the `+` action on the inspector's first section header, with
   the tooltip `New ‹thing› (Alt+N)`. No extra "New" button in the same section, no pin for it.
3. **Quick-action pins** (`pin: true`) only for commands that have no control in the inspector
   (e.g. Get Mail, Undo/Redo, Copy Result). At most 3.
4. **Show in Files** in every app whose documents are files: the File menu and the collapsed
   Info/Manage section, always that label and the `folder` icon, via `ctx.reveal(nodeId)` (opens
   the folder with the file selected).
5. **Opening**: click/double-click opens in place; Alt opens a new window; apps that navigate in
   place have `Open in New Window` in File and the note "Alt-click opens in a new window." in their
   navigation section. Back/Forward are `Mod+[` / `Mod+]` in every app with history; Esc goes back
   to the list.
6. **Confirmations**: what can't be undone asks with a sheet (`ctx.confirm`) and its command ends
   in "…" (Delete…, Empty Trash…, Clear History…). What can be undone happens at once and shows
   `toast(msg, { undo })` (from util.js) with an Undo button; no "…".
7. **Naming**: Title Case for menu items, section titles and button labels; sentence case for
   field labels and notes. Search placeholders read "Search ‹things›". Use the same label for the
   same action everywhere (`Open in Browser Tab`, `Show in Files`, `Delete…`).
8. **Delete buttons**: in a selection row, an icon-only danger trash at the end (tooltip
   `Delete…`); in a collapsed Manage section, a labelled `Delete…`.
9. **No duplicates**: a control lives in one inspector section; the window content does not repeat
   the inspector's controls (no button bars in windows) and the inspector does not repeat
   information the window already shows, unless it is the selection's editable form.

10. **Right-click menus everywhere.** Every object you can select offers a context menu at the
    pointer: the app instance implements `getContextMenu(event)` (js/core/contextmenu.js shows it;
    items as in menus), inspector list items take `menu`, shell elements use `contextMenu(el, fn)`.
    Context menus are the one place where commands MAY repeat the inspector and the menus.
    Text fields keep the browser's menu.
11. **Multiple selection.** Wherever a window shows a list or grid of objects: click selects,
    Mod-click toggles, Shift-click extends, dragging on empty space draws a selection rectangle
    (and never selects page text). Inspector lists of objects use `multi: true` +
    `onSelectMany(ids)`. With several items selected the inspector shows an "N Selected" section
    with the actions that apply to all of them (and drag/drop moves them together).

## The file system (read docs/vfs-api.md before touching data)

Files carry **properties** (built-in, derived by per-kind extractors, stored by the user), anything
can be found with a small **query language** (`kind:image album:Lisbon`, `tag:red`, `is:unread`,
`modified:week`), **smart folders** are saved queries, apps **mount** virtual folders of their own
objects (Home/Applications is one), documents keep **versions**, binary files are **blobs**. All of it
is persisted in IndexedDB; `vfs.init()` is async. Apps add file kinds with `vfs.registerKind`. Prefer
expressing app data as files + properties + smart folders over private stores.

## Architecture map

- `index.html` loads the CSS files (tokens, shell, window, inspector, apps, launcher, icons, dock,
  music, video, assistant, preview, store) and `js/main.js`.
- `js/core/`:
  - `wm.js`: windows, focus, snap, minimize, colors. `makeCtx` is the API apps get.
  - `panel.js`: menus, quick actions, inspector host.
  - `inspector.js`: declarative form renderer.
  - `dock.js` + `pins.js`: the Dock and its pin list.
  - `launcher.js`: grid, search list, drop mode.
  - `overview.js`: All Windows, with color and app filters.
  - `hotcorners.js`.
  - `vfs.js` + `samples.js`: virtual file system.
  - `dnd.js` + `payload.js`: drag payloads `file`, `link`, `text` and `app`.
  - `sheet.js`: dialogs that slide down from the title bar.
  - `popover.js`: menus.
  - `settings.js`, `wallpapers.js`, `storage.js` (localStorage prefix `atelier.v1.`).
  - `bus.js`: the event bus.
  - `icons.js`: line icons. `appicons.js`: app icons via `appIcon(app, size)`.
- `js/apps/`: one module per app. Shared stores and engines live in `js/apps/lib/`:
  - `store.js` (small persisted stores), `people.js` + `vcard.js` (contacts), `calstore.js` +
    `ical.js` (calendar), `mailstore.js` + `eml.js` (mail), `chatfile.js` (conversations): the
    personal-data layers over the files;
  - `store-catalog.js`: the App Store's fictional catalog;
  - `synth.js`, `music-catalog.js`, `music-library.js`: the generated music;
  - `reels.js`: the generated videos;
  - `brain.js`: Companion's intent parser.
- **App API**: a module exports `{ id, name, icon, description, keywords, defaultSize?, create() }`.
  The instance implements `mount(el, params, ctx)`, `getMenu()`, `getInspector(selection)`,
  `serialize()`, and optionally `unmount`, `focus`, `acceptsDrop`, `onDrop`. It calls
  `ctx.emit('selectionchange', state)` to refresh the inspector. Register new apps in
  `js/core/apps.js`, and give them a designed icon in `appicons.js`.
- **Inspector rebuilds**: the inspector rebuilds when its *structure* changes (section titles,
  field ids/types, list item labels). Otherwise it only updates values. Keep titles, ids and labels
  **stable** while typing, dragging or playing, or fields lose focus and flicker.
- Menu items: `{ label, icon, shortcut ('Mod+…', 'Alt+…'), action, disabled, checked, pin }`.
  `pin` makes a quick button under the menus; don't duplicate inspector tools there. Global
  shortcuts are matched in `js/main.js`. `⌘/Ctrl+W/N/T` are reserved by the browser, so use `Alt`.

## Working conventions

- Build DOM with `h()` from `js/core/util.js`. Use `icon(name, size)` for UI glyphs and
  `appIcon(app, size)` for apps. Read the existing apps before writing a new one (`editor.js`,
  `draw.js` and `music.js` are good references).
- Prefer small surgical edits. Several files are shared (`apps.js`, `appicons.js`, `icons.js`,
  `index.html`, `shell.css`): re-read them before editing.
- When verifying, also check the All Windows overview and minimized Dock thumbnails. They clone or
  scale real windows, so window CSS changes show up there.
- Known gotchas:
  - Companion reaches into other apps' window instances. Use the public hooks (calendar
    `addEvent`/`removeEvent`, messages `sendText`/`unsend`, mail `send`/`discard({ ask })`) and add
    new ones rather than poking at instance internals.
  - Windows aren't persisted, by design.
  - Many websites refuse to be shown in iframes.
- For large or multi-part changes, split the work by clearly separated file ownership.
