# Browser clipper

The Nodaro Clipper is a browser extension for Chrome (and Edge, Brave, Arc), Firefox and Safari. On any web page, click its button, or right-click, to save the page as a note. If you've selected part of the page, it can save just that.

It uses the server's own web import, so a clipped page looks like one imported with **Import a page**: pictures downloaded, the site's menus and footer left out, and **Tidy with AI** if you want it. The difference is that the browser sends the page *as you see it*. So pages you're signed in to, and content a script fills in after the page loads, come across too.

## Install it

**The easy way:** in Nodaro, open *Settings › Sync & devices › Browser clipper*. It picks your browser and shows the steps. **Download the clipper** gives you a zip that's already connected: it carries your server's address and a key of its own (it shows under *Devices*, e.g. "Chrome clipper"), so there's nothing to type in. The same place has a **Save to Nodaro bookmark** that works in any browser, Safari and phones included, with nothing to install. It opens *Import a page* with the page you're on. The server fetches that page itself, so it has to be public.

By hand: the extension is in the repo at `extensions/clipper`. It has nothing to build.

**Chrome, Edge, Brave, Arc**

1. Open `chrome://extensions` and switch on **Developer mode** (top right).
2. Click **Load unpacked** and choose the `extensions/clipper` folder.
3. Pin it: the puzzle-piece button › pin **Nodaro Clipper**.

**Firefox**

- To try it: open `about:debugging#/runtime/this-firefox` › **Load Temporary Add-on…** and choose `extensions/clipper/manifest.json`. Firefox removes it when it quits.
- To keep it: sign it as an unlisted add-on at addons.mozilla.org (free). Zip the folder's contents (`cd extensions/clipper && zip -r ../nodaro-clipper.zip .`), upload it under *Submit a New Add-on › On your own*, and install the signed `.xpi` you get back. Needs Firefox 121 or later.

**Safari (Mac, iPhone, iPad)**

Safari extensions come inside an app. On a Mac with Xcode:

```bash
xcrun safari-web-extension-converter extensions/clipper --app-name "Nodaro Clipper" --bundle-identifier app.nodaro.clipper
```

Xcode opens the project. Run it once (choose *My Mac*). Then in Safari: *Settings › Extensions › Nodaro Clipper* › turn it on, and allow it on all websites (or "Ask"). To run your own unsigned build, first switch on *Develop › Allow Unsigned Extensions* (on newer Safari: *Settings › Developer*). The iPhone/iPad version needs the Xcode project's iOS target and an Apple developer account.

## Connect it

Downloaded from Settings, it's already connected (its `config.json` is read the first time). Otherwise its settings page opens the first time (later: right-click the button › **Options**). You can paste a device's **web link** (*Devices › Add a device › Copy web link*) into either box instead of typing the address and key.

1. In Nodaro: *Settings › Sync & devices › Devices › Add a device*. Name it after the browser, e.g. "Chrome clipper", and copy the key it shows.
2. In the clipper's settings, enter your server's address (the one your browser opens Nodaro at, like `https://notes.example.com` or `https://<server address>:8443`) and the key. Click **Save and test**.

Each browser gets its own key, so you can switch one off in *Devices* without touching the others. Use the HTTPS address if you have one. With plain `http://`, the page and the key travel unencrypted.

## Use it

- **The button:** shows the folder to save into (the last one is remembered) and **Tidy with AI**. With text selected on the page, **Save selection** is offered first; **Save page** saves the whole page. When the note is ready, **Open the note** links to it.
- **Right-click:** *Save page to Nodaro*, *Save selection to Nodaro*, or, on a link, *Save linked page to Nodaro* (the server fetches that page itself, so it must be public).
- **Add to my newspaper:** in the button's panel, or right-click a page or a link. You read the page in your next newspaper, and no note is made. Only its address is sent, so the page must be public. See [[Your own newspaper]].
- **Keyboard:** Alt+Shift+S saves the selection, or the page if nothing is selected. Change it at `chrome://extensions/shortcuts`, or in Firefox under *Add-ons › ⚙ › Manage Extension Shortcuts*.

Clips show in **Jobs** like any import. A selection is saved as it is: what you picked, nothing taken out. It says "Clipped from" the page. Whole pages can be checked for updates later like other imports, but selections can't: an update would bring in the whole page.

## Good to know

- Pictures are downloaded by the server. A picture that's only visible when you're signed in becomes a link instead.
- Password-protected folders aren't offered in the folder list.
- The extension asks for no access to your sites in advance. It reads a page only when you click its button, menu item or shortcut (the browser's "active tab" permission), and it sends only to your own server.
