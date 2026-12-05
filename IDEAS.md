# Ideas — where Atelier could go next

A design notebook rather than a roadmap. Each idea should still respect the rules in CLAUDE.md
(document-centric, no toolbars in windows, everything in the inspector, everything is a document).

## Done

### System
- **Stationery** — `Home/Stationery`; *New* tears off a copy of a template.
- **Generic commands** — Show Properties `Mod+I`, Move `F3`, Copy `F4`, Again `F5`, Delete, Undo on any selected object.
- **Property file system** — built-in, derived and stored properties on every file; a query language; smart folders; mounts; versions; blobs in IndexedDB.
- **File drawers** — Music, Videos, App Store, Applications and Fonts mounted in Home.
- **The desktop as a document** — `Home/Desktop` as icons on the wallpaper, positions remembered.
- **Window sets** — `.atelier` documents in `Home/Window Sets` that restore a layout.
- **Links between anything** — `atelier://file/…` and `atelier://open/…` addresses, Copy Link.
- **Versions in the inspector** — a collapsed Versions section in every inspector that shows a file.
- **Quick Look** — `Space` previews the selection in a floating card.
- **Notifications as documents** — `.notice` files; the desktop inspector is the Notification Centre.
- **Focus mode** — `Ctrl+Alt+F`.
- **Accessibility pass** — `F10` menu bar, `Shift+F10` context menus, `Ctrl+Alt+D/I`, labels, Reduce transparency.
- **Touch & pen** — pinch for All Windows, two-finger edge swipe for the Launcher, long-press menus.
- **Right-click menus and multiple selection** everywhere (rubber band, Mod/Shift-click, "N Selected").
- **One colour palette** for window colours and tags; one colour filter at the bottom-left (desktop + All Windows).
- **IndexedDB storage** for the file system; **installable offline PWA**.

### Apps added
- **Photos** — albums as smart folders; people, places, ratings as properties; import.
- **Sheets** — formulas, formats, CSV.
- **Slides** — readable `.slides` decks, layouts, presenting.
- **Reader** — a reading list as a property; highlights that become notes.
- **Maps** — `.place` documents on a generated map.
- **Tasks** — `.task` files, lists as folders, smart lists.
- **Clock** — alarms and timers as documents; world clock; stopwatch.
- **Weather** — generated forecasts for cities and places.
- **Voice Memos** — microphone recordings as audio files with properties; trimming.
- **Archive Utility** — real ZIPs; Files' *Compress*.
- **Font Book** — fonts as a file drawer with specimen pages.

### Existing apps
- **Files** — column view, batch rename, Trash with Put Back, list columns, smart folders, property sheet inspector.
- **Text Editor** — undoable inspector changes, tables, comments, page breaks, header/footer, PDF export.
- **Preview** — markup and signatures stored beside the file.
- **Draw** — groups, boolean operations, gradients, smart guides, artboards.
- **Mail** — threads, smart mailboxes, rules (`Rules.txt`), snooze, mail merge, multi-select.
- **Messages** — reactions, replies to a bubble, voice notes, shared albums.
- **Calendar** — repeats, alerts, travel time, invitations with replies, year view, tasks.
- **Contacts** — smart groups, merging duplicates, recent interactions.
- **Music** — library as a mount, lyrics, radio, shareable links, mini player.
- **Watch** — chapters, offline `.reel` downloads, mini player.
- **Companion** — intents per module, find/set by properties, plans as checklists, routines as documents, acts on the selection.
- **Terminal** — pipes, redirection, `.sh` scripts, `query` / `props` / `setprop`.
- **App Store** — reviews, screenshots, wish list, Notify Me, mounted as a folder.

### Engineering
- `npm run check` boots every app and fails on console errors; GitLab CI runs it in light and dark.
- `brain.js` split into intent modules; file-backed personal-data layers in `js/apps/lib/`.

## Still open

### Known gaps
- **Drag to reorder in inspector lists** (Up Next, slide lists, playlists shown in the inspector).
- **PDF highlights** in Reader and Preview text selection on PDFs (the built-in viewer owns the page).
- **Rubber-band selection in Messages** (bubbles select with Mod/Shift-click only).
- **Drag files out of an archive** in Archive Utility (extract first today).
- **Group rotation in Draw** (rotate a group as one object).
- **Quick Look** for every kind (some show only an icon).
- **General import/export** of files to and from the real disk.

### Next ideas
- **Multiple desktops** filtered by window colour — the colour already acts like a project tag.
- **Spatial memory for windows** — a window set per smart folder or per colour, reopened with it.
- **Property-driven views** — any folder can show itself as a table of chosen properties, a board grouped by a property (`status:`), or a timeline by date.
- **Relations between documents** — a property whose value is another document (`project: Project X.doc`), browsable both ways, so a task, its mails and its files link up without folders.
- **Shared documents** — a fake collaborator editing a `.doc` or `.sheet` alongside you, with presence in the title bar and changes in Versions.
- **Stationery for everything** — every app's `New` offers the matching templates (an event template, a task checklist, a contact card), and any document can be marked "use as stationery".
- **Companion that explains** — "why is this here?" on any file: which rule, routine or smart folder put it there.
- **Undo history as a document** — the generic Undo stack shown and replayable, across apps.
- **Pen input** in Draw and Notes, with handwriting kept as a drawing inside the note.
