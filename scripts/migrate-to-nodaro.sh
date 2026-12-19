#!/usr/bin/env bash
# Move a server installed when the app was called Reconnotes to the Nodaro names, once:
#
#   /opt/reconnotes      → /opt/nodaro          (the code, a git checkout)
#   /var/lib/reconnotes  → /var/lib/nodaro      (your notes; reconnotes.db → nodaro.db)
#   /etc/reconnotes.env  → /etc/nodaro.env      (RECON_* settings → NODARO_*)
#   reconnotes.service   → nodaro.service (your own changes to the unit and its drop-ins kept)
#   system user reconnotes → nodaro (its crontab too)
#   reconnotes-update / reconnotes-server → nodaro-update / nodaro-server
#   the self-update helper (nodaro-autoupdate), if installed, pointed at the new folders
#
# The old names stay as aliases, so nothing that still uses them breaks:
#   /opt/reconnotes and /var/lib/reconnotes become links to the new folders,
#   `systemctl … reconnotes` works on nodaro.service, and `sudo reconnotes-update` still runs.
#
#   sudo bash /opt/reconnotes/scripts/migrate-to-nodaro.sh
#
# The server keeps working without this (it reads the old names too). It stops the
# service for a few seconds, moves things, and starts it again. Nothing is deleted:
# the old env file and service unit are kept as *.reconnotes-old. Running it again
# does nothing. The whole script is read before it runs.
#
# NODARO_MIGRATE_ROOT=<dir> runs it against <dir>/opt, <dir>/etc… (for the tests).

main() {
  set -euo pipefail
  say() { printf '\n\033[1m%s\033[0m\n' "$*"; }
  # there and not one of the alias links this script leaves behind
  real() { [ -e "$1" ] && [ ! -L "$1" ]; }
  [ "$(id -u)" -eq 0 ] || { echo "Run it with sudo: sudo bash $0" >&2; exit 1; }

  local R="${NODARO_MIGRATE_ROOT:-}"
  local old_code=/opt/reconnotes new_code=/opt/nodaro
  local old_data=/var/lib/reconnotes new_data=/var/lib/nodaro
  local old_env=$R/etc/reconnotes.env new_env=$R/etc/nodaro.env
  local units=$R/etc/systemd/system bin=$R/usr/local/bin
  local old_unit=$units/reconnotes.service new_unit=$units/nodaro.service

  if ! real "$R$old_code" && ! real "$R$old_data" && ! real "$old_env" && ! real "$old_unit"; then
    echo "Nothing to move: this server already uses the Nodaro names."
    exit 0
  fi
  for pair in "$R$old_code:$R$new_code" "$R$old_data:$R$new_data" "$old_env:$new_env"; do
    if real "${pair%%:*}" && [ -e "${pair##*:}" ]; then
      echo "Both ${pair%%:*} and ${pair##*:} exist: move or remove one by hand, then run this again." >&2
      exit 1
    fi
  done

  # the self-update helper must not start an update while things move
  local autoupdate=""
  if [ -f "$units/nodaro-autoupdate.service" ]; then
    autoupdate=1
    systemctl stop nodaro-autoupdate.path nodaro-autoupdate.timer nodaro-autoupdate.service >/dev/null 2>&1 || true
  fi
  if real "$old_unit" && systemctl cat reconnotes >/dev/null 2>&1; then
    say "Stopping the server…"
    systemctl stop reconnotes
    systemctl disable reconnotes >/dev/null 2>&1 || true
  fi

  if real "$R$old_code"; then
    say "Moving the code to $new_code…"
    mv "$R$old_code" "$R$new_code"
    # the GitHub repository is now seastwood/nodaro (GitHub forwards the old address too)
    git -C "$R$new_code" remote set-url origin "$(git -C "$R$new_code" remote get-url origin | sed 's#/reconnotes\(\.git\)\?$#/nodaro\1#')" || true
  fi
  [ -d "$R$new_code" ] && [ ! -e "$R$old_code" ] && ln -s "$new_code" "$R$old_code"

  if real "$R$old_data"; then
    say "Moving your notes to $new_data…"
    mv "$R$old_data" "$R$new_data"
    for ext in "" -wal -shm; do
      [ -e "$R$new_data/reconnotes.db$ext" ] && [ ! -e "$R$new_data/nodaro.db$ext" ] && mv "$R$new_data/reconnotes.db$ext" "$R$new_data/nodaro.db$ext"
    done
  fi
  [ -d "$R$new_data" ] && [ ! -e "$R$old_data" ] && ln -s "$new_data" "$R$old_data"

  # the old names in a settings or unit file → the new ones
  renamed() {
    sed -e 's/^\(\s*\)RECONNOTES_/\1NODARO_/' -e 's/^\(\s*\)RECON_/\1NODARO_/' \
        -e 's/\([= ]\)RECONNOTES_/\1NODARO_/g' -e 's/\([= ]\)RECON_/\1NODARO_/g' \
        -e "s#$old_data#$new_data#g" -e "s#$old_code#$new_code#g" \
        -e 's#/etc/reconnotes\.env#/etc/nodaro.env#g' \
        -e 's/^\(\s*\)\(User\|Group\)=reconnotes\s*$/\1\2=nodaro/' \
        -e 's/^\(\s*Description=.*\)Reconnotes/\1Nodaro/' "$1"
  }

  if real "$old_env"; then
    say "Settings: $old_env → $new_env (RECON_* → NODARO_*)…"
    renamed "$old_env" > "$new_env"
    chmod --reference="$old_env" "$new_env"
    mv "$old_env" "$old_env.reconnotes-old"
  fi

  if id reconnotes >/dev/null 2>&1 && ! id nodaro >/dev/null 2>&1; then
    say "Renaming the system user reconnotes → nodaro…"
    usermod -l nodaro -d "$new_data" reconnotes
    getent group reconnotes >/dev/null && groupmod -n nodaro reconnotes || true
    local tab
    for tab in "$R/var/spool/cron/crontabs" "$R/var/spool/cron"; do
      [ -f "$tab/reconnotes" ] && [ ! -e "$tab/nodaro" ] && mv "$tab/reconnotes" "$tab/nodaro"
    done
  fi
  [ -d "$R$new_data" ] && id nodaro >/dev/null 2>&1 && chown -R nodaro: "$R$new_data/"

  say "Installing nodaro.service…"
  if real "$old_unit"; then
    # your unit as it was, with the new names (so changes of your own are kept)
    renamed "$old_unit" > "$new_unit"
    mv "$old_unit" "$old_unit.reconnotes-old"
  elif [ ! -f "$new_unit" ]; then
    cp "$R$new_code/deploy/nodaro.service" "$new_unit"
  fi
  if real "$units/reconnotes.service.d" && [ ! -e "$units/nodaro.service.d" ]; then
    mkdir -p "$units/nodaro.service.d"
    local f
    for f in "$units/reconnotes.service.d"/*.conf; do
      [ -f "$f" ] && renamed "$f" > "$units/nodaro.service.d/$(basename "$f")"
    done
    mv "$units/reconnotes.service.d" "$units/reconnotes.service.d.reconnotes-old"
  fi
  # `systemctl restart reconnotes` (and the like) keeps working: an alias of nodaro.service
  [ -e "$old_unit" ] || ln -s nodaro.service "$old_unit"
  systemctl daemon-reload
  systemctl enable --now nodaro

  ln -sf "$new_code/scripts/update.sh" "$bin/nodaro-update"
  printf '#!/bin/sh\nexec node %s/apps/server/dist/index.js "$@"\n' "$new_code" > "$bin/nodaro-server"
  chmod 755 "$bin/nodaro-server"
  ln -sf nodaro-update "$bin/reconnotes-update"
  ln -sf nodaro-server "$bin/reconnotes-server"

  if [ -n "$autoupdate" ]; then
    say "Pointing the self-update helper at $new_code…"
    bash "$R$new_code/scripts/install-autoupdate.sh" || echo "(Couldn't reinstall it: run sudo bash $new_code/scripts/install-autoupdate.sh)" >&2
  fi

  local port i
  port="$(sed -n 's/^NODARO_PORT=//p' "$new_env" 2>/dev/null | tail -1)"
  port="${port:-8787}"
  for i in $(seq 1 30); do
    curl -fsS "http://127.0.0.1:$port/api/health" >/dev/null 2>&1 && break
    sleep 1
  done
  if curl -fsS "http://127.0.0.1:$port/api/health" >/dev/null 2>&1; then
    say "Done: Nodaro runs on port $port, from $new_code, with your notes in $new_data."
    echo "From now on: sudo nodaro-update. The old names (reconnotes-update, $old_code, $old_data, systemctl … reconnotes) still work."
  else
    echo "It didn't answer on port $port after 30 seconds. Its log:" >&2
    journalctl -u nodaro -n 30 --no-pager >&2 || true
    echo "Your old unit is in $old_unit.reconnotes-old, your old settings in $old_env.reconnotes-old." >&2
    exit 1
  fi
}

main "$@"
