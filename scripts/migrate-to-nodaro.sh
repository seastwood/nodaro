#!/usr/bin/env bash
# Move a server installed when the app was called Reconnotes to the Nodaro names, once:
#
#   /opt/reconnotes      → /opt/nodaro          (the code, a git checkout)
#   /var/lib/reconnotes  → /var/lib/nodaro      (your notes; reconnotes.db → nodaro.db)
#   /etc/reconnotes.env  → /etc/nodaro.env      (RECON_* settings → NODARO_*)
#   reconnotes.service   → nodaro.service, system user reconnotes → nodaro
#   reconnotes-update / reconnotes-server → nodaro-update / nodaro-server (the old names stay as links)
#
#   sudo bash /opt/reconnotes/scripts/migrate-to-nodaro.sh
#
# The server keeps working without this (it reads the old names too). It stops the
# service for a few seconds, moves things, and starts it again. Nothing is deleted:
# the old env file and service unit are kept as *.reconnotes-old.
# The whole script is read before it runs.

main() {
  set -euo pipefail
  say() { printf '\n\033[1m%s\033[0m\n' "$*"; }
  [ "$(id -u)" -eq 0 ] || { echo "Run it with sudo: sudo bash $0" >&2; exit 1; }

  local old_code=/opt/reconnotes new_code=/opt/nodaro
  local old_data=/var/lib/reconnotes new_data=/var/lib/nodaro
  local old_env=/etc/reconnotes.env new_env=/etc/nodaro.env
  local old_unit=/etc/systemd/system/reconnotes.service new_unit=/etc/systemd/system/nodaro.service

  if [ ! -e "$old_code" ] && [ ! -e "$old_data" ] && [ ! -e "$old_env" ] && [ ! -e "$old_unit" ]; then
    echo "Nothing to move: this server already uses the Nodaro names."
    exit 0
  fi
  for pair in "$old_code:$new_code" "$old_data:$new_data" "$old_env:$new_env"; do
    if [ -e "${pair%%:*}" ] && [ -e "${pair##*:}" ]; then
      echo "Both ${pair%%:*} and ${pair##*:} exist: move or remove one by hand, then run this again." >&2
      exit 1
    fi
  done

  if systemctl cat reconnotes >/dev/null 2>&1; then
    say "Stopping the server…"
    systemctl stop reconnotes
    systemctl disable reconnotes >/dev/null 2>&1 || true
  fi

  if [ -d "$old_code" ]; then
    say "Moving the code to $new_code…"
    mv "$old_code" "$new_code"
    # the GitHub repository is now seastwood/nodaro (GitHub forwards the old address too)
    git -C "$new_code" remote set-url origin "$(git -C "$new_code" remote get-url origin | sed 's#/reconnotes\(\.git\)\?$#/nodaro\1#')" || true
  fi

  if [ -d "$old_data" ]; then
    say "Moving your notes to $new_data…"
    mv "$old_data" "$new_data"
    for ext in "" -wal -shm; do
      [ -e "$new_data/reconnotes.db$ext" ] && [ ! -e "$new_data/nodaro.db$ext" ] && mv "$new_data/reconnotes.db$ext" "$new_data/nodaro.db$ext"
    done
  fi

  if [ -f "$old_env" ]; then
    say "Settings: $old_env → $new_env (RECON_* → NODARO_*)…"
    sed -e 's/^\(\s*\)RECONNOTES_/\1NODARO_/' -e 's/^\(\s*\)RECON_/\1NODARO_/' \
        -e "s#$old_data#$new_data#g" -e "s#$old_code#$new_code#g" "$old_env" > "$new_env"
    chmod --reference="$old_env" "$new_env"
    mv "$old_env" "$old_env.reconnotes-old"
  fi

  if id reconnotes >/dev/null 2>&1 && ! id nodaro >/dev/null 2>&1; then
    say "Renaming the system user reconnotes → nodaro…"
    usermod -l nodaro -d "$new_data" reconnotes
    getent group reconnotes >/dev/null && groupmod -n nodaro reconnotes || true
  fi
  [ -d "$new_data" ] && id nodaro >/dev/null 2>&1 && chown -R nodaro: "$new_data"

  say "Installing nodaro.service…"
  [ -f "$old_unit" ] && mv "$old_unit" "$old_unit.reconnotes-old"
  cp "$new_code/deploy/nodaro.service" "$new_unit"
  systemctl daemon-reload
  systemctl enable --now nodaro

  ln -sf "$new_code/scripts/update.sh" /usr/local/bin/nodaro-update
  printf '#!/bin/sh\nexec node %s/apps/server/dist/index.js "$@"\n' "$new_code" > /usr/local/bin/nodaro-server
  chmod 755 /usr/local/bin/nodaro-server
  ln -sf /usr/local/bin/nodaro-update /usr/local/bin/reconnotes-update
  ln -sf /usr/local/bin/nodaro-server /usr/local/bin/reconnotes-server

  local port i
  port="$(sed -n 's/^NODARO_PORT=//p' "$new_env" 2>/dev/null | tail -1)"
  port="${port:-8787}"
  for i in $(seq 1 30); do
    curl -fsS "http://127.0.0.1:$port/api/health" >/dev/null 2>&1 && break
    sleep 1
  done
  if curl -fsS "http://127.0.0.1:$port/api/health" >/dev/null 2>&1; then
    say "Done: Nodaro runs on port $port, from $new_code, with your notes in $new_data."
    echo "From now on: sudo nodaro-update. If your $old_unit.reconnotes-old had changes of your own, copy them into $new_unit."
  else
    echo "It didn't answer on port $port after 30 seconds. Its log:" >&2
    journalctl -u nodaro -n 30 --no-pager >&2 || true
    exit 1
  fi
}

main "$@"
