# Running the Nodaro server

Installing the server on Linux, reaching it from your phone, and setting up AI. The short version is in the [README](../README.md).

## Installing

Step-by-step setup guides (installing, connecting devices, HTTPS with a private certificate or
with your own domain via Cloudflare + pfSense + HAProxy, AI agents, backups) are in
[`docs/setup`](setup). They also come with the server: on first start they're added as notes
in a **Nodaro Setup** folder (each once; edit or delete them freely – an edited guide keeps your text, and a newer version arrives beside it).

You need Node.js 20 or newer (or Docker). Without Docker, also install `ffmpeg` if you'll let AI apps see your videos (as stills), join scenes into a video or transcribe
recordings with a Wyoming (Home Assistant) Whisper server, and `tesseract-ocr` to read photos of
printed pages imported from a browser: `sudo apt update && sudo apt install ffmpeg tesseract-ocr`.
(The Docker image already has both.) To import older Office files (.doc, .xls, .ppt) and Pages,
Numbers and Keynote files as notes, also install LibreOffice without its desktop parts:
`sudo apt install libreoffice-writer-nogui libreoffice-calc-nogui libreoffice-impress-nogui` – the
server finds `soffice` by itself (or set `NODARO_SOFFICE` to its path). Without it those still come in:
Pages, Numbers and Keynote as their preview, the rest as files.

### Option A: Docker

```bash
cp apps/server/.env.example .env      # set NODARO_TOKEN (and the AI options you want)
docker compose up -d
```

This runs the published image, `ghcr.io/seastwood/nodaro`, made for Intel/AMD and ARM from each
commit on `main` that passed CI. `latest` is the newest; every image is also tagged with its full
commit, to stay on one version. Your notes are in the `data` folder next to `docker-compose.yml`, backups in `backups`.

- **Update:** `docker compose pull && docker compose up -d` (with `git pull` first, to get changes to `docker-compose.yml` too).
  If `git pull` stops because you changed `docker-compose.yml`: `git stash`, pull, `git stash pop`.
- **Build it yourself:** `docker compose up -d --build`.
- **Without a clone:** the two files are enough:

```bash
mkdir nodaro && cd nodaro
curl -fsSLO https://raw.githubusercontent.com/seastwood/nodaro/main/docker-compose.yml
curl -fsSL https://raw.githubusercontent.com/seastwood/nodaro/main/apps/server/.env.example -o .env   # set NODARO_TOKEN
docker compose up -d
```

The image also serves the web app, so `http://your-server:8787` is the app itself. (The terminal
and the workspace need option B: a container can't log in to its own machine.)

### Option B: systemd

```bash
npm ci && npm run build
sudo useradd --system --home /var/lib/nodaro --create-home nodaro
sudo mkdir -p /opt/nodaro && sudo cp -r . /opt/nodaro
sudo cp apps/server/.env.example /etc/nodaro.env && sudo nano /etc/nodaro.env
sudo cp deploy/nodaro.service /etc/systemd/system/
sudo systemctl daemon-reload && sudo systemctl enable --now nodaro
```

### The terminal and workspace (optional)

On a systemd install (option B), with HTTPS set up (below), run one command:

```bash
sudo node /opt/nodaro/apps/server/dist/index.js terminal-setup yourname   # or: sudo nodaro-server terminal-setup yourname
```

It asks before each step. It makes the user if needed, installs the SSH server, sets the terminal's
password, installs tmux, git, `gh` and Claude Code, and restarts Nodaro. Then open **Workspace**
in the sidebar. Until everything is ready, it shows a checklist of what's left, with the command for
each item. Details:
[`docs/setup/Terminal in the app.md`](setup/Terminal%20in%20the%20app.md).

### Reaching the server from your phone

Use HTTPS anywhere outside your home network. The easiest options:

- **Tailscale** (recommended): install it on the server and your devices, then use
  `https://<machine>.<tailnet>.ts.net` (`tailscale serve 8787`).
- Or put it behind a reverse proxy such as Caddy:
  `notes.example.com { reverse_proxy localhost:8787 }`.

On your home LAN, plain `http://192.168.x.x:8787` also works.

#### HTTPS over WireGuard (or any private address)

Public certificate authorities won't issue certificates for private addresses like `10.8.0.1`,
so the server can make its own: a private certificate authority (CA) that only your devices trust.

```bash
cd /opt/nodaro/apps/server
sudo node dist/index.js https-setup   # finds the server's data folder; every address of this machine, WireGuard's first
#   or name them:  … https-setup 10.8.0.1 notes.home
sudo systemctl restart nodaro      # now also https on port 8443
```

Then, once per device:

1. Open `http://<address>:8787/ca.crt` in Safari and allow the download.
2. *Settings › General › VPN & Device Management ›* **Nodaro private CA** *› Install*, then
   *Settings › General › About › Certificate Trust Settings* › turn on **Nodaro private CA**. (Mac: open it in Keychain Access ›
   Trust › Always Trust.)
3. In Nodaro › Settings, change the server address to `https://<address>:8443`.

The certificate lasts 825 days (Apple's limit). Run `https-setup` again to renew it or add an
address; devices keep trusting the same CA. Keep `/var/lib/nodaro/tls/ca.key` private: whoever
has it can make certificates your devices trust. Have a domain of your own? Point a name at the
WireGuard address and get a Let's Encrypt certificate by DNS challenge (e.g. Caddy with a DNS
plugin), then set `NODARO_TLS_CERT` / `NODARO_TLS_KEY` – nothing to install on devices.

### Server commands

```bash
node apps/server/dist/index.js serve      # default
node apps/server/dist/index.js backup     # write a backup now (and its offsite copy)
NODARO_BACKUP_PASSPHRASE=… node apps/server/dist/index.js decrypt <folder>  # open an encrypted offsite copy
node apps/server/dist/index.js reindex    # rebuild the search index
node apps/server/dist/index.js gen-token  # print a random token
node apps/server/dist/index.js https-setup [address …]  # https for a private / WireGuard address
sudo node apps/server/dist/index.js terminal-setup <user>  # the terminal and workspace in the app
```

## AI agents

AI runs on the server and is configured in the app: **Settings › AI agents**. API keys are stored
on the server and never sent back to your devices.

- **Add as many agents as you like:** Claude (Anthropic API key), Ollama models on your network,
  or anything that speaks the OpenAI API (LM Studio, vLLM, llama.cpp server, OpenRouter, DeepSeek, Google Gemini, OpenAI).
- **Test connection** checks the address and model, lists the installed models to pick from,
  and explains common problems.
- **Enable or disable** an agent with its switch.
- **Choose who does what.** Each task has its own priority list:

| Task | What it does |
| --- | --- |
| Handwriting to text | *Convert to text*, plus automatic recognition so handwriting is searchable |
| Clean up converted text | Second pass: a general model fixes misread words, rejoins wrapped lines and tidies lists and headings. With no agent here, *Convert to text* uses a *Compile notes* text model that isn't also a handwriting reader |
| Text from images | Reads text in photos, screenshots and charts so search finds them |
| Text from PDFs | Extracts PDF text for search (Claude only) |
| Compile notes | Turns a whole note into a clean document; also sets out imported recipes and pages |
| Ask your notes | Answers questions from your notes (uses *Compile notes* agents when empty) |
| Audio to text | Transcribes recordings and meetings (a Whisper server; see *Audio to text* below) |
| Search by meaning | An embedding model (e.g. `nomic-embed-text`) for search by meaning, related notes and Ask |

  The first enabled agent in a list is tried first. If it fails (unreachable, timed out, wrong
  model, refused), the next one takes over automatically. The last error shows on the agent's
  card.
- **Reading style.** OCR models read letters well but lose page layout. With *line by line*
  (the default for non-Claude agents), Nodaro finds each written line, bullet and indent
  from your pen strokes, reads the lines one at a time and rebuilds the nested lists itself.
  Unchanged lines are not re-read. *Whole page* suits general vision models like Claude.
- Agents that can't read images still work for *Compile*: the server transcribes the
  handwriting with your handwriting agents first and hands them text.

- **The GPU.** On a small card, Nodaro unloads one model before loading the next so nothing
  runs half on the CPU. With more than one card (or a bigger one), models that fit stay loaded side
  by side. Run `deploy/gpu-stats.py` on the Ollama machine so it can see each card's memory (the
  *In memory* bar in *Jobs*); see the Speaches guide.

### Photos of pages

*Import › Photos of pages* reads photos of recipes, handwriting, printed pages and directions. In
the iPhone/iPad app the text is read on the device by Apple's text recognition. From a browser,
the server reads the print with [Tesseract](https://github.com/tesseract-ocr/tesseract)
(`sudo apt install tesseract-ocr`; the log says "Tesseract found" on start) – exact words with
where each one is, so columns and grids are read in order – and shows doubtful bits (small
fractions, tiny amounts) close up to your vision model. Without Tesseract, the vision model reads
the photos. A text model then sets the text out as a recipe, steps or a note, and what it writes is
checked against what was read, so nothing is made up. For pages in other languages, install their
packs (e.g. `tesseract-ocr-fra`) and set `NODARO_TESSERACT_LANG=eng+fra`.

### A file library

A big folder of files – a city's as-builts, say – can be searched in the app and opened from there, without importing it:

1. Put the folder in `/etc/nodaro.env`: `NODARO_FILE_LIBRARY=/mnt/asbuilts` (several: `/mnt/asbuilts|/mnt/surveys`).
2. `sudo apt install poppler-utils tesseract-ocr`, for the words in PDFs and on scans.
3. `sudo systemctl restart nodaro`

With Docker instead: add the folder under nodaro's `volumes` in `docker-compose.yml`, read-only
(`- /mnt/asbuilts:/library:ro`), put `NODARO_FILE_LIBRARY=/library` in `.env`, and run `docker compose up -d`. The image has the programs.

Nodaro's user has to be allowed to read the folder (`sudo -u nodaro ls /mnt/asbuilts` shows whether it is). The service can't see anything
under `/home`, so use another place. A network share is best mounted read-only: Nodaro never writes there.

File names and folders are searchable as soon as the folder is listed. After that the server reads what the pages say, the newest files
first and at the lowest priority. PDFs that have text go fast. A large scanned sheet can take up to a minute or so, so tens
of thousands of them take days or weeks; *Pause* is on the page, and `NODARO_FILE_LIBRARY_READERS=4` reads four files at
once on a machine with cores to spare. It looks for new, changed and deleted files every 6 hours.
A folder that's moved or renamed keeps what was read of its files.

Everyone who uses Nodaro with your key can open every file in the library, so leave out folders that not all of them may see. Word, Excel and PowerPoint files
are read too. CAD files (DWG, DXF) are found by name only. TIFFs are read, but most browsers can't show them:
they can be saved and opened in another app. The index is in `library/` in the data folder. It isn't in the backups, as it can be made again.

### Connecting your Ollama machine

Ollama only accepts connections from its own machine unless told otherwise. On the Ollama
machine:

```bash
sudo systemctl edit ollama
# add these two lines, then save:
# [Service]
# Environment="OLLAMA_HOST=0.0.0.0:11434"
sudo systemctl restart ollama
```

Then add an **Ollama** agent with the address `http://<ollama-machine-ip>:11434` and press
**Test connection**. If your OCR model works better with a short instruction, set one under
*Advanced › Handwriting prompt*.

### Audio to text

**Already running Home Assistant's Whisper (`wyoming-faster-whisper`)?** Use it: add an agent of
kind **Wyoming speech-to-text**, address `tcp://<whisper-ip>:10300` (find the port with
`ss -tlnp` on that machine) and press **Test connection**. The Nodaro server converts
recordings with `ffmpeg` (`sudo apt install ffmpeg`), and Home Assistant keeps working as before.

Every recording and audio file has a transcript (*Show transcript*), which search finds too. Its
**Transcribe** button reads the recording again and replaces that transcript – with the server's
**Audio to text** agents (any OpenAI-compatible speech-to-text server, or Wyoming) when there are
any, otherwise with Apple's speech recognition on the iPhone/iPad. The transcript says which made
it ("Transcribed by …"). Ollama and Claude can't transcribe audio.

**Meetings** are always transcribed by the server's Audio to text agent when there is one (Apple's
recognition is made for dictation, not a room of people – it's only used when the server can't).
The names and terms in *Settings › Handwriting & speech › Your words* are passed to Whisper as a hint, so it spells them
right; *Language spoken* (same page) tells it the language instead of it guessing. A word it still
mishears is fixed once – ⋯ → *Fix a misheard word…* – in one transcript or all of them, and new
transcripts come out fixed. Silences are skipped (no phrases made up in the quiet). A long meeting is
read in parts of about eight minutes, each written up, then put together – so the end of a long
meeting is covered as well as its start; a redo with the same transcript reuses each part's notes
and only puts them together again. With an embedding model (the one search by meaning uses, e.g.
`nomic-embed-text`) the meeting is also read by meaning: the parts are cut where the talk changes
subject, so a topic isn't split between two; a point worded differently from what was said still
counts as said (names and numbers are still checked); and its ▶ link goes to where it was meant. Each point in the notes gets a **▶ time** link to where it was
talked about in the recording (found by the words the point and the transcript share; it needs
the word times Whisper gives). While a recording plays, a slim player stays under the toolbar once
its own player scrolls out of view, and the transcript scrolls in its own box.

**New meeting** opens the meeting's note with an optional setup first: its name, who's there (people
from recent meetings are a tap away) – or just how many people, with no time for names – and the
agenda, then **Start recording** (or **Just record**). The number goes on the note's Attendees line
("Attendees: 6 people") and caps how many voices the speaker labels find; a recording's ⋯ → *How many
people spoke…* sets it afterwards and redoes the notes with the voices told apart again.
The names are Whisper's spelling hint; the notes follow the agenda. With the speaker service
(`deploy/diarize.py`, see the Speaches setup guide, step 13) the transcript is told apart by voice:
each turn is labelled, you name the voices with a tap, and the meeting notes say who said what.
A voice you've named is recognised in later recordings and named by itself; voices heard for only
a few seconds are folded into whoever was speaking around them.

**Settings › Prompts** shows what the AI is told for each kind of job, and lets you change it: the
parts of the meeting-notes prompt that decide what the notes say (what counts as a decision, an open
question, an action item), and your own standing instructions for meeting notes, handwriting,
pictures and PDFs, summaries, to-dos, clean-up and Ask (e.g. "We are FRC team 1234"). Each has
**Reset to default**. Also there: how long each part of a long meeting is, and whether the model
thinks before writing (better) or answers straight away (faster).

**Each top-level folder keeps to itself.** Voices you name, the people offered in a meeting's setup
and the words you fix in transcripts are learned per top-level folder (with its subfolders): people
from your *Work* folder are never looked for, offered or spelled in, say, a *Robotics* folder's
meetings. Notes outside any folder share their own.

A self-hosted Whisper server next to Nodaro. Without Docker (e.g. in an LXC container), follow
[`docs/setup/Speech to text with Speaches.md`](setup/Speech%20to%20text%20with%20Speaches.md),
which includes fixes for the usual GPU-library problems. With Docker (uses the GPU if Docker has access to it):

```bash
docker run -d --name speaches --restart unless-stopped --gpus all -p 8000:8000 \
  ghcr.io/speaches-ai/speaches:latest-cuda
# download a model once (use the :latest-cpu image instead if there's no NVIDIA GPU)
curl -X POST http://localhost:8000/v1/models/Systran/faster-whisper-small
```

Then add an agent: kind **OpenAI-compatible**, address `http://<server-ip>:8000/v1`, model
`Systran/faster-whisper-small` (or `-medium` / `deepdml/faster-whisper-large-v3-turbo-ct2` for
better accuracy).

Which model: for meetings, use **`deepdml/faster-whisper-large-v3-turbo-ct2`** – far more accurate
than *small* or *medium* on several people talking at a distance, and fast. It needs about 2 GB of
GPU memory (int8). On a small card (8 GB) an 8B language model may not fit beside it: Nodaro
notices and unloads Whisper first for that model (bigger cards keep both loaded). On an older NVIDIA card
(GTX 10-series) start the container with `-e WHISPER__COMPUTE_TYPE=int8`: those cards are slow at
16-bit maths. Without a GPU, use `Systran/faster-whisper-small` – large models are too slow on a CPU
for a long meeting. Agents whose model name contains "whisper" are put on *Audio to text*
automatically. OpenAI itself works too (`https://api.openai.com/v1`, model `whisper-1`).
With an agent set up, new recordings are also transcribed in the background so search finds
them. The old `NODARO_TRANSCRIBE_URL` setting is turned into such an agent on start.

Older setups that used `ANTHROPIC_API_KEY` / `NODARO_OLLAMA_*` environment variables are imported
as agents on first start; after that the app is in charge.
