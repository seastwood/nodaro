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

## The same book in both

The book has to be in your notes too: import it from Calibre or as a file.

- **The same file** is recognised by itself. The surest way is to export the book from Nodaro's note and put that file on the e-reader.
- **Another copy** often differs a little, because Calibre writes its details into a book as it sends it. Read a page or two in KOReader, then go to *Settings › Sharing & backups › KOReader* in Nodaro: the book is listed there, and you choose which one it is. Once per book.
- **By title:** newer versions of KOReader have **Send document metadata** in the Progress sync menu. With that on, Nodaro finds the book by its title and author.

## What to expect

- EPUB: to the same paragraph, both ways. Comics (CBZ): to the page.
- Kindle files (AZW3, MOBI) and FB2: KOReader's progress shows in Nodaro as a percentage, but Nodaro's doesn't go to KOReader. Use EPUB if you can.
- PDFs, and books in encrypted folders (your server can't read those), aren't synced.
- Read without Wi-Fi: KOReader sends its place once it's connected again, without saying when you read. If you read further in Nodaro meanwhile, it goes back to the e-reader's place, with a button to return.
- Highlights and bookmarks stay where you made them.
