# Nodaro Clipper

A browser extension (Manifest V3; Chrome, Edge, Firefox 121+ and Safari) that saves the page you're on, or the part you've selected, into Nodaro.

Install and setup: [docs/setup/Browser clipper.md](../../docs/setup/Browser%20clipper.md).

How it works: it sends a `web-import` job (`POST /api/jobs`). The page's HTML, as the browser has it, goes as the job's base64 `file`, and `input.clip` is `'page'` or `'selection'`. The server reads that instead of fetching the address (`html`/`selection` in `apps/server/src/webImport.ts`). `GET /api/folders` fills the folder picker. "Add to my newspaper" sends only the address (`POST /api/newspaper/pages`). It signs in with a device key.

- `clip.js`: shared by everything: settings, server calls, reading the page (`grab`, run in the tab), sending.
- `popup.*`, `options.*`: the button's panel and the settings page.
- `background.js`: right-click menu, keyboard shortcut, notifications.

No build step. Edit, then reload it in `chrome://extensions`.
