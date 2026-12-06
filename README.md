# Atelier — a document-oriented desktop GUI prototype

A browser-simulated desktop. **Document-centric**: every page, folder, conversation, album, task or
video is its own window — **no tabs**, and **no toolbars inside windows**. Windows show content;
every command lives in one system-wide **inspector** on the left panel, whose content follows the
active window and its selection. Underneath is a **property file system** in the spirit of the
Xerox Star: everything is a document, every document has properties, anything can be found by a
query, and the Star's generic keys (Show Properties, Move, Copy, Again) work on any object.

On start the desktop shows a single window: the welcome document (`Home/Desktop/Atelier.pdf`,
opened in Preview), which explains the idea, its history from the Xerox Star through the Lisa and
NeXTSTEP, and the interface. Turn it off in Settings → Startup.

**Try it online:** https://akurczyk.github.io/atelier/ · made by [akurczyk](https://github.com/akurczyk)
([LinkedIn](https://www.linkedin.com/in/akurczyk)). The desktop picture “Tiger” is by
[Basic Apple Guy](https://www.basicappleguy.com), used with his permission. *About Atelier*
(the Desktop menu, or right-click the desktop) has the credits.

## Everything is a document

Personal data are ordinary, human-readable files you can browse in Files, `cat` in the Terminal,
drag, tag, rename, search and delete. The apps are the best way to open them:

| In Home | Documents |
|---|---|
| `Contacts` | one vCard (`.vcf`) per person; `Groups/` holds smart groups (saved queries) |
| `Calendar/<calendar>` | one iCalendar event (`.ics`) each, repeats (RRULE), alerts and invitees included |
| `Mail/<mailbox>` | one message (`.eml`) each; smart mailboxes (Flagged); `Rules.txt` |
| `Messages` | one transcript (`.chat`) per conversation; voice notes in `Attachments/` |
| `Tasks` | one `.task` per to-do; a list is a folder; Today, Upcoming, Flagged, Done are smart folders |
| `Places` | one `.place` per pin (Maps, Weather) |
| `Clock` | alarms (`.alarm`) and timers (`.timer`); they keep running with no Clock window open |
| `Voice Memos` | recordings, with duration and place |
| `Notes` | plain-text notes |
| `Companion` | chats (`.companion`); `Routines/` holds scheduled routines, also documents |
| `Notifications` | every notification is a `.notice`; the desktop inspector is the Notification Centre |
| `Window Sets` | windows that belong together (`.atelier`); opening one restores the layout |
| `Desktop` | the icons on the wallpaper |
| `Smart Folders` | saved queries: Red Tagged, Unread Mail, Pictures of Lisbon, This Week, Reading List… |
| `Pictures` | pictures; `Albums/` are smart folders over the `album` property (Photos) |
| `Documents`, `Stationery`, `Bookmarks` | `.doc`, `.sheet`, `.slides`, `.csv`, `.pdf`, `.zip`…; templates; `.url` links |

Apps that show catalogues rather than your files **mount** them as virtual folders, like the
Star's file drawers: `Home/Music` (liked songs, playlists, artists, albums), `Home/Videos`,
`Home/App Store` (categories, wish list), `Home/Applications` and `Home/Fonts`. They are browsed,
searched and dragged like folders; opening an object opens it in its app.

## Properties & search

Every file has **properties**: built-in (`name kind size created modified path tags`), derived
from its content by per-kind extractors (a mail's `from`, a photo's `width`, a task's `due`), and
stored by you (`album`, `rating`, `people`, `place`, anything). **Show Properties** (`Mod+I`) opens
a property sheet for any object; Files' inspector is one too.

One **query language** works in Files' search, the Launcher, Mail, Contacts, Photos, Maps, the
Terminal (`query`) and Companion:

| Query | Finds |
|---|---|
| `lisbon tram` · `"a phrase"` | free words in names, text and property values |
| `kind:image album:Lisbon` | pictures in the Lisbon album |
| `kind:mail is:unread from:maya` | unread mail from Maya |
| `kind:task due:today -done:yes` | today's open tasks |
| `rating>3` · `size<10k` · `modified:week` | comparisons and date words |
| `tag:red OR tag:blue` · `album:Lisbon\|Porto` | alternatives |
| `in:Pictures -album:Lisbon` | inside a folder; negation |

A **smart folder** is a saved query whose contents are live; dropping a file on one sets the
properties the query asks for. Documents keep **versions** (a collapsed *Versions* section in every
inspector restores them). The API is in `docs/vfs-api.md`.

## Inspector tiers

Every inspector is ordered in three tiers:

1. **Always open, at the top** — moving around and the main actions (the browser's address bar and
   back/forward, the folder path in Files, Music's Now Playing, the Watch player…).
2. **Open** — the selection and what you do with it, lists you return to.
3. **Collapsed disclosure sections (▸)** — details and settings needed now and then; each app
   remembers which ones you opened.

## Running it

```sh
cd document_oriented_gui
python3 tools/serve.py 8000    # static server with caching disabled → http://localhost:8000
# (plain `python3 -m http.server` works too, but the browser may keep stale JS until a hard reload)
```

Vanilla ES modules + CSS, no build step. Opening `index.html` from disk (`file://`) does not work —
browsers block modules there (the page shows an explanation). The file system (nodes, versions,
blobs) is stored in IndexedDB, settings and small app stores in `localStorage`; window layout is
not kept. Settings → Storage → *Reset Everything* starts fresh.

## The screen

| Where | What |
|---|---|
| **Left panel** (top-left, as tall as its content) | The active window's app icon, title, app name and **window colour chip**; the app's menus + **Window**; quick-action buttons; the inspector. Click the desktop for the Desktop inspector (selection, open windows, Notifications, desktop picture) |
| **Desktop** | `Home/Desktop` as icons on the wallpaper, at the positions you leave them; select, rubber-band, drag onto windows and the Dock, open, drop files there |
| **Colour filter** (bottom-left) | One circle per window colour in use. Select colours (any combination, incl. "no colour") to show only those windows — the others fade on the desktop and leave the grid in All Windows |
| **Dock** (right edge, vertically centred) | Launcher and All Windows buttons │ pinned apps │ running apps that aren't pinned │ minimized windows |
| **Hot corners** | Bottom-left → **Launcher**; bottom-right → **All Windows** (delay in Settings → Hot Corners) |
| **Launcher** | Empty query: every app, A–Z (arrow keys move). Typing: apps, windows, files (queries too), settings, web (Wikipedia search or URL) and a calculator (`12*(3+4)`) |
| **All Windows** | The real windows zoom out into a grid, narrowed by the colour filter. Click a window to go there; `Esc` or the background closes |

**Objects everywhere.** Every selectable thing has a **right-click menu** (`Shift+F10` from the
keyboard), and every list or grid supports **multiple selection**: Mod-click, Shift-click, or a
rectangle dragged on empty space; the inspector then shows an "N Selected" section. **Quick Look**
(`Space`) previews the selection in a floating card.

**Generic commands**, after the Star's keys, act on whatever is selected in any window or on the
desktop: **Show Properties** `Mod+I`, **Move** `F3` and **Copy** `F4` (then click the destination:
a folder, a Files window, a Dock app or any window), **Again** `F5`, Delete `Mod+⌫` (to the Trash,
with Put Back) and Undo `Mod+Z`.

**Dragging objects** (files, pictures, links, text, tasks, places — one or several): drop on a
window or a folder, or push into a corner while dragging — bottom-right spring-loads All Windows
(hover a window ~600 ms to switch), bottom-left opens the Launcher in *drop mode*. Every object
also has an `atelier://` address (Copy Link) that opens it back in place.

**Focus mode** (`Ctrl+Alt+F`) dims everything but the active window and slides the panel and Dock
away. **Keyboard access**: `F10` menu bar, `Shift+F10` context menu, `Ctrl+Alt+D` Dock,
`Ctrl+Alt+I` inspector, labelled controls for screen readers. **Touch**: pinch for All Windows,
two-finger swipe from the left edge for the Launcher, long-press for the context menu.
Settings has *Reduce transparency*; animations respect `prefers-reduced-motion`.

## Windows

- **Traffic lights** on the left of the title bar: close, minimize into the Dock (the window flies
  into its tile), zoom (fill the work area / back). Double-click the title bar to zoom too.
- **Window colours**: one palette shared with colour tags, in rainbow order — red, orange, yellow,
  green, teal, blue, purple, pink, graphite — or none. Set from the panel's colour chip, by
  right-clicking the title bar, or Window → Window Color. The colour shows on the window, its Dock
  tile, previews and the colour filter.
- **Snapping**: drag to the left/right edge (half), a corner (quarter) or the top edge (maximize);
  edges are magnetic to other windows. Dragging a snapped window tears it off at its old size.
  `Ctrl+Alt+←/→/↑/↓` from the keyboard.
- **Open in place vs. new window**: opening an existing thing navigates the same window (`Mod+[` /
  `Mod+]` go back and forward); **Alt** opens a new window instead. New documents (a message,
  conversation, note, task, chat, drawing) always get their own window; a document of another kind
  opens in its app.
- **Window sets**: *Save Window Set…* (Window menu, the desktop's right-click menu, or + in the desktop's Window Sets section) keeps the open windows as a
  document in `Home/Window Sets`; opening it restores them.

## Dock

- Default pins: **Files, Web Browser, Mail, Messages, Notes, Music, Companion**. Every other app is
  in the Launcher (and in `Home/Applications`). Pins are saved (`dock.pins.v2`).
- Click an app: focus its frontmost window (restore it if minimized); if it is already active or
  nothing is open, open a new window. A dot marks running apps; hover for previews of its windows.
- **Pin**: drag an app from the Launcher grid, `Home/Applications` or a running app's tile into the
  Dock, or right-click → *Keep in Dock*. **Reorder**: drag within the Dock. **Unpin**: drag it out
  or right-click → *Remove from Dock*.
- Minimized windows sit as thumbnail tiles at the bottom; click to restore.

## Apps

29 apps. App icons are drawn in code (`js/core/appicons.js` or the app's `iconSpec`): a squircle
tile in one colour per app with a flat white glyph.

**Documents and files**

- **Files** — folders, smart folders and file drawers, browsed the same way: icons, list (with
  columns) or column view (`Alt+1/2/3`). The inspector is a property sheet: Location (path, search
  by name, content or query), the smart folder's query, Selection, Properties, Tags, Stationery,
  Versions. Rubber-band selection, batch rename, *Compress* to `.zip`, a Trash with *Put Back*.
- **Text Editor** — a page of paper (or full-bleed text for `.txt`): paragraph styles, fonts,
  lists, tables, comments in the margin, page breaks, header and footer, find & replace, word goal,
  export to PDF; inspector changes are undoable.
- **Sheets** — one spreadsheet per `.sheet` document (CSV with a small header); formulas (`SUM`,
  `AVERAGE`, `IF`…), number formats, fills, sorting, freeze; plain `.csv` opens and saves as CSV.
- **Slides** — a presentation is one readable `.slides` text file; type on the slide, layouts and
  themes in the inspector, present full screen.
- **Preview** (`viewer`) — PDFs and pictures: pages, zoom, contents; slideshow and adjustments for
  pictures; **markup** (pen, highlighter, arrows, rectangles, text) and **signatures** stored beside the file.
- **Photos** — every picture in Home is a photo. Albums are smart folders in `Pictures/Albums`
  (plain or smart: `rating>=4 place:Lisbon`); people, places, likes, ratings and captions are file
  properties. Library, Favourites, People, Places; Import.
- **Draw** — vector drawings; the window is only the desk with its artboards. Shapes, pen, text,
  solid and gradient fills, groups, boolean operations (union, subtract, intersect, exclude), smart
  guides, several artboards, layers. Saved as `.svg` that stays editable; export PNG/SVG.
- **Notes** — each note a window of full-bleed text in `Home/Notes`; pinning, colour tags, lists
  that continue on Enter.
- **Reader** — a reading list made of a property (`toread: yes`, the *Reading List* smart folder):
  links, documents and PDFs in a calm reading layout; selected text becomes a highlight or a note.
- **Archive Utility** — real `.zip` files: drop files on an empty window to pack them, open an
  archive to see and extract its contents, drop files on an open archive to add them.
- **Font Book** — the fonts as a read-only file drawer (`Home/Fonts`), collections as queries;
  specimen pages with a size ramp, your own sample text and a character map.

**People, time and places**

- **Mail** — a mailbox is a window, every message a document. Threads (View → Group by
  Conversation), smart mailboxes, rules (`Rules.txt`), snooze, mail merge from Contacts,
  multi-select and drag onto mailboxes. A new message is its own window; *Get Mail* delivers
  sample mail; new mail is a notification.
- **Messages** — an overview of conversations, each opening in place; a new conversation is a new
  window. Reactions, replies to one bubble, voice notes, shared photo albums; canned replies with
  "typing…".
- **Contacts** — a contact is a card window (Mail, Message, Call). Smart groups (saved queries over
  contact properties, *Save as Smart Group…*), merging duplicates, recent interactions (mails,
  messages, events with that person), multi-select.
- **Calendar** — day, week, month and year. Drag to create, move and resize; repeating events
  ("This Event / All Events"), alerts, travel time, invitations whose replies arrive in Mail, tasks
  with due dates; birthdays from Contacts.
- **Tasks** — to-dos as `.task` files; lists are folders, Today/Upcoming/Flagged/Done smart
  folders. Check off, edit inline, drag to reorder or onto another list.
- **Clock** — world clock, alarms, timers and a stopwatch; alarms and timers are documents in
  `Home/Clock`, timers keep running without a Clock window.
- **Maps** — places are `.place` documents, pins on a generated map; photos and events at a place
  show around its pin; drag a pin out as its file.
- **Weather** — invented, deterministic forecasts for your cities and for the places in your files,
  under a sky drawn for the time of day.
- **Voice Memos** — record with the microphone (if allowed), trim, rename; recordings are audio
  files with duration and place.

**Listening, watching and the system**

- **Music** — a made-up catalogue, synthesised live, plus your library, mounted as `Home/Music`.
  One page at a time with back/forward; Now Playing and Browse on top of the inspector; lyrics,
  radio, shareable song links, a mini player, Up Next, equalizer.
- **Watch** (`video`) — generated channels and videos; your library as `Home/Videos`; chapters,
  offline downloads (`.reel` files), Pop Out mini player.
- **Companion** (`assistant`) — a local, rule-based assistant (`lib/brain.js` + `lib/intents/`, no
  network, no model) that acts through the real system: windows, events, mail, messages, notes,
  tasks, timers, music, search and setting properties (`find photos rated 5 in Lisbon`, `tag them
  red`), acting on the selection. Multi-step requests show as a plan checklist first; steps show
  as chips with Undo; scheduled **routines** are documents. English and some Polish.
- **Web Browser** — one page per window, in an iframe; bookmarks are `.url` files in
  `Home/Bookmarks`; history, recently closed windows.
- **Terminal** — a mock shell over the file system: `ls cd cat open find grep wc tree…`, pipes
  (`ls | grep doc | wc -l`), redirection (`>`, `>>`), variables, `.sh` scripts, and `query`,
  `props`, `setprop` for properties.
- **About Atelier** (`about`) — what Atelier is, who made it, credits and links.
- **Calculator** — a small floating window; history, memory, unit conversion, functions.
- **Settings** — Appearance (theme, accent, text size, animations, reduce transparency), Wallpaper
  (Tiger by [Basic Apple Guy](https://www.basicappleguy.com) and generated pictures, all with light and dark variants, or a solid colour), Layout &
  Material, Hot Corners, Startup, Storage.
- **App Store** (`store`) — a catalogue of **fictional** apps that can't be installed: Today,
  Categories, Top Charts, app pages, a Wish List, *Notify Me When Available*; mounted as
  `Home/App Store`.

## Keyboard shortcuts

`Mod` = `⌘` on macOS, `Ctrl` elsewhere. Every menu item shows its shortcut; these are the common ones.

| Where | Shortcut | Action |
|---|---|---|
| Any window | `Alt`+click | Open in a new window instead of in place |
| | `Alt+N` · `Alt+W` · `Alt+M` | New window/document · close · minimize |
| | `Ctrl+Alt+←/→` · `Ctrl+Alt+↑/↓` | Snap left/right · maximize/restore |
| | `Mod+[` · `Mod+]` · `Esc` | Back · forward · back to the list |
| Any object | `Mod+I` | Show Properties (in text fields the app's own shortcut, e.g. italic, wins) |
| | `F3` / `Alt+Shift+M` · `F4` / `Alt+Shift+C` | Move · Copy, then click the destination |
| | `F5` / `Mod+Y` | Again |
| | `Space` | Quick Look |
| | `Mod+⌫` · `Mod+Z` | Delete (to the Trash) · undo |
| Getting around | `F10` · `Shift+F10` (or the Menu key) | Menu bar · context menu of the focused object |
| | `Ctrl+Alt+D` · `Ctrl+Alt+I` | Focus the Dock · the inspector |
| | `Ctrl+Alt+F` | Focus mode |
| Launcher, overlays | `↑` `↓` `Enter` · `Esc` | Navigate, open · close, cancel a drag |
| Files | `Enter` / `Alt+Enter`, `Mod+O` | Open (here / new window) |
| | `F2`, `Mod+A`, `Mod+↑` | Rename, select all, enclosing folder |
| | `Alt+Shift+N`, `Alt+1`/`2`/`3` | New folder, icons/list/columns |
| Text Editor | `Mod+B/I/U`, `Mod+S`, `Mod+K` | Bold/italic/underline, save, link |
| | `Mod+Alt+1…6`, `Alt+F`, `Alt+G` | Paragraph styles, find, find next |
| Web Browser | `Mod+L`, `Alt+R`, `Mod+D`, `Alt+Shift+T` | Address, reload, bookmark, reopen closed window |
| Mail | `Mod+Enter`, `Mod+S` (composing) | Send, save draft |
| | `Alt+R`, `Alt+Shift+R`, `Alt+Shift+F` | Reply, reply all, forward |
| Calendar | `Alt+1/2/3/4`, `T` | Day/week/month/year, today |
| Tasks | `Enter`, `Space` | Edit the title, mark as done |
| Music | `Alt+P` or `Space`, `Alt+.`/`Alt+,`, `Alt+L` | Play/pause, next/previous, like |
| Watch | on a video `Space`/`K`, `J`/`L`, `←`/`→`, `M`, `C` | Play, ±10 s, ±5 s, mute, captions |
| Messages, Companion | `Enter`, `Esc` | Send, back to all conversations / stop answering |

`⌘/Ctrl+W/N/T` are reserved by the host browser, which is why window commands use `Alt`.

## App API

`js/core/apps.js` registers apps; `docs/architecture.md` explains the layers and the app API in
full. In short, a module exports `{ id, name, icon, description?, keywords?, defaultSize?,
iconSpec?, create() }`, and the instance implements `mount(container, params, ctx)`, `getMenu()`,
`getInspector(selection)` (a declarative description rendered by `js/core/inspector.js`),
`serialize()`, optionally `focus`, `unmount`, `acceptsDrop`, `onDrop`, and the shared hooks
`document()` (the file the window shows), `selectedNodes()` (the selected files) and
`getContextMenu(event)`. It calls `ctx.emit('selectionchange', sel)` when its selection changes.
Data are files: apps register folders (`vfs.registerFolder`), kinds (`vfs.registerKind`),
extractors and mounts — see `docs/vfs-api.md`.

## Known limitations

- **Fake data everywhere**: all people, mail, messages, events, music and videos are fictional and
  local. Nothing is sent; Mail/Messages replies are canned; invitations "answer" by themselves;
  Companion is pattern matching, not AI, and misunderstands anything off its patterns.
- Music is synthesised live with Web Audio; Watch videos are procedural canvas scenes. Nothing is
  streamed. Maps and Weather are generated, not real.
- Windows are **not restored after a reload** (by design; use window sets). There is one desktop:
  no multiple desktops or spaces yet.
- Storage is the browser's (IndexedDB + `localStorage`); clearing site data erases everything.
  Import exists only in Photos; exporting to disk only in Draw (PNG/SVG) and the Editor (PDF).
- **iframe limits**: many big sites refuse to be framed; the browser shows a fallback for a known
  list, others render blank. Clicking into an iframe focuses its window only on the first click.
- Preview shows PDFs with the browser's built-in viewer; once you click inside the page, that viewer
  has the keyboard, and Preview can't follow your scrolling. Reader can't highlight inside PDFs.
- The editor uses `contenteditable` + `execCommand`; paste is plain text.
- Known gaps: items in inspector lists can't be reordered by dragging; no rubber-band selection of bubbles in Messages; files can't be dragged out of an
  open archive; Draw can't rotate a group as a whole; Quick Look shows only an icon for some kinds.
- Dock and minimized-window thumbnails are static DOM clones (iframes show a placeholder).
- Tested in Chrome; Safari and Firefox should work but get less testing.

## Offline / install (PWA)

Atelier ships a web app manifest and a service worker (`sw.js`), so it can be installed and works
offline after one online visit. During development the service worker stays off: on `localhost` /
`127.0.0.1` it is not registered (and any earlier registration is removed) unless you open
`http://localhost:8000/?sw=1`; that choice is remembered and `?sw=0` turns it off again. On any other
host it is always on. Bump `VERSION` in `sw.js` to force a full re-cache after a deploy.

## Checks

`npm run check` (`tools/check.mjs`) boots Atelier, opens every app in a fresh browser context, calls
its menu, inspector and hooks, right-clicks it, minimizes, opens All Windows, switches the theme and
reports console errors per app (`--app=a,b`, `--dark`, `--shots=dir`, `--json`). GitLab CI runs it
(`.gitlab-ci.yml`). `docs/architecture.md` explains the module layers for contributors.

## Licence

Atelier is free software under the GNU General Public License, version 3 or later (`LICENSE`).
The default desktop picture “Tiger” is by [Basic Apple Guy](https://www.basicappleguy.com) and
used with permission — it is not covered by the GPL. The line icons derive from Lucide (ISC), the
map outlines from Natural Earth (public domain); see `NOTICE.md`. `IDEAS.md` collects ideas for where to take it next. The welcome PDF is built by
`node tools/makedoc.mjs` from `tools/doc/`.
