# Atelier — a document-oriented desktop GUI prototype

A browser-simulated desktop. **Document-centric**: every page, folder, conversation, song list or
video is its own window — **no tabs**, and **no toolbars inside windows**. Windows show content;
every command lives in one system-wide **inspector** on the left panel, whose content follows the
active window and its selection. On start the desktop shows a single window: the welcome
document (`Home/Documents/Atelier.pdf`, opened in Preview), which explains the idea, its history
from the Xerox Star through the Lisa and NeXTSTEP, and the interface. Turn it off in Settings →
Startup.

**Everything is a document**, as on the Xerox Star: contacts, calendar events, mail, conversations,
bookmarks and stationery are ordinary, human-readable files you can browse in Files, `cat` in the
Terminal, drag, rename and delete:

| Folder | Files |
|---|---|
| `Home/Contacts` | one vCard (`.vcf`) per person |
| `Home/Calendar/<calendar>` | one iCalendar event (`.ics`) per event; a calendar is a folder |
| `Home/Mail/<mailbox>` | one message (`.eml`) per mail; a mailbox is a folder |
| `Home/Messages` | one transcript (`.chat`) per conversation |
| `Home/Companion` | one transcript (`.companion`) per Companion chat |
| `Home/Bookmarks` | the Browser's bookmarks as `.url` links |
| `Home/Stationery` | templates; *New* in Files tears off a copy |

Only the fictional streaming catalogs (Music, Watch, App Store) live outside the file system.

Every inspector is ordered in three tiers:

1. **Always open, at the top** — moving around and the main actions (the browser's address bar and
   back/forward, the folder path in Files, Music's Now Playing, the Watch player…).
2. **Open** — the selection and what you do with it, lists you return to (bookmarks, chats, Up Next…).
3. **Collapsed disclosure sections (▸)** — details and settings needed now and then; each app
   remembers which ones you opened.

## Running it

```sh
cd document_oriented_gui
python3 tools/serve.py 8000    # static server with caching disabled → http://localhost:8000
# (plain `python3 -m http.server` works too, but the browser may keep stale JS until a hard reload)
```

Browser checks (optional): `npm install` once, then `node tools/shot.mjs out.png [scenario.mjs] [--dark]`
opens the running app in Chrome, runs a scenario and prints console errors (see CLAUDE.md).

Vanilla ES modules + CSS, no build step. Opening `index.html` from disk (`file://`) does not work —
browsers block modules there (the page shows an explanation). Settings, files and app data persist
in `localStorage`; window layout does not. Settings → Storage → *Reset Everything* starts fresh.

## The screen

| Where | What |
|---|---|
| **Left panel** (top-left, as tall as its content) | The active window's app icon, title, app name and **window color chip**; the app's commands (a menu bar: the app's menus + **Window**), quick-action buttons, then the inspector. Click the desktop for the Desktop inspector (Open Windows, Desktop Picture, Getting Around) |
| **Dock** (right edge, vertically centred) | Launcher and All Windows buttons │ pinned apps │ running apps that aren't pinned │ minimized windows (see below) |
| **Hot corners** | Push the pointer into the bottom-left corner → **Launcher**; bottom-right → **All Windows** (delay in Settings → Hot Corners) |
| **Launcher** | Empty query: a grid of every app (A–Z by name; arrow keys move). Typing: apps, windows, files, settings, web (Wikipedia search or URL) and a calculator (`12*(3+4)`) |
| **All Windows** | The real windows zoom out into a grid. Filter by window color (circles) and by app (icons), any combination — nothing selected shows everything. Click a window to go there; `Esc` or the background closes |

**Dragging objects** (files, pictures, links, text): drop on a window or a folder, or push into a
corner while dragging — bottom-right spring-loads All Windows (hover a window ~600 ms to switch),
bottom-left opens the Launcher in *drop mode* (type a window name, Enter delivers it there, or open
it in a new window).

## Windows

- **Traffic lights** on the left of the title bar: red close, yellow minimize into the Dock (the
  window flies into its tile), green zoom (fill the work area / back). Double-click the title bar
  to zoom too.
- **Window colors**: nine colors (Blue … Graphite), a color wheel for any custom color, or none.
  Set from the panel's color chip, by right-clicking the title bar, or Window → Window Color…. The
  color shows on the window, its Dock tile, previews and the All Windows filter.
- **Snapping**: drag to the left/right edge (half), a corner (quarter) or the top edge (maximize);
  edges are magnetic to other windows and settle on the gap grid. Dragging a snapped or maximized
  window tears it off at its old size. `Ctrl+Alt+←/→/↑/↓` from the keyboard.
- **Open in place vs. new window**: navigating opens in the same window — folders, mailboxes,
  messages, conversations, notes, contacts, Music and Watch pages, editor links. Hold **Alt** while
  (double-)clicking to get a new window instead. Things that are new documents (a new message,
  conversation, note, chat, drawing) always get their own window; opening a document from Files
  opens it in its app.

## Dock

- Default pins: **Files, Web Browser, Mail, Messages, Notes, Music, Companion**. Every other app is
  in the Launcher. Pins are saved (`dock.pins.v2`).
- Click an app: focus its frontmost window (restore it if minimized); if it is already active or
  nothing is open, open a new window. A dot marks running apps; hover for previews of its windows.
- **Pin**: drag an app from the Launcher grid (or a running app's tile) into the Dock — a gap opens
  where it will land — or right-click → *Keep in Dock*. **Reorder**: drag within the Dock.
  **Unpin**: drag it out of the Dock (it vanishes in a puff) or right-click → *Remove from Dock*.
  The right-click menu also lists the app's windows and *New Window*.
- Minimized windows sit as thumbnail tiles at the bottom; click to restore.

## Apps

App icons are drawn in code (`js/core/appicons.js`): a squircle tile in one colour per app with a
flat white glyph, used in the Dock, Launcher, panel, title bars and filters.

**Files** — the window shows the folder (icons or list). Inspector: **Location** (path, enclosing
folder, view, search names & contents incl. subfolders), **Selection** (preview, name, Open, Delete);
collapsed Info, Tags, Stationery (templates from Home/Stationery; + in Location makes a blank document), Sort. `F2` renames in place.

**Text Editor** — a page of paper (or full-bleed text for `.txt`). Inspector: Paragraph Style, Font
(family, size, B/I/U/S, color), Alignment & Lists; collapsed Spacing, Outline (jump to headings),
Find & Replace (highlighted matches), Word Goal (progress bar), Document (page width, stats).
`⌘/Ctrl`-click follows a link.

**Web Browser** — one page per window, in an iframe. Inspector: **Address** (back/forward/reload/
home/bookmark, URL field with a grip to drag the link), Bookmarks; collapsed History, Recently
Closed (reopens a window with its back history), Page Info, Text Size.

**Preview** (`viewer`) — pictures and PDF documents. For a PDF: Document (pages, zoom, fit,
Contents from the PDF's bookmarks), Share (drag the file, open in a browser tab, show in Files,
mail it); collapsed Info. For a picture: Browse (previous/next, slideshow, zoom), Rotate; collapsed
Slideshow, Adjust (brightness, contrast, saturation, hue — saved with the file), Info.

**App Store** (`store`) — a catalog of fictional apps: Today, Categories, Top Charts, app pages
with screenshots, reviews and version history. Nothing can be installed: *Get* explains that and
adds the app to your Wish List. Drag an app onto Mail, Messages or Notes as a link.

**Draw** — a vector editor; the window is only the artboard. Tools: select, rectangle, ellipse,
line, star/polygon, pen, text (`V R O L S P T`). Inspector: tools, then New Shapes style or the
selection's style (fill & stroke with no-color and a color wheel, width, opacity, radius), text,
Arrange (z-order, align); collapsed Position & Size, Layers, Canvas. Drawings autosave to Pictures
as `.svg` and reopen in Draw; Export PNG/SVG.

**Terminal** — a mock shell over the virtual FS: `ls cd pwd cat open mkdir touch rm mv cp find grep
wc tree note cal theme echo calc history clear…`; `open` opens files, URLs and apps. Inspector:
Session, Commands; collapsed More Commands, Appearance.

**Calculator** — a small floating window. Inspector: History; collapsed Memory (M+ M− MR MC),
Convert (length, weight, volume, temperature, data, time), Angles, Functions.

**Settings** — Appearance (theme, accent, text size, animations), Wallpaper (built-ins incl. the
default Tiger photo, or a solid color), Layout & Material (gap, panel opacity, screen corner
radius), Hot Corners, Storage. The inspector jumps between sections.

**Mail** — a mailbox is a window, every message a document. Double-click reads a message in place
(`↑` `↓` step, `Esc` back); a new message is its own window. Inspector: **Mailboxes** (search,
All/Unread/Flagged/attachments, unread counts), **Message** (Reply, Reply All, Forward, Archive,
Flag, Unread, Junk, Delete, Move to); collapsed Sender & Recipients and Account (signature, preview
lines, simulated replies, new mailbox, empty trash). Composing: Send/Save Draft/Discard, Add
Recipients (click → To, Alt-click → Cc), Attachments, Options. Drop files on a message to attach
them. *Get Mail* delivers sample mail.

**Messages** — the app opens on an overview: pinned conversations as avatar tiles, then every
conversation with its last line and unread count; click one to read it in place. A conversation is
only bubbles and the line you type into. Inspector (overview): Messages (search, All/Unread/Groups,
New Conversation), People. Inspector (conversation): Conversations, Participants, Shared (files and
links dropped into the chat); collapsed Conversation Settings (group name, pin, mute, bubble color,
text size, delete). Collapsed Preferences everywhere (read receipts, typing, Enter sends). A new
conversation opens a new window where you pick one or several people. The other side shows
“typing…” and answers with canned replies.

**Calendar** — the window is the calendar (Day, Week, Month). Drag in the grid to create an event,
drag events to move, drag the bottom edge to resize. Inspector: Navigate (mini month, Today, view),
the selected **Event** (title, all-day, date, start/end, calendar, location, notes, duplicate,
invite, delete) — or **Day** and **Upcoming**; collapsed Calendars and View Options. Birthdays come
from Contacts.

**Notes** — each note is a window of full-bleed text; the first line is its title. Notes are `.txt`
files in Home/Notes. Inspector: Notes (search, list, pinned first), This Note (pin, color tag,
duplicate, email, delete); collapsed Info, Appearance (font, size, tint the window). Lists continue
on Enter after `- `, `1. `, `[ ]`.

**Contacts** — a contact is a card window (Mail, Message, Call). Inspector: Contacts (search, group
filter, list), Card (fields edited in place); collapsed More Details, Manage. Mail, Messages and
Calendar share this address book.

**Music** — a streaming-style catalog of made-up artists, albums, playlists and genres plus your
library (liked songs, saved albums, followed artists, your own playlists). The window shows one page
at a time — Home, Search, Artist, Album, Playlist, Genre, Your Library — with back/forward history;
double-click a song to play. Inspector: **Now Playing** (artwork, transport, position, volume,
Like) and **Browse** (search, back/forward, Home, Library); then the selected **Song** (play, play
next, like, go to artist/album, add to playlist, reorder/remove in your playlists) and the page's
actions (play, shuffle, save, follow, rename), Your Collections, Up Next; collapsed Playback
(shuffle, repeat, crossfade, visualizer), Equalizer, Song Info. One player is shared by all Music
windows. Drag songs/albums onto a playlist window to add them.

**Watch** (`video`) — a video app. The window shows Home, Search results, a Channel, a Video,
Subscriptions or the Library (Watch Later, Liked Videos, History, your playlists); opening a video
navigates in place. Inspector on a video: **Player** (±10 s, play/pause, position, volume, speed,
captions), This Video (like, watch later, subscribe, save to playlist, Pop Out), Share (copy, Mail,
Message), Up Next; collapsed Details, Comments. Elsewhere: **Browse** (search, back/forward,
Home/Subscriptions/Library) plus Topics, Search Options, Channel or Playlists. Collapsed Playback
Settings and Watch History everywhere. *Pop Out* opens a small floating mini-player window.

**Companion** (`assistant`) — a local, rule-based assistant (`lib/brain.js`, no network, no model)
that acts through the real system: open/arrange/color windows, create events, mail and messages,
write notes, play music, search, summarise or count words in the document you're looking at, set
timers and reminders, switch the theme… (English and some Polish). Each chat is a window: the
transcript and the input line; steps it takes show as chips with Undo where possible. Inspector:
Chats, Try Asking (suggestions for the window you're looking at), Context (that window, its
selection, attachments, timers); collapsed Companion Settings (personality, typing speed,
confirmations, show steps) and History. Drop files or links on a chat to attach them.

## Keyboard shortcuts

`Mod` = `⌘` on macOS, `Ctrl` elsewhere. From the menus' `shortcut` fields; Launcher and All Windows
have none (Dock or hot corners).

| Where | Shortcut | Action |
|---|---|---|
| Any window | `Ctrl+Alt+←/→` · `Ctrl+Alt+↑/↓` | Snap left/right · maximize/restore |
| | `Alt+M` · `Alt+W` | Minimize · close |
| | `Alt+N` | New window / document of the active app |
| Launcher, overlays | `↑` `↓` `Enter` · `Esc` | Navigate, open · close, cancel a drag |
| Files | `Enter` / `Alt+Enter`, `Mod+O` | Open (here / new window) |
| | `F2`, `Mod+⌫` or `Del`, `Mod+A` | Rename, delete, select all |
| | `Alt+Shift+N`, `Alt+1`/`Alt+2`, `Mod+↑` | New folder, icons/list, enclosing folder |
| Text Editor | `Mod+B/I/U`, `Mod+S`, `Mod+K` | Bold/italic/underline, save, link |
| | `Mod+Alt+1…6`, `Mod+Alt+P` | Paragraph styles, Paragraph Settings |
| | `Alt+F`, `Alt+G` | Find, find next |
| Web Browser | `Mod+L`, `Mod+[`/`]`, `Alt+R`, `Alt+Shift+H` | Address, back/forward, reload, start page |
| | `Mod+D`, `Mod+=`/`-`/`0`, `Alt+Shift+T` | Bookmark, zoom, reopen closed window |
| Preview | `←` `→`, `Alt+P`, `Mod+[`/`]`, `Mod+=`/`-`/`0` | Previous/next, slideshow, rotate, zoom |
| Draw | `V R O L S P T`, `Mod+D`, `⌫` | Tools, duplicate, delete |
| | `Mod+[`/`]`, `Mod+Shift+[`/`]`, `Mod+Z`/`Mod+Shift+Z` | Backward/forward, back/front, undo/redo |
| Terminal | `Tab`, `↑` `↓`, `Mod+K` or `Ctrl+L`, `Mod+=`/`-` | Complete, history, clear, text size |
| Mail | `Mod+Enter`, `Mod+S` (composing) | Send, save draft |
| | `Alt+R`, `Alt+Shift+R`, `Alt+Shift+F`, `Mod+⌫` | Reply, reply all, forward, delete |
| Calendar | `Alt+1/2/3`, `←` `→`, `T`, `Delete` | Day/week/month, previous/next, today, delete event |
| Music | `Alt+P` or `Space`, `Alt+.`/`Alt+,`, `Alt+L` | Play/pause, next/previous, like |
| | `Mod+[`/`]`, `Alt+↑/↓` | Back/forward, volume |
| App Store | `Mod+[`/`]` | Back/forward |
| Watch | `Mod+[`/`]`; on a video `Space`/`K`, `J`/`L`, `←`/`→`, `M`, `C` | Back/forward; play, ±10 s, ±5 s, mute, captions |
| Messages, Companion | `Enter`, `Esc` | Send, back to all conversations / stop answering |

## App API

`js/core/apps.js` registers apps. Each module exports `{ id, name, icon, description?, keywords?,
defaultSize?, defaultMode?, create() }`. The instance implements:

- `mount(container, params, ctx)` — `ctx` offers `setTitle`, `emit`, `refresh`, `open`,
  `openNode`, `openURL`, `sheet`, `prompt`, `confirm`, `close`, `isActive`, `persist`;
- `getMenu()` → `[{ title, items: [{ label, icon, shortcut, action, checked, disabled, pin,
  inEditable, native }] }]` (`pin` items become the panel's quick-action buttons);
- `getInspector(selection)` → a declarative description (below);
- `serialize()`, optional `focus`, `unmount`, `acceptsDrop(payload)`, `onDrop(payload, {x, y})`;
- calls `ctx.emit('selectionchange', sel)` when its selection changes.

Inspector descriptions — `{ scope, sections: [{ title, action?, collapsed?, fields }] }` — are
rendered only by `js/core/inspector.js`. Field types: `text, textarea, number, slider, color, toggle,
select, segmented, buttons, list, info, preview, tags, gallery, note`, and the newer `date, time,
calendar` (month navigator) and `progress`. List items can carry `avatar`, `badge`, `strong`,
`color`, `icon` and per-item `actions`; list actions receive the click event (for Alt-click). If
the form rebuilds while a text field has focus, the field keeps its focus and caret. Line icons
come from `icon()` in `js/core/icons.js`; `avatar()` from inspector.js draws initials avatars.

The personal-data apps read and write files: `people.js` + `vcard.js` (contacts), `calstore.js` +
`ical.js` (calendar), `mailstore.js` + `eml.js` (mail), `chatfile.js` (messages). An app folder is
registered with `vfs.registerFolder({ id, name, fill })` and seeded on a fresh file system; files of
a kind open in their app through `appForNode` (js/core/apps.js) as `wm.open(app, { id })`. Small
preferences stay in `apps/lib/store.js` stores. Music uses `music-catalog.js`, `music-library.js`
and `synth.js`, Watch uses `reels.js`, the App Store `store-catalog.js`.

## Known limitations

- **Fake data everywhere**: all people, mail, messages, events, music and videos are fictional and
  local. Nothing is sent; Mail/Messages replies are canned simulations; Companion is pattern
  matching, not AI.
- Music is synthesized live with Web Audio (every song is generated, no audio files); Watch videos
  are procedural canvas scenes with a generated soundtrack. Nothing is streamed.
- Windows are **not restored after a reload** — the desktop starts with only the welcome document. Files, settings,
  pins and app data live in `localStorage` (~5 MB); no real file import (Draw can export).
- **iframe limits**: many big sites (Google, GitHub, YouTube…) refuse to be framed; the browser
  shows a fallback for a known list, others render blank. Links inside a cross-origin page
  navigate within that frame. Clicking into an iframe focuses its window only on the first click.
- The editor uses `contenteditable` + `execCommand`; paste is plain text; undo doesn't cover
  inspector spacing changes. Notes are plain text.
- Calendar events have no repeats or alerts; timed events stay within one day.
- Dock and minimized-window thumbnails are static DOM clones (iframes show a placeholder); All
  Windows scales the live windows.
- `⌘/Ctrl+W/N/T` are reserved by the host browser, which is why window commands use `Alt`.
- Preview shows PDFs with the browser's built-in PDF viewer (its own toolbar hidden); once you
  click inside the page, that viewer has the keyboard, and Preview can't follow your scrolling.
- Tested in Chrome; Safari and Firefox should work but weren't tested.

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
The default desktop picture is not covered by the GPL, and the line icons derive from Lucide (ISC);
see `NOTICE.md`. `IDEAS.md` collects ideas for where to take it next. The welcome PDF is built by
`node tools/makedoc.mjs` from `tools/doc/`.
