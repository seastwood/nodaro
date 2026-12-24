#!/usr/bin/env bash
# The root helper that lets the Nodaro server update itself (Settings › Sync › Updates).
#
# Installed once with: sudo bash scripts/install-autoupdate.sh
# Then systemd runs it (nodaro-autoupdate.service):
#   - every 5 minutes, to say it's alive (<data>/updates/agent.json), and
#   - as soon as the server asks for something (<data>/updates/request.json):
#       {"action":"install","sha":"<commit>"}  install that commit of main
#       {"action":"rollback"}                  go back to the build before
#
# An install: checks the commit is on origin/main, keeps the running build (its
# commit, dist folders and, if the lockfile changes, node_modules) in
# <code>/.previous-build, pulls, builds, restarts and checks /api/health. If the
# build fails or the server doesn't answer, it puts the previous build back and
# restarts that. The result goes to <data>/updates/result.json for the app.
#
# By hand: sudo nodaro-autoupdate --rollback   (or --status)
#
# The whole script is read before it runs, so pulling a new copy of it is safe.

main() {
  set -uo pipefail
  local dir svc envfile data user port prev
  dir="$(cd "$(dirname "$(readlink -f "${BASH_SOURCE[0]}")")/.." && pwd)"
  cd "$dir" || exit 1
  if [ "$(id -u)" -ne 0 ]; then
    echo "Run it as root: sudo $0 $*" >&2
    exit 1
  fi

  # --- where things are (the service may still have its old name, reconnotes)
  svc="" envfile=/etc/nodaro.env
  if systemctl cat nodaro >/dev/null 2>&1; then svc=nodaro
  elif systemctl cat reconnotes >/dev/null 2>&1; then svc=reconnotes; envfile=/etc/reconnotes.env
  fi
  if [ -z "$svc" ]; then
    echo "There's no nodaro systemd service here, so there's nothing to restart." >&2
    exit 1
  fi
  data="$(systemctl show -p Environment --value "$svc" | tr ' ' '\n' | sed -n 's/^\(NODARO\|RECON\)_DATA_DIR=//p' | tail -1)"
  [ -z "$data" ] && data="$(sed -n 's/^\(NODARO\|RECON\)_DATA_DIR=//p' "$envfile" 2>/dev/null | tail -1)"
  data="${data:-/var/lib/$svc}"
  user="$(systemctl show -p User --value "$svc")"
  user="${user:-root}"
  port="$(sed -n 's/^\(NODARO\|RECON\)_PORT=//p' "$envfile" 2>/dev/null | tail -1)"
  port="${port:-8787}"
  local up="$data/updates" keep="$dir/.previous-build"
  mkdir -p "$up"
  chown "$user" "$up" 2>/dev/null || true
  chmod 755 "$up"

  now() { date +%s; }
  # a JSON string (the messages here are ours, but commit subjects may hold quotes)
  js() { printf '"%s"' "$(printf '%s' "$1" | sed 's/\\/\\\\/g; s/"/\\"/g' | tr -d '\000-\037')"; }
  put() { # put <file> <json>: written whole, readable by the server
    printf '%s\n' "$2" > "$up/.$1.tmp" && chmod 644 "$up/.$1.tmp" && mv -f "$up/.$1.tmp" "$up/$1"
  }
  result() { # result <state> <action> <from> <to> <message>
    put result.json "{\"state\":$(js "$1"),\"action\":$(js "$2"),\"from\":$(js "$3"),\"to\":$(js "$4"),\"message\":$(js "$5"),\"at\":$(now)}"
  }
  heartbeat() {
    local p=""
    [ -f "$keep/commit" ] && p="$(cat "$keep/commit")"
    put agent.json "{\"at\":$(now),\"version\":1,\"previous\":$(js "$p"),\"commit\":$(js "$(git rev-parse HEAD 2>/dev/null)")}"
  }
  healthy() {
    local i
    for i in $(seq 1 60); do
      curl -fsS "http://127.0.0.1:$port/api/health" >/dev/null 2>&1 && return 0
      sleep 1
    done
    return 1
  }
  # an Automation run is just starting or committing its work (the server touches this file meanwhile): wait, 12 minutes at most
  quiet() {
    local i t
    for i in $(seq 1 144); do
      t="$(stat -c %Y "$up/busy" 2>/dev/null)" || return 0
      [ $(( $(now) - t )) -lt 20 ] || return 0
      [ "$i" = 1 ] && echo "Waiting for an Automation run to start up or save its work."
      sleep 5
    done
  }
  dists() { find apps packages -mindepth 2 -maxdepth 2 -name dist -type d 2>/dev/null; }
  # keep what runs now, so it can come back
  save() {
    rm -rf "$keep.new" && mkdir -p "$keep.new" || return 1
    git rev-parse HEAD > "$keep.new/commit"
    local d
    for d in $(dists); do
      mkdir -p "$keep.new/$(dirname "$d")" && cp -a "$d" "$keep.new/$d" || return 1
    done
    # node_modules only when the new commit changes the lockfile (hard links: quick, and npm ci replaces, not edits, files)
    if [ -n "${1:-}" ] && ! git diff --quiet HEAD "$1" -- package-lock.json; then
      cp -al node_modules "$keep.new/node_modules" || return 1
    fi
    rm -rf "$keep" && mv "$keep.new" "$keep"
  }
  # put the kept build back: its commit, dist folders and (if kept) node_modules
  restore() {
    local c d
    c="$(cat "$keep/commit" 2>/dev/null)" || return 1
    [ -n "$c" ] || return 1
    git reset -q --hard "$c" || return 1
    for d in $(cd "$keep" && find apps packages -mindepth 2 -maxdepth 2 -name dist -type d 2>/dev/null); do
      rm -rf "$d" && cp -a "$keep/$d" "$d" || return 1
    done
    if [ -d "$keep/node_modules" ]; then
      rm -rf node_modules && cp -al "$keep/node_modules" node_modules || return 1
    fi
  }
  links() { # the short commands, as update.sh makes them
    [ -d /usr/local/bin ] || return 0
    ln -sf "$dir/scripts/update.sh" /usr/local/bin/nodaro-update
    ln -sf "$dir/scripts/auto-update.sh" /usr/local/bin/nodaro-autoupdate
  }

  heartbeat

  local action="" sha=""
  case "${1:-}" in
    --rollback) action=rollback ;;
    --status) cat "$up/result.json" 2>/dev/null || echo "No update has run yet."; return 0 ;;
    --install) action=install; sha="${2:-}" ;;
    "")
      [ -f "$up/request.json" ] || return 0
      # only these two fields are read, and checked, from the server's file
      action="$(sed -n 's/.*"action" *: *"\(install\|rollback\)".*/\1/p' "$up/request.json" | head -1)"
      sha="$(sed -n 's/.*"sha" *: *"\([0-9a-f]\{7,40\}\)".*/\1/p' "$up/request.json" | head -1)"
      rm -f "$up/request.json"
      ;;
    *) echo "Usage: $0 [--rollback | --status | --install <commit>]" >&2; return 1 ;;
  esac
  # not one the server writes: nothing to do
  [ -n "$action" ] || return 0

  # all output from here on is kept for Settings
  exec > >(tee "$up/last.log") 2>&1
  chmod 644 "$up/last.log" 2>/dev/null || true
  prev="$(git rev-parse HEAD)"
  echo "$(date -Is) $action ${sha:-} (running ${prev:0:7})"

  if [ "$action" = rollback ]; then
    local to
    to="$(cat "$keep/commit" 2>/dev/null || true)"
    if [ -z "$to" ]; then result failed rollback "$prev" "" "There's no earlier build kept to go back to."; return 1; fi
    result installing rollback "$prev" "$to" "Going back to ${to:0:7}…"
    if ! restore; then result failed rollback "$prev" "$to" "Couldn't put the earlier build back. Run: sudo nodaro-update --rebuild"; return 1; fi
    # used up: going forward again is Install (the newer commits are still on main)
    rm -rf "$keep"
    quiet
    systemctl restart "$svc"
    if healthy; then result done rollback "$prev" "$to" "Back on ${to:0:7}."; echo "Back on ${to:0:7}."; heartbeat; return 0; fi
    result failed rollback "$prev" "$to" "Went back to ${to:0:7}, but the server didn't answer. See: journalctl -u $svc"
    heartbeat
    return 1
  fi

  # --- install
  if [ -z "$sha" ]; then result failed install "$prev" "" "No commit was given."; return 1; fi
  if [ -n "$(git status --porcelain --untracked-files=no)" ]; then
    result failed install "$prev" "$sha" "There are local changes to the code in $dir, so nothing was changed. Run: sudo nodaro-update"
    git status --short --untracked-files=no
    return 1
  fi
  result installing install "$prev" "$sha" "Getting ${sha:0:7}…"
  if ! git fetch -q --prune origin; then result failed install "$prev" "$sha" "Couldn't reach GitHub (git fetch)."; return 1; fi
  local asked="$sha"
  sha="$(git rev-parse --verify -q "$sha^{commit}")" || { result failed install "$prev" "$asked" "That commit isn't on GitHub."; return 1; }
  if ! git merge-base --is-ancestor "$sha" origin/main; then result failed install "$prev" "$sha" "${sha:0:7} isn't on main, so it isn't installed."; return 1; fi
  if [ "$sha" = "$prev" ]; then result done install "$prev" "$sha" "Already on ${sha:0:7}."; return 0; fi
  if ! git merge-base --is-ancestor "$prev" "$sha"; then
    result failed install "$prev" "$sha" "The server's code isn't an ancestor of ${sha:0:7} (it's on another branch?). Run: sudo nodaro-update"
    return 1
  fi
  local lockchange=""
  git diff --quiet HEAD "$sha" -- package-lock.json || lockchange=1
  if ! save "$sha"; then result failed install "$prev" "$sha" "Couldn't keep a copy of the running build, so nothing was changed."; return 1; fi
  echo "Kept ${prev:0:7} in $keep for rolling back."
  git log --oneline --no-decorate --max-count=30 "$prev..$sha"

  local why=""
  [ "$(git rev-parse --abbrev-ref HEAD)" = main ] || git checkout -q -B main "$prev"
  result installing install "$prev" "$sha" "Building ${sha:0:7}…"
  if ! git merge -q --ff-only "$sha"; then why="git couldn't move to ${sha:0:7}"
  elif [ -n "$lockchange" ] && ! npm ci --no-audit --no-fund; then why="npm ci failed"
  elif ! npm run build; then why="the build failed"
  else
    quiet
    result installing install "$prev" "$sha" "Restarting on ${sha:0:7}…"
    systemctl restart "$svc"
    if healthy; then
      result done install "$prev" "$sha" "Updated to ${sha:0:7}: $(git log -1 --format=%s "$sha")"
      echo "Running ${sha:0:7}."
      links
      heartbeat
      return 0
    fi
    why="the new build didn't answer its health check in 60 seconds"
    journalctl -u "$svc" -n 30 --no-pager || true
  fi

  # --- it went wrong: back to what ran before
  echo "Rolling back to ${prev:0:7}: $why."
  if restore; then
    systemctl restart "$svc"
    if healthy; then
      result rolled-back install "$prev" "$sha" "${sha:0:7} wasn't installed: $why. Back on ${prev:0:7}."
    else
      result failed install "$prev" "$sha" "${sha:0:7} failed ($why), and ${prev:0:7} didn't come back either. See: journalctl -u $svc"
    fi
  else
    result failed install "$prev" "$sha" "${sha:0:7} failed ($why), and the earlier build couldn't be put back. Run: sudo nodaro-update --rebuild"
  fi
  heartbeat
  return 1
}

main "$@"
