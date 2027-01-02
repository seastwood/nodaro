# What Nodaro does

Everything Nodaro can do, in more detail than the [README](../README.md).

Offline-first notes for **iPhone, iPad and the web**, with **Apple Pencil** drawing, a
**self-hosted Linux server** for sync and backups, and AI that can run entirely on your own
hardware (Ollama, Whisper, Tesseract) – or Claude, if you'd like. It reads handwriting, photos of
pages and recordings, imports web pages, recipes and manuals, and answers questions from your notes.

It's built for one person's daily notes, and anyone can run it.

- **Always works offline.** Every note lives on the device first. When the device reaches your
  server, it syncs automatically.
- **No lost edits.** If you edit the same note on your iPhone and iPad while offline, both
  sets of changes are kept when they sync. Notes are CRDTs ([Yjs](https://yjs.dev)), so merging
  never throws work away. That includes ink: strokes drawn on two devices are merged stroke by
  stroke.
- **Folders inside folders.** Drag and drop to nest and reorder them. Each folder can sort by
  manual order, title, date created or date edited. All Notes can also sort by last viewed (on this
  device) or by folder.
- **Archive.** For notes and folders you're done with but want to keep: *Archive* in their ⋯ menus (or select several
  notes, or drag them there). A folder goes with everything in it. They leave your lists, tasks, calendar, reminders, flash
  cards, books, Ask and AI apps (Ask still reads one you chose as a note's reference), links you shared to them stop working,
  and to-dos that came after one in the archive no longer wait for it, until you take them out. *Archive*, below your
  folders (and a place for the phone's bar), lists what's in it, with a box to find words in those notes, and search says how many
  matches are in the archive and shows them when you tap. *Take out of the archive* puts things back where they were.
- **Recent notes.** The last few notes you had open sit at the foot of the notes list (under its title
  on a phone), so you can go back and forth between them. Tap *Recent* to fold them away.
- **Your own bottom bar.** On a phone, choose the up to five places in the bar along the bottom, and their order:
  hold a finger on it, or go to *Settings › General › Bottom bar*. Besides Notes, Tasks, Search, Chats and the
  Workspace there are Today, Calendar, Books, Flash cards, Highlights, Jobs, Archive, any folder and your saved searches. Each phone keeps
  its own choice.
- **Where a note is.** A frosted glass bar over the top of the note shows its folders; the note blurs
  behind it as you scroll. Tap a folder to go there, or fold the bar away.
- **Colours and icons.** Give a folder its own colour and icon, and a note's title a colour, from their
  ⋯ menus: a single colour, or a gradient of two. The Workspace has the colours of a to-do an AI
  is working on (its folder too, until you pick others). A title coloured in the note itself shows in
  that colour in the notes list too. *Settings › General* has an accent colour and a background colour for the whole app.
- **Write anywhere.** Tap or click the space above, below or between trackers, pictures, drawings, tables and other blocks
  to get an empty line there with the cursor in it. *Line above* and *Line below* do the same from the phone's formatting panel,
  a tracker's ⋯ menu and ⌘K; a tracker's menu also has *Tracker above* and *Tracker below*.
- **Move a tracker with a finger.** Drag an open tracker by its grip, or hold a folded one until it dims, then drag: a line
  shows where it lands, between blocks or in a table's cell, and the page scrolls near the top and bottom.
- **A note for a day in a tracker.** *Note* beside *+ Set* keeps a few words with that day (“assisted today”). It shows with the day,
  in the history and beside *Last time*; exports, connected AI apps and *Ask* get it too. For a past day, tap it in the history first.
- **Apple Pencil.** Pressure-sensitive pen, pencil, marker and highlighter. Lean the pencil over to shade
  with the side of its lead: wider, lighter and grainier the further it leans, darker as you press or go over
  it again. The *Shading* slider beside the pencil's sizes sets how dark (new ink only). Rolling an Apple Pencil Pro turns the flat tip of the marker and highlighter. Eraser that removes
  whole strokes or pixels. Lasso to select, move, recolour or delete ink. Palm rejection (once a
  Pencil is used, fingers scroll). Pencil **double-tap** follows your iPad setting (switch to
  eraser, previous tool, or palette). **Squeeze** on Apple Pencil Pro opens a palette with
  undo/redo, tools, colours and sizes. The Pencil can start a drawing anywhere in a note, or you
  can use iPadOS Scribble instead.
- **Canvas.** *Canvas* above any open drawing (or *Add canvas* in the commands, ⌘K) opens it full screen, for
  artwork: pinch or scroll to zoom, any line width, and **layers** you can add, name, hide, lock, reorder,
  duplicate, merge and make see-through. Choose its size and background, and save it as a PNG (with or without the
  background) or an SVG. It has its own undo. The note shows all its layers as a picture – tap it to draw on –
  and so do printing, exports, shared links and AI. The arrow at the end of its toolbar puts the toolbar away, for
  drawing with the Pencil's side button; the round button in the corner brings it back. A drawing without layers stays the simple drawing it was.
- **Animation.** *Animation* (the film button) in a canvas shows its frames in a row: add an empty one or a copy, drag or
  use the arrows to reorder them, and hold one for longer. *Onion skin* shows the frame before (red) and after (blue)
  faintly while you draw. Every layer has its own ink in each frame, or is the *same in every frame*, as a background.
  Play it at 1 to 30 frames per second, there or in the note. Save it as a video (MP4), a GIF or a sprite sheet, to your
  device or into the note; it's made on your device, so it works offline and in encrypted folders. Video needs https
  or the app, and a browser that can make it. Exports, shared links and AI get the first frame.
- **Sprites.** *Add sprite* in the commands (⌘K) opens a canvas made of square pixels, for 2D games and icons: 8 to 128
  across, or any size up to 256 × 256, which you can change later. Pencil and eraser (1 to 4 pixels wide), fill, picking
  a colour from the sprite, and selecting a part to move by whole pixels, copy or recolour. The colours are a palette of
  sixteen, those already in the sprite, or any other. Layers and animation work as in a canvas. Save it at its exact size or
  enlarged with sharp edges, as a PNG, SVG, GIF, video or sprite sheet.
- **Hold a finger on handwriting** (or right-click it) to pick up the word: copy its text, look it up
  in Apple's dictionary (iPhone and iPad app), ask your notes about it, move it, or turn just that into
  typed text. For more than a word, slide on without lifting, or drag the knob at either end of the
  selection; *Select sentence* and *Select line* take those whole. Handwriting on
  a picture works the same once *Mark up* is on.
- **Typing.** Title, Heading, Subheading, Body and Monospaced styles; bold, italic, underline,
  strikethrough, text colours and a highlighter; bulleted and numbered lists, and block quotes.
- **Code, formulas and diagrams.** A *Monospaced* block has its language in its top right corner (or type ```` ```js ````
  and a space), which gives the code its colours. *Formula* shows LaTeX as the formula, and *Diagram* shows
  [Mermaid](https://mermaid.js.org) text as a flowchart, sequence, mind map, timeline and more. *Add formula* and *Add
  diagram* are in the commands (⌘K) and under the small arrow in the toolbar. Tap the picture to see and change its text, and
  again to hide it; text that can't be drawn stays visible, with what's wrong. AI can write them too. Works
  offline, and is also drawn in prints, PDFs, EPUBs, slides and shared links. (Code on shared pages has no colours.)
- **Fields, and a folder as a table.** For a list of plants, gear, clients or drawings: *Fields…* in a folder's (or
  binder's) *⋯* menu says what its notes have besides their text: text, a number (with a unit, like $ or kg), a date, a
  choice, yes or no, stars, or a link to a note. Every note in it and its subfolders then shows them under its title.
  *Table…* shows the notes in rows: tap a value to change it, a column's name to sort by it (again to turn it around), and
  the filter button to show only some; add notes at the bottom. How it's sorted and filtered stays on each device. Search
  finds notes by what's filled in, AI apps and Ask read it, and Markdown files have it at the top (front matter, as
  Obsidian reads it). In an encrypted folder what's filled in is encrypted with the note; the names of the fields and
  choices aren't. Removing a field hides it: *Bring back* has what was filled in. Shared links, prints and PDFs don't show
  fields. A folder without fields looks as it always did.
- **To-dos and checklists.** A *to-do list* (square boxes; type `[ ] ` to start one) holds tasks –
  they show in *Tasks*, *Due* and reminders. A *checklist* (round checks) is a list you tick
  through – shopping, packing, a recipe's ingredients – and never counts as tasks; *Uncheck all*
  makes it ready to use again.
- **Pictures, screenshots, audio and files.** Paste, drag in, pick from Photos or Files, take a
  photo, or record audio. Attachments are stored offline and uploaded later.
- **Books.** Import an EPUB, Kindle (MOBI, AZW3), FB2 or CBZ file and read it in the app: *Import*, or
  drop it on a folder or into a note. The book is a file in a note of its own, so it sits in your folders,
  opens beside another note, works offline and can be encrypted like the rest; the note under it is for
  your own notes. A small book symbol marks it in the note list, search, recent notes, links and the path bar. Tap the sides (with a mouse, the edges), swipe, or use the arrow keys, Page Up/Down,
  space or the wheel to turn; tap the middle for the bars, which also say
  which chapter you're in and how far you are; without them only the page shows. *Aa* has light, sepia and dark pages, text size (or pinch the
  page), pages or scrolling, one column or two, font, line spacing, margins, and how a page turns (slide, flip or none). There's a table
  of contents, search (⌘F) and bookmarks. Select text to **highlight** it in one of six colours, write a note
  about it, copy it, or add it as a quote to the note beside the book (or the book's own note); the quote links
  back to its place. Tap a highlight to change it (its colour is ticked; tap that colour again to remove the highlight); *Contents › Highlights* lists them all. The pen in a passage's box adds
  a small **drawing** about it, with the notes' own pens and colours. In comics and books with fixed pages, the pen in the top bar draws
  right on the page: the ink keeps its place as you zoom, a Pencil draws while a finger turns, pinches and taps (unless
  *draw with finger* is on), and the drawing has its own undo. Handwriting in books isn't searchable yet. Highlights and drawings are kept
  in the book's note, so they sync and are encrypted with it. Your place follows you: another device opens the book there,
  and one that's behind offers to go on from where you were. The sparkles button **asks AI** about the book or the
  chapter you're in (each source in the answer opens the book at its place), makes **flash cards** from a chapter into
  the book's note, and **reads aloud** from the page you're on with your device's voices, outlining each sentence and
  turning the pages; *Contents* has Ask and Flash cards for every chapter, and selected words have *Ask*, *Cards* and
  *Read aloud from here*. The iPhone and iPad app reads in silent mode too, and through a car's speakers with CarPlay; in Safari silent mode can mute it. For AI, the book's text is kept on your server, so asking and flash cards aren't there for books in encrypted folders;
  reading aloud is, with voices that stay on the device. Scripts in a book never run, and
  copy-protected (DRM) books can't be opened.
- **The Books page.** *Books* in the side panel (under *More* when there's no room for it) shows every book in your notes
  with its cover, and how far you are, on whichever device you read last. The ones you're reading are at the top, to go straight on.
  Tap a cover to open the note the book is in, at the book. Sort by last read, title, author, genre, rating, how far you are or
  date added (choose it again to turn it around); show only the ones you're reading, haven't started or have finished, or one
  genre; search title, author, series and genre. A book's *⋯* has your stars, *Mark as finished* (a book counts as finished
  by itself at 98%), and its series and genres. *Add* imports files or takes books from Calibre. Titles, covers and
  genres come from the book, or from Calibre with its stars; older books get theirs while the page is open. PDFs are on it when they
  came from Calibre, without reading progress. Books in locked folders show once you unlock them.
- **Your place in KOReader too.** Read a book on a Kindle, Kobo or other e-reader with KOReader, and go on in Nodaro where
  you stopped, and the other way round. Turn it on in *Settings › Sharing & backups › KOReader*, which gives the address,
  name and password for KOReader's own *Progress sync*. The book has to be in your notes as well. The same file is recognised by itself;
  for another copy of it, you choose once which book it is (Settings lists what KOReader asked for, and why it got nothing). EPUBs go to the paragraph, comics (CBZ) to the page; for Kindle files and
  FB2 only the e-reader's progress comes to Nodaro, as a percentage. Not for PDFs, or books in encrypted folders. Tick *Also download my books and newspapers there*, and KOReader (or
  another app that reads OPDS catalogs) can fetch the books in your notes too, with the same name and password; locked and encrypted folders are left out. See the guide *Reading progress with KOReader*.
- **Your own newspaper.** Add the websites and blogs you follow in *Settings › Sharing & backups › Newspaper* (or the feeds
  another news reader exported, as OPML), and Nodaro gathers what's new into a newspaper: a front page, then the whole articles with
  their pictures, without the menus and adverts around them. It's a book in your notes, so you can highlight in it, have it read
  aloud, and read it offline or on an e-reader through KOReader. Make one when you like, or have one ready at the hour and on the days you
  choose, with your to-dos for the day on the front page if you want. *Add to my newspaper* in the browser clipper, the iPhone's share sheet
  or *Import › Web* saves a page to read in the next one, without making a note of it. It uses no AI. Old ones are put in Recently Deleted by themselves, and deleted for good a month later,
  unless you wrote or marked something in them. Articles behind a paywall are only as long as the site gives them. See the guide *Your own newspaper*.
- **File library.** Point your server at a big folder (a city's as-builts, a company's drawings, years of records) and
  search it in the app, without importing it: every file is found by its name and folders within minutes, and by
  the words on its pages once your server has read them, scanned sheets too. Narrow a search down by folder, kind of work (water,
  storm sewer, streets…) and year, which are taken from the names of files and folders. A PDF opens at the page your words
  are on. The files stay where they are, unchanged, and a device only gets the ones you open. It's in the sidebar and ⌘K once it's set up;
  *Settings › Sharing & backups › File library* says how. See [`docs/SERVER.md`](SERVER.md#a-file-library).
- **Your Calibre library.** Enter your Calibre server's address and login once, in *Settings › Sharing & backups*
  (Calibre's own content server, or Calibre-Web), and *Import* gets a **Calibre** tab: browse by what's new, author or
  series, search, and import a book into the folder you're in. EPUB is taken when a book comes in several formats; a PDF
  is kept as a file. The login stays on your Nodaro server, which fetches the catalogue and the books.
- **Flash cards.** A deck sits in a note: write cards, import them (Anki, Quizlet, CSV) or have your AI make them, and study
  the ones that are due. *Flash cards* in the side panel, once you have a deck, shows how many are due and studies them from
  **every note in one go**; *Study flash cards* in a folder's *⋯* menu does it for that folder. Each answer is saved in the card's own
  deck. Cards to repeat come first, then at most 20 new ones a day (counted on each device), with a button for more. **When a card
  comes back** is worked out for each card from how you answered it (FSRS, the method Anki offers): days at first, later months or
  years. *Settings › General › Flash cards* sets how many to still remember by then, 90 out of 100 unless you change it. Cards you
  studied before go on from where they were, and an Anki package brings its timing along. It works
  offline and without AI. **Cards from what you're reading:** select text in a note and press *Flash cards* (in the toolbar, or
  *More formatting* on a phone), choose *Cards* for selected words in a book, or *Flash cards* on a file whose text has been read, like
  a PDF, and select the part. Write the card, hide words in the text, or have your AI make some from just that text. While you
  study, *Where it's from* goes back to that text, page of the book or file. Left out of a session: locked folders until you unlock them, read-only notes, templates and Recently Deleted.
- **Highlights & words.** Everything you highlighted, in every note and book, on one page: *Highlights* in the side panel (once
  you have some), ⌘K, or a place in the phone's bar. Search it, show one colour, or *Shuffle* it to come across what you'd forgotten; tap
  a highlight to go back to its place. Make flash cards or a quiz from one, or from all of a note's or a book's. *Sum up with AI* makes a
  summary of the highlights shown, each point linked to its passage, to keep as a note if you like.
  **Words to remember:** select a word in a note (or put the cursor in it) or in a book and press *Save word*. It's kept with the
  sentence it was in, and your AI says what it means there. The *Words* tab lists them, to study, change or remove. Each is a flash card in a deck
  called *Words* in the note or book's note it's from, so words come up with your other cards too. Without an AI, and in encrypted
  folders, you write the meaning yourself. Archived notes, templates and locked folders are left out.
- **Quizzes.** Test yourself right in a note, and get graded. Add a quiz with ⌘K, *Add a quiz*, or *More formatting* on a phone;
  or press *Quiz* on a deck to make one of its cards, which needs no AI. Questions have choices, one or more of them right, or are answered in your own
  words. Write them yourself, or have your AI make them from a topic, a note, a folder, or text you select in a note or a book (*Flash cards*, or *Cards* in a book, then *Quiz*).
  Choices are marked at once, also offline. Your AI marks what you wrote, with a word on what was missing, and you can always change a
  mark; without an AI, you compare and mark it yourself. Afterwards, take only what you missed again, or make it into flash cards. The
  last ten results stay with the quiz. **For a class:** *Questions* prints the quiz with room to answer, and the answers on a page of their own. A
  note shared by link shows the questions, never the answers. In an encrypted note, AI doesn't see the quiz.
- **A quiz after each chapter.** While you read a book, Nodaro can check how much of it stuck. Switch on *Offer a quiz after each
  chapter* under the sparkles button in the book (per book, on all your devices). After the first chapter you read, it asks once whether you want it. When you've read a chapter to its end, a small card under the page
  offers a short quiz: *Start*, *Later*, or read on and it goes away. Only *Start* asks your AI, which reads that chapter alone;
  you read on meanwhile, and the card comes back when the quiz is ready. You take it over the page, and it's marked at once. *Contents* shows each chapter's
  last result, marks what you left for later, and has a quiz for any chapter, also with the offer switched off. The quizzes are ordinary ones, in the
  book's note. Skipping or leafing through a chapter offers nothing. Needs an AI on your server and a book with a table of contents. In a book with
  fixed pages the quizzes are there, but aren't offered by themselves; not for books in an encrypted folder.
- **Presenting.** *Present* in a note's *⋯* menu shows it as slides over the whole screen: the title first, then a new slide at each
  heading, or, if the note has dividers, at each divider. To choose where a slide ends, type `/` and *End the slide here*. *Slide
  layout* (also in `/`) sets one slide's look: top to bottom, picture beside text, two columns, big picture or big words; without it,
  Nodaro picks by what's on the slide. *Speaker notes* are a box in the note for what you want to say: they're left out of slides,
  shared pages, print and books. On a computer, the notes button (*S*) opens a second window only you look at, with your notes, this
  slide and the next, and the time; move the slides to the other screen and press *F*. Text is sized to fit. In the *⋯* menu of a folder read in order, it presents all its
  notes, one after the other: a lecture in parts. Go on with the arrows, space, a clicker, a tap or swipe, or a game controller. There's a red dot to point
  with (*L*, or the controller's right stick), a pen to draw on the slide (*D*; it isn't kept), and a dark screen (*B*). *Esc* stops.
- **PowerPoint.** With a server connected, import a .pptx through *Import › Documents* into an unencrypted folder.
  The note keeps the original file, slide breaks and speaker notes. The original stays off public links because it can contain
  private notes. Choose *⋯ › Export › Export PowerPoint* to save a note as a .pptx with editable text and tables, pictures
  and speaker notes. It uses a simple layout. Themes, animations and exact positions don't carry over.
- **Phone remote.** Present the same synced note or folder on both devices. In *Phone remote*, choose *Allow phone* on
  the screen, then *Join* on your signed-in phone. Use Next and Back, draw on the preview, or choose *Tilt* and allow
  motion access over HTTPS. Hold the phone comfortably and tap *Re-centre*. You can also drag the pointer on the preview.
  *Leave* disconnects the phone. *Stop* ends the talk.
- **Controller and keyboard.** Use an Xbox, PlayStation, Switch or 8BitDo controller: the D-pad or left
  stick moves a ring from button to button (up and down stay in the column you're in), A presses, B goes back, the right stick scrolls, the
  shoulder buttons go to the next page, note or tab, and the triggers zoom. Flash cards and books can
  be used with it entirely. Choose other buttons in *Settings › General › Controller & keyboard*.
  Without a mouse, Tab, the arrows and Enter work in the lists and menus, F6 goes to the next part of
  the screen, and `?` lists every key and button. *Text size in notes* is in the same settings.
- **Undo** is always one tap away, in the toolbar and in the drawing tools. Text and ink share one
  undo history.
- **Search everything.** One search covers typed text, handwriting (recognised automatically),
  text in images, screenshots and charts, PDFs, and audio transcripts. Search works offline too,
  forgives typos, and – with an embedding model – also finds notes **by meaning** ("safety
  equipment" finds "safety glasses"). *Find* in a note (⌘F) highlights matches inside handwriting,
  pictures and transcripts, and can replace text.
- **Organise and connect.** `#tags` (with a Tags section in the sidebar), `[[links]]` between notes
  with *Linked from* at the bottom of each, templates (*Save as template*, then *New from template*),
  version history to look back at or restore any earlier state, and pinned notes.
- **Drag a note in to link it.** Drag a note from the side panel (the notes list, Pinned, search results or Recently opened)
  into a note's text: a link to it goes right where you let go.
- **Insert with a slash.** Type `/` at the start of a line or after a space, then type to narrow the
  choices. Tap one or use the arrows and Enter. Escape keeps what you typed. To include saved text,
  open the ⋯ menu of a template and choose *Piece of text (/)*. Encrypted pieces stay within their
  encrypted folder. Turn the menu off in Settings › General.
- **Coloured boxes.** Note, Tip, Important and Warning boxes for what shouldn't be missed: type `/` and the name,
  choose *Coloured box* in the text styles, or type `> [!WARNING]` as on GitHub and in Obsidian. Words after it are the box's
  title. Tap the name to change the kind. Boxes come along in Markdown, shared pages, print, books and slides, and the
  warning boxes of imported web manuals stay boxes.
- **Read-only notes and folders.** Lock a note or a whole folder so you can't change it by
  accident: the editing toolbar goes away until you switch it off again in the ⋯ menu.
- **Import from the web.** Paste a link: an article, guide or manual becomes a note with its
  headings, lists, tables, code and pictures – or a whole multi-page guide becomes a folder of notes.
  A PDF manual can be split at its chapters, with a *Contents* note linking them. *Check for
  updates* fetches the page again later and brings the note up to date. Rule numbers in a manual
  ("G301") are searchable and linkable.
- **Import documents.** *Import › Documents*: Word, Excel, PowerPoint, OpenDocument, PDF, RTF, HTML,
  CSV and text files become notes you can edit – headings, lists, tables, links and pictures kept; a
  spreadsheet as tables, a presentation a section per slide. With LibreOffice on the server, older
  Office files (.doc, .xls, .ppt) and Apple's Pages, Numbers and Keynote too. The original file stays under
  the note's title, to open or save (delete it there if you don't need it); plain text and code are in the note word for word, so
  they aren't kept twice. Anything else is kept as a file you can open.
- **Quote a PDF with its page.** Select words in a PDF and *Quote in note* puts them in the note beside it (or the file's own note) as a
  quote, with a link that opens the PDF at that page; *Copy* does the same for pasting elsewhere. The page number is the one printed on
  the page when the PDF says it. In the iPhone and iPad app, open the PDF with *Quote* for this.
- **Files open in the app.** *Open* on a file shows PDFs (select text in one to make flash cards), pictures, video, audio,
  web pages and text in a browser without leaving Nodaro; the iPhone and iPad app uses Quick Look, which also shows Word, Excel and
  PowerPoint. In a browser those are downloaded. A web page is shown without its scripts, and nothing in it is loaded from the internet.
- **Import photos of pages.** Take or pick photos and say what they are – or let *Auto* work it out:
  a **recipe** (a meal-kit card, a cookbook page, the back of a box), **handwriting**, a **printed
  page** (book, magazine, newspaper), **directions** (a trail guide, instructions), or just a
  **general note**. Photos taken sideways or upside down are turned the right way up. On the iPhone
  and iPad, Apple's text recognition reads them on the device; from a browser, the server reads the
  print with Tesseract and checks small print like fractions with your vision model.
- **Recipes and cook mode.** Recipes (from photos or web pages) are set out with servings, times,
  ingredients to tick off and numbered steps; amounts for a different number of people, equipment
  and pantry items go into notes. **Cook mode** shows every step as a tile with its ingredients, or
  one step at a time, big, with the screen kept on.
- **Share folders with others.** Give someone a read-only link to a folder (*⋯ › Share folder…*):
  they see everything in it – notes, pictures, recordings, files – always up to date, with cook mode
  on recipes. Each person gets their own link, with an optional passcode, and shared links are
  served on a separate port that exposes nothing else of your server. See
  [`docs/setup/Sharing folders.md`](setup/Sharing%20folders.md).
- **AI.** *Convert to text* turns a drawing (or just the writing you lasso) into clean typed text.
  *Compile* turns a whole note, handwriting and typing, into a tidy new document. *Summarise*,
  *Extract to-dos* and *Clean up wording* work on any note. *Ask your notes* (or *Ask about this
  note*, or *Ask this folder*) answers from your own notes as it's written, with sources that open
  at the passage it used, and follow-up questions. On a computer or iPad the chat sits beside the note
  (drag its edge to resize) and stays open as you move between notes; on iPhone, swipe in from the
  right edge (with several tabs open, the edges go through the tabs first, in the order of the tab bar:
  hold a tab and drag it to move it, or just drag it with a mouse; from the chat, the right edge goes on to the
  workspace and back, and a note's right edge opens whichever of the two you used last;
  the left edge goes straight back to the note from either). *Chats* in the sidebar lists every chat – about all your notes, a folder or a note –
  to carry on any of them. Switch a note's chat to *Edit* and tell it what to change – "make the
  groceries a checklist", "put these steps in order" – and it changes the note; *Revert* puts back
  exactly what it changed. Under each note, *Related notes* are found by meaning.
- **AI that gets better at your words.** Names and terms you list (*Settings › Handwriting &
  speech › Your words*) are spelled right in handwriting and transcripts, and a word you correct
  after a job is remembered for next time. Uncertain words are marked for you to check.
- **AI that keeps working.** Each AI task has its own list of agents: if one fails, the next takes
  over. A health check shows which agents and models are reachable and what's loaded on the GPU
  (one card or several), a test bench compares models on your own samples, and a monthly spending
  cap guards a Claude API key.
- **Meetings.** *New meeting* (the people icon above the note list) makes a meeting note and starts
  recording; when you stop, you get a summary, decisions and action items with due dates (and the next
  meeting, when one was agreed), each point linked to where it was said in the recording. With the speaker service, the transcript is
  told apart by voice, and voices you've named are recognised in later meetings.
- **Every day and week.** *Tasks* lists every to-do in every note; the ones for AI are
  under its *AI* tab only, numbered in the order they're taken, with a coloured symbol for each priority
  (Force, High, Normal, Low). Drag one by its number to move it; its *⋯* sets the priority or a pause before it. *Claude model…* (*Model…* on Codex or another provider) in a to-do's own menu
  picks the model an automation uses for it; on Auto, an automation that plans first can let Claude choose one per to-do. Automations can run on Codex (ChatGPT) too, on a Claude API key with a limit per run and per month, and on Ollama, OpenRouter, LM Studio or vLLM, with a short list of the models you allow (Codex too). The workspace shows the tokens and money they used, and they can look that up themselves for a report. Each session starts small (at most 9,500 characters of your context notes, the newest project memory and the next to-dos) and is told to keep what it reads lean. A project can also watch its GitHub: new issues are judged by the project's AI, which can only read the project's files, and filed as questions to you, failed workflow runs as to-dos. Your dated to-dos can appear in Apple or
  Google Calendar (*Settings › Calendar & weekly digest*), and a weekly digest note sums up the
  week. In the Calendar, *Move all to…* puts everything overdue on another day in one step (repeating to-dos stay), and
  to-dos that end with a length (“30 min”, “1h 30m”) are added up, so you see how much a day already holds.
  Everything you set up about a project's automations is on a page of its own (*Workspace › Automations › Set up*): *Who does
  what*, *Automations*, *Usage limits* and *GitHub*. The side panel shows what's running and has *Run now* and *Watch*.
  An automation starts when a to-do is Ready for AI, every so often, or at a set time on the days you choose; *Try it once* has AI say what it would do before you switch it on.
  By themselves, a project's automations run one at a time (a timer that comes due waits for the run going, then goes
  next), and an AI can't take over a to-do another run is on; *Run now* still starts one beside another.
  **Who does what** (on that page, with who takes your to-dos and the switch to the other AI at a limit): name a kind of job (3D models, game code, documents) and give it its own AI and
  model, and optionally another for when that one is at its limit. Choose the kind in a to-do's menu (*Kind of job…*); the automation
  that takes the to-dos still says when it runs and what it may do, and everything without a kind uses its own AI.
- **Board.** *Use as a project* in a folder's *⋯* menu gives that folder, its subfolders and their notes a board; other
  folders don't have one. Open it with the board symbol beside the folder, or *Board…* in the *⋯* menu of the folder or one
  of its notes. It shows the to-dos as cards in *To do*, *Doing*, *Waiting* and *Done*; the button at the top right renames
  these for the project and adds columns of your own. Drag a card, or use its *⋯*, to move it; *Done* ticks it
  in its note. To-dos handed to AI are there too and move by themselves as the AI works on them. A card's
  coloured edge and label say how it's going, in the same colours as in the notes. Cards start closed: tap one for its full
  text, what the AI says or what it waits for, and *Open in note*. Tap a column's heading to fold it (*Done* starts folded).
  On a phone the columns are stacked, with their counts on top: tap one to go to it.
- **Flow.** Beside a project's board (*Flow* at the top, or *Flow…* in the *⋯* menu of a folder or note): its to-dos as boxes
  with lines from each to what comes after it, left to right, or top to bottom on a phone. *Do these first* lists the ones
  that hold others up until you finish them, answer the AI or take them over, with how many wait. Tap a to-do to light up
  everything before and after it, *Mark done* or *Open in note*. Drag from the dot of one to another to say it comes after it;
  tap a line to remove it. To-dos without links are in a list beside it. Linking never hands a to-do to AI, but one that is
  with AI starts only when what it comes after is finished.
- **What came from what.** A to-do that AI made others from, or that came from one, has a button: *3 to-dos made from this ·
  1 done*. It opens just those as a tree, wherever they are: the to-do or plan they came from, the steps and follow-ups made from
  it, how each is going, and what waits for what. Dotted lines mean made from, plain ones mean comes after. A plan that AI split into
  to-dos has the button at its top. *Show related to-dos* in an AI to-do's menu opens it too.
- **Timeline.** For a project with dates that depend on each other: *Use a timeline* in the project folder's *⋯* menu adds a
  timeline (Gantt chart) beside its board, for that project and its subfolders only. Each to-do is a bar from its start to
  its due date, in the board's colours; to-dos without dates are in a list beside the chart. Tap one to set its dates and
  what it *comes after*, which draws an arrow between them; with a mouse, drag a bar or one of its ends. An arrow is red
  when a to-do starts before one it comes after is finished. Switching it off keeps the dates and links.
- **Notes in order.** For a book, a song, a course or a script in parts: *Read in order* in a folder's (or binder's) *⋯* menu
  numbers its notes, and its subfolders become its parts (they come before the notes beside them). Drag notes into order, or use
  *Move up*, *Move down* and *New note after this* in a note's *⋯* menu; new notes go to the end. *Read as one page* shows
  them one after the other, with contents, and the pencil beside a title opens just that note to change it. The same page
  prints everything as one document or PDF, or exports one Markdown file with its pictures, or an **EPUB** for e-readers: you choose the
  title, author and cover (a picture or drawing from the notes, or one of your own), each note is a chapter and each subfolder a part.
  It's made on your device, and photos in it don't carry their location. Under each note are the ones
  before and after it. AI apps list such a folder in its order too. Locked parts are left out until you unlock them.
- **Word count.** Hidden until you switch it on: *Word count…* in a note's *⋯* menu, or in the *⋯* menu of a folder read in
  order, which counts each of its notes and all of them together. Set a goal and a line fills up as you get there. It counts what you typed,
  titles too; not handwriting, recordings, code or flash cards. Encrypted notes are counted on the device while they're unlocked.
- **Jobs.** Every AI request and processing step is a job in one queue on the server (one at a
  time, so a local GPU isn't overloaded; videos go beside them). *Jobs* in the sidebar shows what's running and for how
  long, which model is working on it, what's waiting and what finished – with links to the
  results and full error messages. Cancel, pause, run next, retry, remove a result, or redo a
  job with extra instructions ("it's a shopping list", "keep my bullet points") to replace its
  result. Jobs finish even if you close the app: the server writes the results into the note.
- **Notifications.** *Settings › Notifications*: a notification when a job you started finishes
  or fails, even with the app closed. With a paid Apple developer account your server sends them
  straight through Apple, like any other app's (see *Notifications from your server* in [the iPhone and iPad app](IOS.md));
  otherwise through the free [ntfy](https://ntfy.sh) app, the Home Assistant companion app, or a
  webhook. Tapping one opens the note (or the answer, for *Ask your notes*).
- **Backups you can restore.** Scheduled snapshots, plus a plain Markdown copy of every note.
  *Settings › Backups* shows what changed since each backup and restores one note or everything;
  each note's current state goes into its version history first. Once a month the server reads
  its newest backup back as a restore would (*Check it restores* does it now) and says if anything
  is wrong. An *offsite copy* of each backup
  can go to another disk or S3-compatible storage (Backblaze B2, Wasabi, R2…), encrypted if you
  like.
- **Never locked in.** *Settings › Export & import*: every note as Markdown in its folders, with
  pictures, files and drawings, in one zip. It imports Markdown or zips back, including from
  Obsidian, Bear and Notion, with folders, checklists, tables and `[[links]]` – and documents, as above.
- **Packages.** A folder's *⋯ › Make a package…* turns it, with its subfolders, into one file to give to
  anyone with Nodaro: a course, a set of recipes, a training plan. Notes, flash cards, quizzes, drawings,
  3D models, trackers, pictures and files come along; your own progress only if you say so, and folders
  with a password never. *Import* shows who made a package and what's in it first, then makes a new folder
  of it. A package can't change what you have, and nothing in its folder is
  context or a skill for your AI (move a note out of it for that).
  *Make a link* in the same window keeps the package on your server, for anyone with the link to download; *Put this
  version on the link* replaces it, and *Settings › Sharing & backups* lists and stops these links. There's no public list.
  *Updating:* import a newer version and Nodaro offers to put it in the folder made from the older one. Notes you
  didn't change get the new text, with your ticks, card schedules and quiz results kept; a note you did change stays,
  with the new version beside it; what you deleted stays deleted, and what you added stays. Folders imported before
  this came can't be updated: import the newer version as a new folder once. With a server, the device has to be in
  step with it first; what another device wrote offline and hasn't sent yet can't be taken into account.
- **Lessons and games in a note.** Type `/lesson` (or the toolbar's *˅ › Lesson or game*): a periodic table game, a brain
  to explore, or a web page of your own, as one `.html` file with everything in it. It starts when you tap it,
  in the note or full screen, works offline, and comes along in a package. It runs closed off: it can't see your
  notes or your sign-in, or load anything from the internet. What you did in it isn't kept once it's stopped.
- **Hand a note to an AI.** *⋯ › Copy as Markdown* puts the whole note on the clipboard, with the
  text read from its handwriting, pictures and recordings written in, ready to paste into Claude or
  any chat. *⋯ › Export Markdown* brings the pictures, drawings and files along: on iPhone and iPad
  the share sheet sends the note and each picture straight to the Claude app (or Files, AirDrop…);
  on a computer you get a zip of the note and its files, to drag into a chat.
- **AI apps read your notes (MCP).** Connect Claude Code, Claude Desktop or any MCP app in *Settings ›
  AI agents*: it can list, search and read your notes – pictures and drawings as images – while it
  works, with nothing to paste. Each app has its own key that sees only the folders you choose
  (never password-protected ones). Mark a to-do **Ready for AI** (the robot beside it) and the app can
  claim it, work on it and report back in the note – done, dropped or a question for you – with a
  version saved first and a notification when it's done. Pictures go right into a to-do: paste them in its text, use the
  toolbar's photo button, or *Add photo or video* in its *⋯* menu. Each reply, theirs and yours, shows its day and time above it, and a
  result note says under its title when it was finished. The to-do being worked on stands out from those
  waiting: its card has a colour of its own, moving slowly down the left edge. To-dos can wait for others; *Tasks › AI*
  and the Workspace's *Jobs* list what's running now first, then what only you can settle under *Held up by you* (a question, a to-do no AI has, one it
  dropped, and in *Tasks › AI* a paused or stopped queue), the one holding up most first, with its fix beside it. When an AI asks you
  something, its likely answers are buttons under the question, with the one it suggests marked: tap one or write your own, then send.
  A to-do an AI files for you to decide on is a card marked *Waiting for your go-ahead*: *Do it* hands it to AI, *Ask about this*
  gets an answer first, *I’ll do it* makes it one of your own. They have a list of their own in *Tasks › AI* and are under *Waiting* on the board.
  Questions in a *Plan* note (under *Questions for you*) are answered the same way, and the plan is listed under *Waiting on you*
  until they are. Nothing left to say? *Mark as done* in the menu of any AI to-do (*Mark done* beside a question in those
  lists) checks it off without answering. What you can't do
  yet (a *For you*, or a question) can be put aside with *Save for later* and a reason: it moves to a folded *Saved for
  later* list in *Tasks › AI* and *Jobs* (*Saved for later* at their top, *Show* on the message, or ⌘K goes to it) and isn't counted as waiting on you, until *Bring back*. A link to a to-do follows it: moved to another note or
  put away, tapping the link still goes straight to it, and it shows the to-do's current text, with a tick once it's done.
  Make one with *Copy link* in a to-do's ⋯ menu, or type `[[` and pick the to-do. Links between notes keep only ids, so a new domain or IP never breaks them, and an
  address copied from an old one still opens here; *Settings › Sync & devices › Address for links* sets what links used elsewhere start with.
  *⋯ › AI to-dos › Keep AI to-dos sorted* keeps a note's AI to-dos in order by itself: what waits on you, what's being worked on,
  what's ready (in queue order), what waits for other to-dos, what you saved for later, then the finished ones. Your own to-dos keep their places, and the to-do you're in
  moves only once you leave it. Turning it on saves a version of the note first.
  Or give a to-do to **your own AI** on the server, which
  does it in the background the same way. Connected apps can ask your AI about your notes and hand it routine
  work, so it costs them none of their tokens. See
  [`docs/setup/AI apps (MCP).md`](setup/AI%20apps%20(MCP).md).
- **Pause all AI to-dos.** *Pause all* in *Tasks › AI* and *Jobs* stops every to-do handed to AI from starting, in every project, your own AI’s too; one that’s running
  finishes. While paused, a to-do’s ⋯ › *Run during the pause* lets it go ahead (several can). *Resume all* goes on with the rest. An AI app you drive yourself can still take to-dos.
- **Skills.** A skill is a note that tells AI how to do one kind of work: its title is the name, its first line says
  when to use it, the rest are the steps. Put it in a folder called “Skills” (at the top level, for every AI app; in a project's folder, for that
  project), or tag it `#ai-skill` in its first line or on a line of its own. AI sees only names and first lines until the work calls for one.
  *Settings › AI agents › Skills* lists yours and adds more from GitHub: enter a repository's address, read a
  skill, and add it. What's added is the text you read; its scripts and other files stay on GitHub, linked and never run. Your own AI
  on the server uses skills too: the one a to-do names, or the one it finds fitting. **By itself:** AI gets the likeliest skills with each
  to-do, and when it works out a way of doing something that will come up again, it saves the steps as a skill in the project's “Skills” folder
  (a switch in the same place turns that off). **Suggestions:** it doesn't replace a skill you wrote or edited, but can suggest a better version of it,
  and with the switch off it only suggests new ones too. A suggestion shows under the finished to-do and in Settings, to read, *Add* or say *No thanks*; no AI follows it before you add it.
  Skills not used for two months are listed there, each with a button to archive it (never by itself). **Which skill was used** is said under the
  to-do and in its *Stats*, and the list in Settings shows how often each was used and which ones AI wrote.
- **A workspace for your code, with Claude connected to your notes.** *Workspace* in the sidebar puts a
  project's files (browse, find, edit), terminal tabs that keep running (tmux), git's changes and
  pull request, and the project's notes on one screen, on a computer, iPad or phone. Claude in a
  project gets your notes about it as each session starts, keeps a memory note of what it learned
  (a short *Always true* part it gets every time, whose changes it suggests to you, and a diary it looks things up in),
  and can work on the project's to-dos. A project can have several repositories (*Make main* in Edit project changes which one it starts in), and works with Claude or with Codex (ChatGPT), as you choose. "To Claude" (or "To Codex") hands it a file, the lines you selected or a
  note. It works through a terminal on the server, which is off until you switch it on, has its own password and opens only
  over HTTPS. See [`docs/setup/Workspace.md`](setup/Workspace.md).
- **Run and preview.** A project's saved run command, on the server or on another of your computers, with
  the website or browser game it serves beside the code, also at a phone's size. Plain HTML files need no
  command. Previews open at an address of their own, so what you try out can't reach your notes.
  *Send to AI* makes a to-do of the page's errors and what the command said, once you've read the text.
- **3D models.** Describe something ("a phone stand, 80 mm wide") and your AI on the server designs
  it with [Sculta](https://github.com/wrong-nebula/sculta): a model in the note to turn round, change
  by describing the change, go back to any version of, and download as STL/3MF (printing) or STEP
  (CAD). Sculta installs and updates itself safely: *Settings › Add-ons*. See
  [`docs/setup/3D models.md`](setup/3D%20models.md).
- **Pictures.** Describe a picture in a note and Google Gemini ("Nano Banana") or OpenAI makes it, with
  your own key and a monthly spending limit. Add your own pictures to change or go by. See
  [`docs/setup/Pictures.md`](setup/Pictures.md).
- **Videos from notes.** *Make a video* in the *⋯* menu of a folder read in order: each note is a scene, made by Google
  Gemini from its text, its pictures and the notes it links to (a character, a place), with the price on the button. Make or redo one
  scene at a time, go back to any version, see which scenes changed since they were made, and join them into one video for
  free. *What’s sent* under a scene shows the words before anything is paid for, with *Copy prompt* to use them elsewhere
  (AI's “Written by” lines are left out), and a scene whose text speaks of another length than it's set to says so. See [`docs/setup/Videos from notes.md`](setup/Videos%20from%20notes.md).
- **A key per device.** *Settings › Devices*: give each device its own key and switch a lost one
  off on its own. Setup links connect a new device in one tap.
- **Fold a section.** The small arrow beside a heading hides everything under it, up to the next heading of the same size;
  tap it again to show it. Find, *Contents…* and links open the section they lead to, and so does writing in it. Folds
  are kept on each device (for a note in an encrypted folder, until the app closes); prints and shared links show everything.
- **Quick and versatile.** ⌘K runs any command or opens any note. *Contents…* in a note's ⋯ menu lists its headings: tap one to go there, or copy a link to it that you can paste into another note. In long notes, ⋯ has *Go to
  the bottom*, or *Back to the top* once you're there (also ⌘↓ and ⌘↑ when you aren't typing). Page Up and Page Down move a screen at a time. You can select several notes, or
  swipe a note for Move, Pin or Delete, and Undo is offered after each. Notes can have tables,
  due dates with a time for the reminder (`!friday 3pm`), repeating ones (`!every monday`) and a
  calendar. Folders can be *kept offline* (⋯ on a folder › *Keep offline on this device*): every picture, recording, file
  and book in them is downloaded ahead of time, and new ones by themselves soon after they're added. A single
  note can be shared as a **read-only link**. Saved searches can be pinned to the sidebar as
  smart folders, and folders can have a password (opened with Face ID in the app; if you forget it, *Forgot password?*
  sets a new one with your server's access token, unless the folder is, or once was, encrypted). A locked folder
  can also be **encrypted**: its notes and titles are encrypted on your devices, so the server only
  keeps what it can't read (no server search, AI or version history for that folder; its photos and
  files aren't encrypted yet). What the server had from its notes goes: earlier versions, AI job results
  and Ask chats. A chat that also covers other notes is kept up to the first answer that used one of them.
- **iPhone and iPad extras.** Scan documents with the camera, and add notes from the Home Screen or
  Lock Screen widget or from Siri and Shortcuts. Tap your handwriting to hear what was being said
  while you wrote it.

```
┌──────────────┐  ┌──────────────┐  ┌──────────────┐
│  iPhone app  │  │   iPad app   │  │ Web browser  │   each keeps a full local copy
│ (IndexedDB)  │  │ (IndexedDB)  │  │ (IndexedDB)  │   in IndexedDB and works offline
└──────┬───────┘  └──────┬───────┘  └──────┬───────┘
       │  Yjs updates over one WebSocket, when online
       └─────────────────┼─────────────────┘
                ┌────────▼─────────┐        ┌──────────────────────┐
                │  Nodaro server   │───────▶│ Claude API (optional)│
                │  (your Linux box)│        └──────────────────────┘
                │  SQLite + files  │        ┌──────────────────────┐
                │  search, backups │───────▶│ Ollama (optional)    │
                └──────────────────┘        └──────────────────────┘
```
