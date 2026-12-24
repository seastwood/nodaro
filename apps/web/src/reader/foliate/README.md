# foliate-js (copied in)

The e-book engine behind the reader: https://github.com/johnfactotum/foliate-js (MIT, see LICENSE),
at commit 78914aef4466eb960965702401634c2cb348e9b1 (1 May 2026). The npm package of that name is
someone else's, and the project has no releases, so the files are kept here.

Changed (marked "Nodaro" in the code):
- `view.js` no longer opens PDFs (its PDF.js adapter isn't copied), and unscrambles fonts without
  `crypto.subtle` (../sha1.ts).
- `paginator.js`: turning past either end of a book no longer locks it; a tap no longer snaps back to the page it was on.
- `fixed-layout.js`: pages left behind are unloaded; a zoomed page can be scrolled to all its edges.
- `comic-book.js`: SVG pages show.

Left out: the PDF, OPDS
and dictionary modules, and its demo reader.

Books can hold scripts. Never show a book without `safeBook()` (../safeBook.ts).
