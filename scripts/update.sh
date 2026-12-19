#!/usr/bin/env bash
# Update a Nodaro server installed from git (Install the server.md, option A):
# get the newest code of `main`, build it, restart the service and check it came back.
#
#   sudo nodaro-update          # once this script has run once
#   sudo bash /opt/nodaro/scripts/update.sh
#
# Your notes (NODARO_DATA_DIR, /var/lib/nodaro) are never touched.
# The whole script is read before it runs, so pulling a new copy of it is safe.

main() {
  set -euo pipefail
  local dir branch before after port i
  dir="$(cd "$(dirname "$(readlink -f "${BASH_SOURCE[0]}")")/.." && pwd)"
  cd "$dir"
  say() { printf '\n\033[1m%s\033[0m\n' "$*"; }

  if [ "$(id -u)" -ne 0 ] && [ ! -w "$dir/.git" ]; then
    echo "Run it with sudo: sudo $0" >&2
    exit 1
  fi
  if [ ! -d .git ]; then
    echo "$dir isn't a git checkout. With Docker, update with: docker compose pull && docker compose up -d --build" >&2
    exit 1
  fi
  if [ -n "$(git status --porcelain --untracked-files=no)" ]; then
    echo "There are local changes to the code in $dir:" >&2
    git status --short --untracked-files=no >&2
    echo "Keep them with 'git stash' (or drop them with 'git checkout -- .') and run this again." >&2
    exit 1
  fi

  before="$(git rev-parse HEAD)"
  branch="$(git rev-parse --abbrev-ref HEAD)"
  say "Getting the newest code…"
  git fetch --prune origin
  if [ "$branch" != "main" ]; then
    echo "This server was on '$branch': moving it to 'main', where all the work now goes."
    git checkout -B main origin/main
  else
    git merge --ff-only origin/main
  fi
  after="$(git rev-parse HEAD)"
  # what's built may be older than the code (a `git pull` by hand): then build anyway
  local built stale=""
  built="$(sed -n 's/.*"commit":"\([0-9a-f]*\)".*/\1/p' apps/server/dist/build.json 2>/dev/null || true)"
  if [ "$built" != "$after" ] && [ "$before" = "$after" ]; then
    echo "The code is current but the server was built from ${built:-an older version}: building it."
    stale=1
    [ -n "$built" ] && before="$built"
  fi

  if [ "$before" = "$after" ] && [ -z "$stale" ] && [ "${1:-}" != "--rebuild" ]; then
    say "Already up to date: $(git log -1 --format='%h %s (%cd)' --date=short)"
    echo "(Run with --rebuild to build and restart anyway.)"
  else
    if [ "$before" != "$after" ] && git cat-file -e "$before^{commit}" 2>/dev/null; then
      say "What's new:"
      git log --oneline --no-decorate --max-count=30 "$before..$after"
    fi
    say "Installing and building…"
    npm ci --no-audit --no-fund
    npm run build

    # a server installed before the rename runs as the "reconnotes" service, with /etc/reconnotes.env
    local svc="" envfile=/etc/nodaro.env
    if command -v systemctl >/dev/null; then
      if systemctl cat nodaro >/dev/null 2>&1; then svc=nodaro
      elif systemctl cat reconnotes >/dev/null 2>&1; then svc=reconnotes; envfile=/etc/reconnotes.env
      fi
    fi
    if [ -n "$svc" ]; then
      say "Restarting…"
      systemctl restart "$svc"
      port="$(sed -n 's/^\(NODARO\|RECON\)_PORT=//p' "$envfile" 2>/dev/null | tail -1)"
      port="${port:-8787}"
      for i in $(seq 1 30); do
        if curl -fsS "http://127.0.0.1:$port/api/health" >/dev/null 2>&1; then break; fi
        sleep 1
      done
      if curl -fsS "http://127.0.0.1:$port/api/health" >/dev/null 2>&1; then
        echo "Running again on port $port."
      else
        echo "It didn't answer on port $port after 30 seconds. Its log:" >&2
        journalctl -u "$svc" -n 30 --no-pager >&2 || true
        exit 1
      fi
    else
      say "Built. Restart the server yourself – there's no 'nodaro' systemd service here."
    fi
  fi

  # the short commands for next time: this update, and the server's own (terminal-setup, https-setup, backup…)
  if [ "$(id -u)" -eq 0 ] && [ -d /usr/local/bin ]; then
    ln -sf "$dir/scripts/update.sh" /usr/local/bin/nodaro-update
    printf '#!/bin/sh\nexec node %s/apps/server/dist/index.js "$@"\n' "$dir" > /usr/local/bin/nodaro-server
    chmod 755 /usr/local/bin/nodaro-server
    # the old command names (before the app was renamed) keep working
    [ -L /usr/local/bin/reconnotes-update ] && ln -sf "$dir/scripts/update.sh" /usr/local/bin/reconnotes-update || true
    [ -e /usr/local/bin/reconnotes-server ] && ln -sf /usr/local/bin/nodaro-server /usr/local/bin/reconnotes-server || true
  fi
  say "Nodaro runs $(git log -1 --format='%h – %s (%cd)' --date=short)"
  echo "Next time: sudo nodaro-update. Reload the app on your devices to get the new version."
  # (after migrate-to-nodaro.sh, /opt/reconnotes is only a link and "reconnotes" an alias of nodaro.service)
  if { [ -d /opt/reconnotes ] && [ ! -L /opt/reconnotes ]; } || { command -v systemctl >/dev/null && ! systemctl cat nodaro >/dev/null 2>&1 && systemctl cat reconnotes >/dev/null 2>&1; }; then
    say "This server still uses the app's old name (Reconnotes) for its folders and service. It works as it is."
    echo "To move it to the Nodaro names once (notes and settings kept): sudo bash $dir/scripts/migrate-to-nodaro.sh"
  fi
}

main "$@"
