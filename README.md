<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/brand/logo-dark.svg">
    <img src="docs/brand/logo-light.svg" alt="Nodaro" width="320">
  </picture>
</p>

<p align="center">
  <b>Notes for iPhone, iPad and the web that work offline, sync through your own server,<br>
  and use AI running on your own hardware (or Claude, if you like).</b>
</p>

<h3 align="center">
  <a href="https://www.nodaro.com">▶ Try the live demo at www.nodaro.com</a>
</h3>

<p align="center">
  The real app, filled with sample notes: write, draw, study flash cards, track workouts and see how the AI features work.<br>
  Nothing to install and no account. What you change stays in your own browser. (The AI answers there are written examples.)
</p>

<p align="center">
  <img width="800" alt="A note in Nodaro" src="https://github.com/user-attachments/assets/00c53302-e3fe-493b-867d-eff7bf68b89d" />
</p>

<p align="center">
  <img width="800" alt="Studying Flash Cards on iPad" src="https://github.com/user-attachments/assets/b744345b-b776-4d14-b6e9-049c20c95cd8" />
</p>

## What you get

- **Write, type and draw.** Apple Pencil ink, to-dos, tables and pictures in one note.
- **Always offline, never a lost edit.** Every device keeps a full copy. Edits made on two devices merge when they sync.
- **Search everything.** Typing, handwriting, photos, PDFs and recordings, even by meaning.
- **Bring anything in.** Web pages, PDFs, Office files, photos of pages and Markdown. Export it all as Markdown at any time.
- **AI on your terms.** Handwriting to text, summaries, meeting notes and "ask your notes", with Ollama and Whisper on your own GPU, or Claude.
- **Hand to-dos to AI.** Claude Code and other MCP apps can read your notes, work on to-dos you mark *Ready for AI*, and report back in the note.
- **A workspace for code.** A project's files, terminals, git and notes on one screen, from any device.
- **Backups you can restore,** shared folders and encrypted folders.

All the details: [docs/FEATURES.md](docs/FEATURES.md).

<p align="center">
  <img width="800" alt="Working on a project with Claude in the Workspace" src="https://github.com/user-attachments/assets/87152062-d555-48b8-9c52-e6f1a007ba1e" />
</p>

## Get started

You need a Linux machine with Docker. The server also serves the web app.

```bash
git clone https://github.com/seastwood/nodaro.git && cd nodaro
cp apps/server/.env.example .env
sed -i "s|^NODARO_TOKEN=.*|NODARO_TOKEN=$(openssl rand -base64 24)|" .env
docker compose up -d
grep NODARO_TOKEN .env        # the key your devices sign in with
```

This runs the published image, `ghcr.io/seastwood/nodaro` (Intel/AMD and ARM). Every other setting is optional and explained in `.env`. To update: `git pull && docker compose pull && docker compose up -d`.

Then:

1. Open `http://<your-server>:8787` in a browser and enter the token under **Settings**.
2. To use it on your phone or away from home, give it HTTPS. [Tailscale](https://tailscale.com) is the easiest: `tailscale serve 8787`.
3. Optional: add AI under **Settings › AI agents** (Ollama, Claude, or anything that speaks the OpenAI API).

Step-by-step guides come with the server as notes in a **Nodaro Setup** folder. They're also in [docs/setup](docs/setup): start with [Start here](docs/setup/Start%20here.md).

**No server?** The app works on its own too, and keeps everything on the device.

## More

| | |
| --- | --- |
| [Running the server](docs/SERVER.md) | Docker or systemd, HTTPS, server commands, AI agents, speech to text |
| [The iPhone and iPad app](docs/IOS.md) | Building with Xcode, share sheet, widgets, push notifications, iCloud backup |
| [How it works](docs/ARCHITECTURE.md) | Sync, conflict handling, ink, search and AI |
| [AI apps (MCP)](docs/setup/AI%20apps%20(MCP).md) | Connect Claude Code or Claude Desktop to your notes |
| [Workspace](docs/setup/Workspace.md) | Code, terminals and git in the app |

## Development

```bash
npm install
npm test                                   # unit and integration tests

export NODARO_TOKEN=$(npx tsx apps/server/src/index.ts gen-token)
npm run dev:server                         # server on http://localhost:8787
npm run dev:web                            # app on http://localhost:5173 (second terminal)
```

| Path | What it is |
| --- | --- |
| `packages/core` | Shared data model: folders, notes, ink, Markdown |
| `apps/server` | The sync, backup, search and AI server (Node.js, SQLite) |
| `apps/web` | The app (React + TipTap): browser, PWA, and the iOS app via Capacitor |
| `deploy/` | systemd unit and helper services |
| `docs/` | Setup guides and design notes |

`npm run build && npm run e2e` runs the browser tests. `npm run check` runs everything CI checks on a push; run it before you push. GitHub Actions runs every test, plus an iOS simulator build, on each push.

## License

MIT
