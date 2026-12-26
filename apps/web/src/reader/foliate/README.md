# foliate-js (copied in)

The e-book engine behind the reader: https://github.com/johnfactotum/foliate-js (MIT, see LICENSE),
at commit 78914aef4466eb960965702401634c2cb348e9b1 (1 May 2026). The npm package of that name is
someone else's, and the project has no releases, so the files are kept here.

Changed (marked "Nodaro" in the code):
- `view.js` no longer opens PDFs (its PDF.js adapter isn't copied), and unscrambles fonts without
  `crypto.subtle` (../sha1.ts).
- `paginator.js`: turning past either end of a book no longer locks it; a tap no longer snaps back to the page it was on;
  a chapter isn't loaded in a `display: none` frame (in Safari it would ignore the browser's zoom, and be cut off);
  pages, columns and gaps are whole pixels; a new look lays the pages out again at once; nothing is laid out
  before its chapter is there; `gap-small` (phones) and `max-inline-size-portrait` (upright screens) use more of the width; two fingers don't drag the page, and a touch the system takes away settles.
- `drop-caps.js` (ours): a large first letter at the top of a page gets the room it needs, so it isn't cut off.
- `fixed-layout.js`: mostly rewritten: the pages beside the one shown are made ready, so they turn at once, slide and can be
  swiped; one or two pages at a time, by choice; wide pictures alone; it fits the page or its width, and zooms about a place;
  pages left behind are unloaded; no `display: none` while loading, as above; each page has a slot over it for the app's ink,
  and `laidOut` lists those laid out. Which pages go together is in `spreads.js`.
- Highlights: `overlayer.js` marks the lines of text, not the boxes of whole paragraphs; `paginator.js` turns the page
  for a selection only while it's being made, and a finger selecting text doesn't drag the page; `fixed-layout.js`
  can show them too.
- `comic-book.js`: SVG pages show, and those whose name ends in capitals; ComicInfo.xml can say it's read from right to left.

Left out: the PDF, OPDS
and dictionary modules, and its demo reader.

Books can hold scripts. Never show a book without `safeBook()` (../safeBook.ts).
