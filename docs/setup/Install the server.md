# Install the server

Nodaro runs on any Linux machine with Node.js 20 or newer, or with Docker. Every device syncs through it, and the AI runs on it.

## Option A: systemd (recommended)

1. Get the code and build it:

```bash
sudo git clone https://github.com/seastwood/nodaro /opt/nodaro
cd /opt/nodaro && sudo npm ci && sudo npm run build
```

2. Create the service user and the settings file:

```bash
sudo useradd --system --home /var/lib/nodaro --create-home nodaro
sudo cp apps/server/.env.example /etc/nodaro.env
sudo nano /etc/nodaro.env
```

Set `NODARO_TOKEN` to a long random secret (make one with `node apps/server/dist/index.js gen-token`). Every device needs it once, to connect.

3. Start it, now and at every boot:

```bash
sudo cp deploy/nodaro.service /etc/systemd/system/
sudo systemctl daemon-reload && sudo systemctl enable --now nodaro
```

4. Check it's running: `journalctl -u nodaro -n 20` shows "listening on http://0.0.0.0:8787". Open `http://<server address>:8787` in a browser: that's the app.

## Option B: Docker

```bash
git clone https://github.com/seastwood/nodaro && cd nodaro
cp apps/server/.env.example .env      # set NODARO_TOKEN
docker compose up -d
```

This runs the published image, `ghcr.io/seastwood/nodaro` (Intel/AMD and ARM). `.env` lists every setting with what it does and its default; only `NODARO_TOKEN` is required. Your notes are in the `data` folder next to `docker-compose.yml`, and backups in `backups`.

To update, run this in the same folder:

```bash
git pull && docker compose pull && docker compose up -d
```

If `git pull` stops because you changed `docker-compose.yml`: `git stash`, pull, `git stash pop`. To only open the ports to the machine itself, you don't need to change that file: set `NODARO_DOCKER_BIND=127.0.0.1:` in `.env`.

To build the image yourself instead: `docker compose up -d --build`.

Docker is the quickest way to try Nodaro. But a server in a container can't log in to its own machine, so **the terminal and the [[Workspace]] need option A**. Everything else works the same.

## Updating

This is for option A. With Docker, use the command above.

```bash
sudo nodaro-update
```

It gets the newest code of `main`, shows what's new, builds it, restarts the service and checks that it came back (with the log if it didn't). A server still on an old branch is moved to `main`. *Settings › Sync › Updates* shows which version the server runs and whether it's behind.

The first time, the command doesn't exist yet. Run the script once and it sets the command up:

```bash
cd /opt/nodaro && sudo git pull && sudo bash scripts/update.sh
```

The version check asks GitHub when you open that setting (or an AI app connects), and with *Ask me* or *Automatically* (below) every 10 minutes. `NODARO_UPDATE_CHECK=false` switches it off.

### Updating by itself

*Settings › Sync › Updates* has three choices: **Off** (only `sudo nodaro-update`), **Ask me** (the default: when a newer `main` has passed CI, the app shows *Update ready – Install*) and **Automatically** (it installs that by itself). The server runs as its own user and can't change its code, so a small root helper does it. Install it once:

```bash
sudo bash /opt/nodaro/scripts/install-autoupdate.sh      # --remove takes it away again
```

It adds `nodaro-autoupdate.service` (runs `scripts/auto-update.sh`), a `.path` unit that starts it as soon as the app asks, and a `.timer` that runs it every 5 minutes so the app knows it's there. An update only ever installs a commit that is on `origin/main` and whose CI checks all passed. The new version is built apart, in `/opt/nodaro/.next-build`, while the server keeps running, and is only switched in once it loads. The running build (its commit, `dist` folders and `node_modules`) is kept in `/opt/nodaro/.previous-build`. If the new server doesn't answer `/api/health` within 60 seconds, the previous build goes back by itself, and *Automatically* doesn't try that commit again. The updater also repairs on its next run, at most 5 minutes later: an update cut off by a reboot or power cut is undone, and a server that keeps failing to start gets the previous build back, or is built again (a server you stopped yourself is left alone). A server that runs but has stopped answering is restarted. Nothing is built while less than 1.5 GB of disk is free (the app warns from 2 GB down), and going back needs no room, so a full disk can't leave the server half updated. *Settings › Sync › Updates › Update history* shows what the updater did, with the server's log when it had to repair it (also in `/opt/nodaro/.git/nodaro-history.log`). *Roll back* in the app (or `sudo nodaro-autoupdate --rollback`) goes back to it by hand. Its log: `journalctl -u nodaro-autoupdate`. AI runs keep going while the server restarts, and the app picks them up again; an update only waits while one is just starting or saving its work. While runs are going, *Automatically* installs at most every 30 minutes (*Install* does it right away). For a private GitHub repo, set `NODARO_GITHUB_TOKEN` (a token that can read checks) in `/etc/nodaro.env` so the server can see CI.

Your notes live in `/var/lib/nodaro` (Docker: the `data` folder next to `docker-compose.yml`) and are untouched by updates.

### A server installed when the app was called Reconnotes

It keeps working as it is: the server also reads the old `RECON_*` settings, `/etc/reconnotes.env`, `/var/lib/reconnotes` and `reconnotes.db`, and `sudo reconnotes-update` still works. To move it to the Nodaro names once (notes and settings kept, nothing deleted):

```bash
sudo reconnotes-update                                  # gets the code with the script
sudo bash /opt/reconnotes/scripts/migrate-to-nodaro.sh
```

It moves `/opt/reconnotes` → `/opt/nodaro`, `/var/lib/reconnotes` → `/var/lib/nodaro`, `/etc/reconnotes.env` → `/etc/nodaro.env` (with `RECON_*` → `NODARO_*`), and the `reconnotes` service and user to `nodaro`. Your own changes to the service unit (and its drop-ins) are kept, with the new names. If the self-update helper is installed, it's pointed at the new folders.

The old names stay as aliases, so nothing that still uses them breaks: `/opt/reconnotes` and `/var/lib/reconnotes` become links to the new folders, `systemctl restart reconnotes` restarts `nodaro`, and `sudo reconnotes-update` still runs `nodaro-update`. The old env file and unit are kept as `*.reconnotes-old`. Running the script again does nothing. From then on: `sudo nodaro-update`.

If AI apps should see your videos (as stills), or you'll transcribe recordings with a Home Assistant Whisper server, also install ffmpeg: `sudo apt install ffmpeg`.

To import photos of printed pages (recipe cards, book pages) from a browser – Safari on a phone or a laptop – also install Tesseract: `sudo apt install tesseract-ocr`. It reads the print on your server, exactly and with where each word is, as the iPhone and iPad app does on the device; without it, your AI's vision model reads the photos, which is less exact with small print and fractions. The server finds it by itself (the log says "Tesseract found" when it starts). For pages in other languages, add their packs (e.g. `tesseract-ocr-fra`) and set `NODARO_TESSERACT_LANG=eng+fra`.

To import older Office files (.doc, .xls, .ppt) and Apple's Pages, Numbers and Keynote files as notes you can edit, also install LibreOffice without its desktop parts: `sudo apt install libreoffice-writer-nogui libreoffice-calc-nogui libreoffice-impress-nogui`. The server finds it by itself (or set `NODARO_SOFFICE` to the path of `soffice`). Word, Excel, PowerPoint, OpenDocument, PDF, RTF, HTML, CSV and text files are read without it.

Next: [[Connect your devices]].
