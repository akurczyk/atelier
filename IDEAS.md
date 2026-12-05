# Ideas — where Atelier could go next

A design notebook rather than a roadmap: things worth trying, grouped by how deep they go.
Each idea should still respect the rules in CLAUDE.md (document-centric, no toolbars in windows,
everything in the inspector).

## System

- **Stationery instead of "New".** The Xerox Star had no "New Document" command: you copied a
  blank form. Add a `Home/Stationery` folder (Letter, Invoice, Meeting Notes, Event, Contact
  card…) and make every `Alt+N` mean "tear a copy off the default stationery for this app".
  Users make their own stationery by marking any document as a template.
- **Generic commands, everywhere.** Star had a few universal keys — Move, Copy, Delete, Show
  Properties, Again, Undo — that worked on any object. Give Atelier the same: one Move/Copy that
  works for a file, a mail, a contact, a song in a playlist or a shape in a drawing.
- **The desktop as a document.** Let files, folders and links sit on the wallpaper (a
  `Home/Desktop` folder rendered spatially), with positions remembered — the spatial Finder idea.
- **Window sets ("Projects").** Save the windows that belong together (a brief, the mail thread,
  the calendar week, a playlist) as a single `.atelier` document; opening it restores the layout.
  This finally gives windows persistence without making the desktop sticky.
- **Links between anything.** A universal "link to this" for any object (a message, an event, a
  timestamp in a video, a shape) that can be dropped into any document and opens back in place.
- **Versions in the inspector.** Every document keeps snapshots; a collapsed *History* section
  in every inspector lets you browse and restore them (Time-Machine for one document).
- **Quick Look.** Space on a selected file (or a mail attachment, or a link) shows a floating
  preview without opening the app.
- **Notifications as documents.** A notification centre that is just a folder of small
  documents you can file, drag into a note or delete.
- **Focus mode.** One key dims everything except the active window and hides panel and Dock;
  the inspector slides in on hover.
- **Accessibility pass.** Full keyboard navigation of the Dock and the inspector, focus rings,
  screen-reader labels for every list item, high-contrast theme.
- **Touch & pen.** Pinch to All Windows, edge swipes for the panel, pen input in Draw and Notes.
- **Multiple desktops** filtered by window colour — the colour already acts like a project tag.

## Apps to add

- **Photos** — albums as windows, faces/places as smart folders, edits saved with the file.
- **Sheets** — a small spreadsheet; each sheet is a document, formulas reuse `mathparse.js`.
- **Slides** — a presentation is a folder of pages; present full screen from the inspector.
- **Reader** — saved web pages and the PDF manuals as a reading list, with highlights that
  become notes.
- **Maps** — a place is a document (`.place`): pins you can drop on events and contacts.
- **Tasks** — to-dos as tiny documents; due dates show up in Calendar.
- **Clock / World Time / Timers** — Companion's timers as real documents you can see.
- **Weather** (fictional cities, generated forecasts).
- **Voice Memos** — recorded with the microphone, stored as files, transcribed by Companion.
- **Archive Utility** — zip/unzip folders inside the virtual file system.
- **Font Book** — the editor's fonts as documents with specimen pages.

## Improvements to existing apps

- **Files:** column view, tags as smart folders, batch rename, "open with…", a trash folder.
- **Text Editor:** real undo for paragraph settings, tables, comments in the margin, export to
  PDF via Preview, page breaks and headers.
- **Preview:** annotate PDFs and images (shapes, highlights, signatures) stored beside the file.
- **Draw:** groups, boolean operations, gradients, snapping guides, multiple artboards.
- **Mail:** threads, rules ("move Prize Department to Junk"), snooze, mail merge from Contacts.
- **Messages:** reactions, replies to a specific bubble, voice notes, shared photo albums.
- **Calendar:** repeating events, alerts, travel time, inviting contacts with replies landing
  in Mail, a year view.
- **Contacts:** smart groups, merging duplicates, a "recent interactions" section that pulls
  mails, messages and events with that person.
- **Music:** lyrics (generated), a radio mode, sharing a song into Messages as a playable link.
- **Watch:** chapters from timestamps in descriptions, picture-in-picture that survives
  navigation, download for offline (as a file).
- **Companion:** multi-step plans shown as a checklist before running, scheduled routines
  ("every Monday, tidy Downloads"), reading the selection in any app.
- **Terminal:** pipes, `grep` across mail and contacts (they are files now), scripting with
  saved `.sh` documents.
- **App Store:** reviews, screenshots, "notify me when available", a wish list folder.

## Engineering

- A test page that boots every app and checks for console errors (CI on GitLab).
- Move shared store logic into one documented "file-backed store" helper.
- Split `brain.js` intents per app, each living next to the app it drives.
- Optional IndexedDB storage to lift the ~5 MB localStorage limit (photos, voice memos).
- Packaging as an installable PWA with offline support.
