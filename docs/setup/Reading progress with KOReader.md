# Reading progress with KOReader

Read a book on your Kindle, Kobo or other e-reader with KOReader, and Nodaro opens it where you stopped. Read on in Nodaro, and KOReader offers to go there.

Calibre isn't part of this: it hands out books, but doesn't take reading progress back from KOReader. Nodaro does that itself, through KOReader's own **Progress sync**.

## Set it up

1. In Nodaro: *Settings › Sharing & backups › KOReader* › **Turn on**. It shows an address, a name and a password. The password is shown only once; you can make a new one at any time.
2. On the e-reader, open a book in KOReader. Tap the top of the screen, then the tools menu (the wrench and screwdriver) › **Progress sync**.
3. **Custom sync server**: enter the address, like `https://notes.example.com/koreader`.
4. **Register / Login**: enter the name and password, and tap **Login** (not Register).
5. In the same menu, switch on **Automatically keep documents in sync**. KOReader may ask what to do with Wi-Fi: it can only sync while it's connected.

The e-reader has to be able to reach your server. If you use Nodaro through a VPN, that means your home Wi-Fi, with the server's address there, like `http://<server address>:8787/koreader`.

## Download your books there too

KOReader can also fetch the books and newspapers in your notes, so you don't have to copy files.

1. In Nodaro, under *Settings › Sharing & backups › KOReader*, tick **Also download my books and newspapers there**. It shows a catalog address, like `https://notes.example.com/koreader/opds`.
2. In KOReader's file browser, open the search menu (the magnifying glass) › **OPDS catalog**, tap the menu button at the top left, then **Add catalog**. Enter the address, and the same name and password as above.
3. Browse, tap a book and download it. It's the same file as in your notes, so your place in it is kept in both without matching anything.

For newspapers that arrive by themselves, add a second catalog with the address ending in `/papers`, and tick **Sync catalog** there. Choose a folder with **Set default sync folder** in the menu; after that, **Sync all catalogs** fetches the new ones.

Books in locked or encrypted folders aren't in the catalog. Whoever has the password can download the others, so use an `https` address outside your home.

## The same book in both

The book has to be in your notes too: import it from Calibre or as a file.

- **The same file** is recognised by itself. The surest way is to export the book from Nodaro's note and put that file on the e-reader.
- **Another copy** often differs a little, because Calibre writes its details into a book as it sends it. In KOReader, tap **Pull progress from other devices now** once (it says no progress was found). Then go to *Settings › Sharing & backups › KOReader* in Nodaro: the book is listed there, and you choose which one it is. Pull again, and it goes to your place. Once per book.
- **By file name:** with **Document matching method** set to *Filename* in the Progress sync menu, a file with the same name as in Nodaro is recognised, also when it differs inside.
- **By title:** newer versions of KOReader have **Send document metadata** in the Progress sync menu. With that on, Nodaro finds the book by its title and author.

## "No progress found for this document"

*Settings › Sharing & backups › KOReader* lists each book KOReader asked about, and why nothing was sent: most often Nodaro didn't know which book it is. If the copy on the e-reader was converted, its places can differ. Then download the book from Nodaro's catalog (above) instead.

## What to expect

- EPUB: to the same paragraph, both ways. Comics (CBZ): to the page.
- Kindle files (AZW3, MOBI) and FB2: KOReader's progress shows in Nodaro as a percentage, but Nodaro's doesn't go to KOReader. Use EPUB if you can.
- PDFs, and books in encrypted folders (your server can't read those), aren't synced.
- Read without Wi-Fi: KOReader sends its place once it's connected again, without saying when you read. If you read further in Nodaro meanwhile, it goes back to the e-reader's place, with a button to return.
- Highlights and bookmarks stay where you made them.
