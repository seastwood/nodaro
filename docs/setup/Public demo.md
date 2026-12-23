# Public demo

A Nodaro that anyone on the internet can open to try the app. Visitors get the real app, with a few sample notes. What they type, tick and draw stays **in their own browser**. The server only hands out the app's files.

## What demo mode locks down

`NODARO_DEMO=1` does all of this on the server itself, not just in the app:

- It answers only `GET` for the app's files and `/api/health`. Every other `/api` call (reading notes, writes, uploads, imports, machines, projects, AI, settings) gets **403**, even with the real token.
- It refuses sync, the terminal, MCP (AI apps), share links, the calendar feed and `/ca.crt`.
- It turns off the terminal, every AI provider, speech to text, uploads and the share port, whatever else `/etc/nodaro.env` says.
- It allows each visitor 600 requests a minute. Behind Cloudflare it uses `CF-Connecting-IP` to tell visitors apart.
- It updates itself from `main` (*Automatically*), because Settings can't be reached there.

In the app, a banner says it's the demo and offers the **Tour** and **Start over** (which wipes that browser's copy and brings back the sample notes).

## Set it up

Use a machine with no real notes on it. On that machine:

1. Install Nodaro as in [[Install the server]] (option A, systemd).
2. In `/etc/nodaro.env`, set:

```bash
NODARO_DEMO=1
NODARO_PORT=7599
NODARO_TOKEN=<any long random secret: nobody needs it>
# for a private GitHub repo, so the update check can read CI:
# NODARO_GITHUB_TOKEN=<read-only token>
```

3. `sudo systemctl restart nodaro`, then install the update helper once so it can keep itself up to date:

```bash
sudo bash /opt/nodaro/scripts/install-autoupdate.sh
```

4. Check it: `curl -s http://localhost:7599/api/health` shows `"demo":true`, and `curl -si http://localhost:7599/api/folders` shows `403`.

HAProxy only needs to forward HTTP to port 7599. HTTPS can end at Cloudflare or HAProxy. The demo has no WebSocket, so no extra proxy settings are needed.

## Keeping it up to date

There's nothing to do. Every 10 minutes the demo checks `main`, and once the newest commit has passed CI it installs it and restarts. A visitor's notes are in their browser, so a restart doesn't lose them. To update right away: `sudo nodaro-update`.
