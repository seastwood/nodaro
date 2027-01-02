# Architecture

## Data model

Everything that syncs is a [Yjs](https://yjs.dev) document. Yjs is a CRDT: any two copies of a
document can always be merged, the result is the same on every device, and no edit is dropped.

| Document | Contents |
| --- | --- |
| `workspace` | `folders` and `notes` maps: one nested `Y.Map` per folder or note (name, parent, order, sort mode, pinned, trashed…) and a `settings` map |
| `workspace` › `reading` | where you are in each note's books, one entry per note and device (sealed for a note in an encrypted folder; `lib/readingPlaces.ts`); not in the note, so turning a page isn't an edit |
| `note:<id>` | `content`: the rich text (a ProseMirror tree in a `Y.XmlFragment`) · `ink:<drawingId>`: one top-level `Y.Array` of strokes per drawing · `ink:<drawingId>/<layer>/<frame>`: the strokes of a canvas's other layers and frames · `drawings`: per-drawing height · `canvas`: each canvas's background, layers, animation frames and pixel grid (packages/core/src/canvas.ts, pixels.ts) · `transcripts`: recognised handwriting and text extracted from attachments · `fields`: its values for its folder's fields · `cards`: what FSRS remembers of each flash card, a copy of what's in the deck's own cards, as apps from before it drop it from there (packages/core/src/fsrs.ts, decks.ts) |

Design decisions that make concurrent offline editing safe:

- **One nested map per folder and note.** Renaming a folder on one device while moving it on
  another merges field by field, so both changes land.
- **Ink in top-level arrays, keyed by drawing id.** Top-level Yjs types are created by name, so
  two devices touching a drawing for the first time can't create competing copies. Strokes are
  immutable values, so concurrent drawing on two devices keeps every stroke. Erasing deletes
  strokes; the pixel eraser replaces a stroke with its remaining pieces.
- **Fractional indexes for manual order** (`order` keys between neighbours), with the id as a
  tie-breaker, so concurrent reorders never need renumbering and every device shows the same
  order.
- **Cycle-safe folder tree.** If two devices move folders into each other while offline, the
  parent pointers form a cycle. `buildTree` detects it and shows one folder of the cycle at the
  top level, so no folder ever becomes unreachable. Folders whose parent was deleted are shown at
  the top level, and so are notes whose folder was deleted.
- **Trash, not delete.** Deleting sets `trashedAt`. Permanent deletion only removes the metadata
  entry, and the note's document stays in the server database and in backups.

## Sync

```
device:  Y.Doc ── y-indexeddb (always) ── HocuspocusProvider ──┐
                                                                ├─ one WebSocket (multiplexed)
server:  Hocuspocus ── onLoadDocument / onStoreDocument ── SQLite (documents table)
```

- Each document is persisted locally in IndexedDB first. The app never waits for the network.
- When a server is configured, every open document is attached to a single multiplexed WebSocket
  (`/sync`). On connect, devices and server exchange state vectors and send only what the other
  side is missing.
- Notes that aren't open are synced in the background (on connect and every 10 minutes, four at a
  time), so every note is available offline on every device.
- Authentication is one shared token (`NODARO_TOKEN`), checked for every document on the socket
  and for every HTTP request.
- The server stores the full merged Yjs state per document in SQLite. Storing is debounced
  (1.5–10 s).

## Undo

Each open note has one `Y.UndoManager` scoped to the text fragment and all of the note's ink
arrays. It tracks only local origins (the editor binding and the ink tools), so undo reverts your
last action, typed or drawn, and never another device's edits. Each stroke is its own undo step.

## Ink input

- Coordinates are stored in a fixed 1000-unit-wide space, so drawings scale with the screen.
- Pointer events with `getCoalescedEvents()` capture full-rate Apple Pencil samples, including
  pressure. Strokes are rendered with [perfect-freehand](https://github.com/steveruizok/perfect-freehand),
  shared with the server so recognised images match the screen.
- A pencil's lean and a marker's roll are saved per point beside `pts` (`Stroke.tilt`, `Stroke.roll`; see
  core's `tilt.ts`), and how dark it shades once per stroke (`Stroke.shade`). `strokeParts` gives what to paint for a stroke: one path, or for a leaning pencil
  several, filled with layers of paper grain. Recognition ignores both. WebKit may not pass on
  barrel roll as `twist`, so the native shell sends it as `nodaro:pencil-roll` events.
- Palm rejection: once a pen pointer is seen, touch pointers scroll instead of drawing (unless
  *Draw with finger* is enabled). A non-passive `touchstart` handler stops the Pencil from
  scrolling the page on iOS.
- Pencil side-button gestures arrive from the native shell (`UIPencilInteraction`) as a
  `nodaro:pencil` DOM event.

## Attachments

Files are stored in IndexedDB with a random id and an `uploaded` flag, then `PUT
/api/attachments/:id` when online. Uploads are idempotent, since attachments are immutable.
Other devices fetch attachments on first view and cache them. On upload the server queues text
extraction (OCR and description for images, text for PDFs, a transcript for audio). The text is
written into each referencing note's `transcripts` map as `att:<id>`, so it syncs and the
offline search finds it.

## What's forgotten when a note is encrypted

`forgetReadable` (`sync.ts`) runs each time an encrypted note is saved. `store.encryptedNotes` holds which notes
are encrypted and since when; `markEncrypted` fills it when the server starts, and deletes nothing. `forgetNotes` (`jobs.ts`)
deletes the jobs that name one (in `note_id`, `input` or `result`) with their files, and stops those at work on
one; `forgetNotesInChats` (`askHistory.ts`) cuts the chats. A job asked for before a note was encrypted keeps nothing
when it finishes. One asked for afterwards (cards for a deck in it) keeps its result ten minutes, for the device.
So a new kind of job must put the ids of the notes it reads in its `input` or `result`, and a chat turn in `sources` or `uses`.

## Readable files of an encrypted note

A copy of a readable note shares its files, so sealing one note's file can't just delete the readable original.
`dropReadable` (`attachments.ts`) puts it on a list; two seconds after the last one, `fileUse` (`sync.ts`) looks
through this device's notes once for all of them. Used by a readable note: kept. By none: deleted here, then on the
server. Not to be told yet (offline, a note not up to date or still to be sealed): kept, not uploaded, and looked at
again later. A locked note counts only for what it still holds readable.

## Formulas, diagrams and code colours

They're code blocks with a `language` (`math`, `mermaid`, `js`…), not blocks of their own, so an older app keeps and shows
their text. `core/drawn.ts` says which are drawn; `core/draw.ts` draws them (KaTeX, Mermaid 13, which needs no browser) and is
only ever loaded with `import()`. The editor draws over the block with decorations (`editor/codeBlocks.ts`), pages and books go
through `lib/codeDraw.ts`, and the server draws for shared pages (`drawnCode.ts`), which allow no scripts. The text isn't
trusted: diagrams are always shown as an `<img>`, and formulas are made without links or HTML of their own.

## Coloured boxes

A box is a `blockquote` whose first line is `[!WARNING]` (`core/boxes.ts`), drawn with decorations (`editor/boxes.ts`). The kind
isn't an attribute: an app that doesn't know an attribute drops it from the synced note at its first edit, even of another
line. Anything that shows a note's quotes asks `boxOf` / `boxMark` and leaves the mark out. A word that isn't known leaves
it an ordinary quote.

## Slides

`lib/slides.ts` cuts a note into slides: at its dividers, or at its headings when it has none. That, and two marked quotes, is the whole
format; anything that makes or reads slides (AI, PowerPoint) uses it. `> [!NOTES]` holds a slide's speaker notes. `> [!SLIDE] two columns`
is its layout (`SLIDE_LAYOUTS` in `core/boxes.ts`; the line is the mark, blocks after it are ordinary ones), under the slide's heading.
Both are `isSpeakerBox`: never on a slide, on paper or in a book (`printNote.ts`), nor in a note's title or preview (`extractNote`).
Shared pages are made from `sharedDoc` (`shares.ts`), a copy without them, so a link can't reach what's only in the notes either:
anything new that is shared must start from that copy.

`Present.tsx` tells the speaker's window what's on (`PresentState`) and takes `PresentCommand`s from it (`lib/speaker.ts`), plain data
both ways. The window is a React portal into an empty pop-up with the app's styles copied in. A browser leaves full screen when one
opens, which mustn't end the presentation.

## Lessons and games

A file block with an HTML file and the attribute `play` (`editor/LessonBox.tsx`; an app that doesn't know it shows the file, and
*Play here* sets it again). `lib/lesson.ts` shuts the page in two sandboxed frames, scripts only, **never `allow-same-origin`**: the
outer one is ours, with a policy that names no address and that the lesson's frame inside takes over; being around it, it also stops the
lesson going to a website. The page is handed over as text (`srcdoc`), so it needs no server, works offline and in encrypted folders.
No policy stops WebRTC yet: it's taken out of the page, which a determined page can get round, to send what was done in the lesson and
nothing else. In the iOS app WebKit hands every frame the way to native code and Capacitor doesn't ask who calls: `keepFramesOut`
(`SceneDelegate.swift`) lets only the app's own page through, and lessons don't start in an app without it. Where the app's own address forbids scripts in a page (the demo website's policy), a lesson says it can't run.
`e2e:lessons` tries the ways out, in Chromium and, with `WEBKIT_PATH`, Safari's engine. The ready-made ones are in `src/lessons/`.

## Packages and their updates

A package is plain checked JSON (`core/packages.ts`). Its id is the id of the folder it was made of, so a newer
version of it is known without anything kept at the author's. The folder an import makes has a map `pack` in the
workspace: for each note of the package, the note here, a mark of the package's note and a mark of the note as it was
made here (`core/packUpdate.ts`); also its folders, trackers and files. A mark is a short code of everything in a note
except progress. Updating (`web/lib/packageUpdate.ts`) compares both: only the author's mark differs → the text is
written over with your progress carried in; yours differs too → the author's goes beside it. Changing how `noteMark`
works makes every imported note look changed by hand, so leave it as it is, and a new kind of progress kept in a
block's attributes has to be left out of it. Decks and the like get ids made from the note's id and the package's, so
an update finds them again. A file's id is
in the mark, so encrypting an imported folder (its files get new ids) makes its notes with files look changed: they get
the new version beside them. Links (`server/packageLinks.ts`): the zip is kept in the data folder's `packages/`, which
backups leave out; a link without its file is shown as paused until the package is put on it again.

## Fields of a folder's notes

A folder's `fields` (in the workspace) say which ones its notes have, and its subfolders' (`core/noteFields.ts`, `fieldsFor`).
A note's values are in its own document, in the map `fields` by field id, so they're sealed, backed up, copied and versioned
with it; an older app leaves a map it doesn't know alone. The note list has a copy (`NoteData.fields`, or in `sealedMeta`),
written by `sync.ts` like the title, so the table opens no notes to show them. A choice is kept as its words, so renaming one
rewrites the notes that have it. Kinds, checking, sorting, filtering and front matter are in `core/fields.ts`
(`@nodaro/core/fields`, not in the app's start); the same kinds are meant for the file library's details (project, street,
year). In a note they're drawn under the title by a decoration (`editor/fieldsPlace.ts`).

## Books

A book is an ordinary `file` block, recognised by its name or type (`isBookFile` in core's `bookNote.ts`), so AI edits, exports
and older versions of the app treat it as any other file. `reader/BookReader.tsx` shows it over the note with a
copy of [foliate-js](https://github.com/johnfactotum/foliate-js) (`reader/foliate`, pinned). Chapters are shown in frames
that share the app's origin, so `reader/safeBook.ts` cleans every chapter and puts it in a page of our own with a Content-Security-Policy
 (no scripts, nothing from the network). Bookmarks are in the note's document (`bookmarks`). Books are known by
a hash of the file (`bookKey`), as attachment ids change when a note is encrypted.

A note that is a book – a book file at its top, after at most a title and "by <author>" (`isBookNote`) – has `book` set in its
workspace entry, kept in step by `lib/sync.ts` like the title; in an encrypted folder it's inside `sealedMeta`. The server marked
older books once (`markBooks.ts`). `components/NoteIcon.tsx` shows the symbol.

The Books page (`components/BooksPage.tsx`, `lib/bookShelf.ts`) lists every book file in a note. What's known of a book is in the
note's document, in the map `books` (`bookNote.ts`): `f:<attachment id>` its details, `stars:<bookKey>` and `done:<bookKey>`
what you set. Changes to it have the origin `BOOK_DETAILS`, so they don't count as editing the note. `lib/sync.ts` copies a short
list to the note's workspace entry (`books`; inside `sealedMeta` in an encrypted folder), and the page reads only that and
`reading`. The covers are small JPEGs, attachments of the note, so they're in `noteFileIds` and sealed with it. `lib/bookDetails.ts` fills
the details in on import, when the reader opens a book, and for older books one at a time while the page is open.
`markBooks.ts` listed the books of older notes once.

Ink in a book (`reader/bookInk.tsx`) is ordinary ink in the note's document, `ink:book-<highlight id>` for a passage and
`ink:book-page-<bookKey>-<page>` for a fixed page, so devices that draw on the same one share it. `book-` keeps it out of
the note's undo history; the reader has its own. A page's ink is a child of `<foliate-view>` with `slot="page-<n>"`:
`fixed-layout.js` has a slot over each page, so it scrolls and scales with the page. Taps on it are passed on to the page.

For AI, the device takes the text out of the book (`reader/words.ts`) the first time it's needed and sends it to
`POST /api/books/text`. The server keeps it per note and book in `book_texts` (`bookText.ts`), not in the note, and
only hands it out through a note the caller may read; never for encrypted folders. It's deleted when the note is
encrypted, trashed or gone, or no longer has the file. `askBook.ts` answers from it with a prompt of its own; its
sources carry a `place` (book and CFI) that opens the reader there. Reading aloud (`reader/readAloud.ts`) uses the
browser's `speechSynthesis`, a sentence at a time; in encrypted folders only with voices on the device.
In the iOS app the voice is native (`SpeechVoice`, given the shape of `speechSynthesis` by `lib/voice.ts`): WebKit speaks
on a mixable audio session of its own, which CarPlay may not play. It uses the app's session, which silent mode mutes by
default; the native `SpeechAudio` plugin (`lib/speechAudio.ts`) makes it a playback session while a book is read. In Safari the page asks for the same with
`navigator.audioSession`, where that exists. Safari also only lets a page speak from a tap until it has spoken once, so
the first sentence is said in the tap itself, or a silent word when that sentence has to wait.

The file library (`apps/server/src/fileLibrary.ts`) searches a folder on the server in place. Its folders come only from
`NODARO_FILE_LIBRARY`, never from the app, whose key would otherwise open any file on the server. The app names files by
number; links in the folder aren't followed. The index is a database of its own (`<data>/library/index.db`: `files`, and a row per page
in `pages` and the FTS table `words`; page 0 is the file's name). Reading runs outside the jobs list, one program at a
time (`pdftotext`, `pdftoppm`, `tesseract`), so an enormous sheet doesn't hold up the server, and searches run in a worker thread for the same reason. A folder that's empty or can't be reached is
taken for a share that isn't mounted, and nothing of it is forgotten.

A Calibre library (`apps/server/src/calibre.ts`) is read through its OPDS catalogue. Its address and login are the
server setting `calibre`; the app only gets the address and that a login is saved. The app asks for pages, covers and
books by path (`/api/calibre/…?path=`), so the server never leaves the saved address, and refuses redirects to
another. A book passes through without being stored or logged; the app makes the note (`importFromCalibre`), sealed like
any other in an encrypted folder.

KOReader's progress sync (`apps/server/src/koreader.ts`, at `/koreader`) has a name and password of its own (setting
`koreader`: a hash of the password, and what KOReader last sent per book) that open nothing else, except, once `catalog` is on, a read-only OPDS catalogue of the books in unlocked,
unencrypted notes (`opds.ts`, at `/koreader/opds`). A book is matched by
KOReader's hash of its file or file name, by title and author, or by your choice; `asked` keeps what KOReader asked for and what came of it.
A copy that isn't the same file gets places until KOReader's own show that it's laid out differently. Places are translated between EPUB CFIs and
KOReader's paths with the book itself (`bookPlace.ts`) and kept in `reading` as one more device's; `cfi` is empty when only the percentage is known.

The newspaper (`newspaper.ts`, job `newspaper`) reads the feeds in the setting `newspaper` (`feeds.ts`: RSS, Atom, JSON Feed),
takes articles from the feed or their page as clean XHTML, and writes an EPUB (`paperEpub.ts`) into a book note in its own folder. What it has
seen, errors and papers made are in `newspaperState`, apart, so a run never writes over your settings. Pages saved to read later are one list
(`newspaperPages`) for the paper in `newspaperPagesTo`; only their addresses are kept, and they're never on your own network. All fetching goes
through `fetchWithLimit` (`webImport.ts`) and its guard for addresses on your own network.

## Search

- **On device:** a MiniSearch index over each note's extracted text (typed text, transcripts,
  attachment text), persisted in IndexedDB and updated whenever a note changes locally or
  remotely.
- **Server:** an SQLite FTS5 index (porter stemming, diacritic folding), updated whenever a note
  is stored. The app merges server hits with local hits when online.

## AI

The server has a small backend abstraction with two implementations:

- **Claude** (`@anthropic-ai/sdk`, streaming, adaptive thinking, server-side refusal fallback).
- **Ollama** (`/api/chat` with base64 images; `<think>` blocks stripped).

Handwriting, image text and compile can each use a different backend. Drawings are rasterised on
the server (perfect-freehand → SVG → PNG via resvg), cropped to the ink. With Ollama, *compile*
first transcribes each drawing with the OCR model, then gives the text model plain text in
reading order.

Automatic handwriting recognition is debounced per drawing (`NODARO_HANDWRITING_DEBOUNCE_MS`) and
skipped when the set of strokes hasn't changed since the last run (tracked by hash in
`drawing_ocr`). AI jobs run one at a time.

## Backups

`runBackup` writes `backups/<timestamp>/nodaro.db` (SQLite online backup) and
`markdown/…` (every note exported in its folder structure). Attachments are hard-linked or copied
into a shared `backups/blobs/` once. The newest `NODARO_BACKUP_KEEP` snapshots are kept. To
restore, stop the server and copy `nodaro.db` (and `blobs/`) back into the data directory.
