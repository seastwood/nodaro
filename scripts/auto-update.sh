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
# An install: checks the commit is on origin/main and builds it apart, in
# <code>/.next-build, while the running server isn't touched. Only a build that
# loads is switched in, with the running one (its commit, dist folders and
# node_modules) kept in <code>/.previous-build. If the new server doesn't answer
# /api/health, the previous build goes back. The result goes to
# <data>/updates/result.json for the app.
#
# It recovers by itself, on its next run (at most 5 minutes later):
#   - cut off while building: nothing was changed; the leftovers are cleared
#   - cut off while switching (power, reboot, killed): the previous build goes back
#   - the server keeps failing to start: the previous build goes back, and if
#     that doesn't help, the code is built afresh (at most once in 6 hours).
#     A server you stopped yourself (systemctl stop) is left alone.
#
# By hand: sudo nodaro-autoupdate --rollback   (or --status, --recover, --rebuild)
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
  local up="$data/updates" keep="$dir/.previous-build" stage="$dir/.next-build"
  # our own notes, where the server's user can't write
  local pending="$dir/.git/nodaro-pending" building="$dir/.git/nodaro-building" repaired="$dir/.git/nodaro-repaired"
  mkdir -p "$up"
  chown "$user" "$up" 2>/dev/null || true
  chmod 755 "$up"
  # one at a time: the timer, the app's request and a person at the keyboard
  exec 9>"$dir/.git/nodaro-update.lock"
  if ! flock -n 9; then
    [ -z "${1:-}" ] && return 0
    echo "An update is already running. Waiting for it…"
    flock 9
  fi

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
  # what a build is made of, inside a checkout: the dist folders and node_modules
  parts() {
    (cd "$1" 2>/dev/null && for d in node_modules apps/*/node_modules packages/*/node_modules apps/*/dist packages/*/dist; do
      [ -d "$d" ] && echo "$d"
    done)
  }
  # keep what runs now, so it can come back
  save() {
    rm -rf "$keep.new" && mkdir -p "$keep.new" || return 1
    git rev-parse HEAD > "$keep.new/commit"
    local d
    for d in $(parts .); do
      mkdir -p "$keep.new/$(dirname "$d")" || return 1
      # node_modules as hard links: quick, and npm ci replaces, not edits, files
      case "$d" in
        *node_modules) cp -al "$d" "$keep.new/$d" || return 1 ;;
        *) cp -a "$d" "$keep.new/$d" || return 1 ;;
      esac
    done
    touch "$keep.new/full" && sync && rm -rf "$keep" && mv "$keep.new" "$keep" && sync
  }
  # put the kept build back. It only reads what's kept, so it can be run again if it's cut off.
  restore() {
    local c d
    c="$(cat "$keep/commit" 2>/dev/null)" || return 1
    [ -n "$c" ] || return 1
    # a git command that was cut off leaves its lock behind (only one of us runs at a time)
    rm -f .git/index.lock
    for d in $(parts "$keep"); do
      rm -rf "$d" && mkdir -p "$(dirname "$d")" || return 1
      case "$d" in
        *node_modules) cp -al "$keep/$d" "$d" || return 1 ;;
        *) cp -a "$keep/$d" "$d" || return 1 ;;
      esac
    done
    # a complete copy says which node_modules there were: others came with the newer build
    if [ -f "$keep/full" ]; then
      for d in $(parts .); do
        case "$d" in *node_modules) [ -d "$keep/$d" ] || rm -rf "$d" ;; esac
      done
    fi
    git reset -q --hard "$c" || return 1
    sync
  }
  clear_stage() { rm -rf "$stage" "$dir/.old-build"; git worktree prune 2>/dev/null || true; rm -f "$building"; }
  # build a commit apart from the running one; why says what went wrong
  prepare() {
    clear_stage
    printf '%s\n' "$1" > "$building"
    git worktree add -q --force --detach "$stage" "$1" || { why="git couldn't get ${1:0:7} ready"; return 1; }
    (cd "$stage" && npm ci --no-audit --no-fund) || { why="npm ci failed"; return 1; }
    (cd "$stage" && NODARO_BUILD_BRANCH=main npm run build) || { why="the build failed"; return 1; }
    # loading the server is enough to find a library that's missing or half there
    if [ -f "$stage/apps/server/dist/index.js" ]; then
      (cd "$stage/apps/server" && node dist/index.js gen-token >/dev/null) || { why="the new server doesn't start"; return 1; }
    fi
    sync
  }
  # from here until it answers, a cut-off is undone by the next run
  begin() {
    printf '%s\n%s\n' "$1" "$2" > "$pending.tmp" && sync && mv -f "$pending.tmp" "$pending" && sync
  }
  # the built one takes the running one's place (renames only: quick)
  switch() {
    local d old="$dir/.old-build"
    rm -rf "$old" && mkdir -p "$old" || return 1
    git merge -q --ff-only "$1" || return 1
    for d in $( { parts .; parts "$stage"; } | sort -u); do
      if [ -e "$d" ]; then mkdir -p "$old/$(dirname "$d")" && mv "$d" "$old/$d" || return 1; fi
      if [ -e "$stage/$d" ]; then mkdir -p "$(dirname "$d")" && mv "$stage/$d" "$d" || return 1; fi
    done
    sync
  }
  # an update was cut off, or the server can't start: put a working build back
  recover() {
    local from to
    if [ -f "$pending" ]; then
      from="$(sed -n 1p "$pending")"; to="$(sed -n 2p "$pending")"
      echo "An update to ${to:0:7} was cut off: going back to the build before."
      result installing rollback "$to" "$from" "An update was cut off. Putting the build before back…"
      if restore && systemctl restart "$svc" && healthy; then
        rm -f "$pending"; clear_stage
        result rolled-back install "$from" "$to" "The update to ${to:0:7} was cut off. Back on ${from:0:7}."
        return 0
      fi
      rm -f "$pending"
      repair "$to"
      return
    fi
    if [ -f "$building" ]; then
      to="$(cat "$building")"
      clear_stage
      result rolled-back install "$(git rev-parse HEAD)" "$to" "The update to ${to:0:7} was cut off while building. Nothing was changed."
    fi
    return 0
  }
  # the last resorts: the kept build, then a fresh build of the code that's here
  repair() {
    local bad="$1" c why=""
    date +%s > "$repaired"
    c="$(cat "$keep/commit" 2>/dev/null || true)"
    if [ -n "$c" ]; then
      echo "Putting back ${c:0:7}, the build kept."
      if restore && systemctl restart "$svc" && healthy; then
        clear_stage
        result rolled-back install "$c" "$bad" "The server couldn't start, so ${c:0:7} was put back."
        return 0
      fi
    fi
    c="$(git rev-parse HEAD)"
    echo "Building ${c:0:7} afresh."
    result installing install "$c" "$c" "The server can't start. Building it again…"
    rm -f .git/index.lock
    git reset -q --hard "$c"
    if prepare "$c" && switch "$c" && systemctl restart "$svc" && healthy; then
      clear_stage
      result done install "$c" "$c" "The server couldn't start, so it was built again."
      return 0
    fi
    clear_stage
    result failed install "$c" "$bad" "The server can't start, and repairing it didn't work${why:+ ($why)}. See: journalctl -u $svc"
    return 1
  }
  # failing over and over, as systemd sees it (not one that was stopped on purpose)
  broken() {
    case "$(systemctl is-active "$svc" 2>/dev/null)" in activating | failed) ;; *) return 1 ;; esac
    local last
    last="$(cat "$repaired" 2>/dev/null || echo 0)"
    [ $(( $(now) - last )) -ge 21600 ] || return 1
    ! healthy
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
    --recover) recover; return ;;
    --rebuild) action=rebuild ;;
    --install) action=install; sha="${2:-}" ;;
    "") ;;
    *) echo "Usage: $0 [--rollback | --status | --recover | --rebuild | --install <commit>]" >&2; return 1 ;;
  esac

  # first, whatever was left unfinished or isn't running
  if [ -f "$pending" ] || [ -f "$building" ]; then
    recover 2>&1 | tee "$up/last.log"
    heartbeat
  elif [ -z "$action" ] && [ ! -f "$up/request.json" ] && broken; then
    repair "$(git rev-parse HEAD)" 2>&1 | tee "$up/last.log"
    heartbeat
  fi

  if [ -z "${1:-}" ]; then
    [ -f "$up/request.json" ] || return 0
    # only these two fields are read, and checked, from the server's file
    action="$(sed -n 's/.*"action" *: *"\(install\|rollback\)".*/\1/p' "$up/request.json" | head -1)"
    sha="$(sed -n 's/.*"sha" *: *"\([0-9a-f]\{7,40\}\)".*/\1/p' "$up/request.json" | head -1)"
    rm -f "$up/request.json"
  fi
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
    begin "$to" "$prev"
    if ! restore; then result failed rollback "$prev" "$to" "Couldn't put the earlier build back. Run: sudo nodaro-update --rebuild"; return 1; fi
    quiet
    systemctl restart "$svc"
    if healthy; then
      # used up: going forward again is Install (the newer commits are still on main)
      rm -f "$pending"; rm -rf "$keep"
      result done rollback "$prev" "$to" "Back on ${to:0:7}."; echo "Back on ${to:0:7}."; heartbeat; return 0
    fi
    rm -f "$pending"
    result failed rollback "$prev" "$to" "Went back to ${to:0:7}, but the server didn't answer. See: journalctl -u $svc"
    heartbeat
    return 1
  fi

  # --- install (or build the same commit again)
  [ "$action" = rebuild ] && sha="$prev"
  if [ -z "$sha" ]; then result failed install "$prev" "" "No commit was given."; return 1; fi
  if [ -n "$(git status --porcelain --untracked-files=no)" ]; then
    result failed install "$prev" "$sha" "There are local changes to the code in $dir, so nothing was changed. Run: sudo nodaro-update"
    git status --short --untracked-files=no
    return 1
  fi
  result installing install "$prev" "$sha" "Getting ${sha:0:7}…"
  if [ "$action" = install ]; then
    if ! git fetch -q --prune origin; then result failed install "$prev" "$sha" "Couldn't reach GitHub (git fetch)."; return 1; fi
    local asked="$sha"
    sha="$(git rev-parse --verify -q "$sha^{commit}")" || { result failed install "$prev" "$asked" "That commit isn't on GitHub."; return 1; }
    if ! git merge-base --is-ancestor "$sha" origin/main; then result failed install "$prev" "$sha" "${sha:0:7} isn't on main, so it isn't installed."; return 1; fi
    if [ "$sha" = "$prev" ]; then result done install "$prev" "$sha" "Already on ${sha:0:7}."; return 0; fi
    if ! git merge-base --is-ancestor "$prev" "$sha"; then
      result failed install "$prev" "$sha" "The server's code isn't an ancestor of ${sha:0:7} (it's on another branch?). Run: sudo nodaro-update"
      return 1
    fi
    git log --oneline --no-decorate --max-count=30 "$prev..$sha"
  fi
  [ "$(git rev-parse --abbrev-ref HEAD)" = main ] || git checkout -q -B main "$prev"

  local why=""
  result installing install "$prev" "$sha" "Building ${sha:0:7}…"
  if ! prepare "$sha"; then
    clear_stage
    result rolled-back install "$prev" "$sha" "${sha:0:7} wasn't installed: $why. Still on ${prev:0:7}."
    echo "Still on ${prev:0:7}: $why."
    heartbeat
    return 1
  fi
  # a server that isn't answering isn't worth keeping over an earlier copy that worked
  if [ ! -f "$keep/commit" ] || curl -fsS "http://127.0.0.1:$port/api/health" >/dev/null 2>&1; then
    if ! save; then clear_stage; result failed install "$prev" "$sha" "Couldn't keep a copy of the running build, so nothing was changed."; return 1; fi
    echo "Kept ${prev:0:7} in $keep for rolling back."
  fi
  quiet
  result installing install "$prev" "$sha" "Restarting on ${sha:0:7}…"
  begin "$(cat "$keep/commit")" "$sha"
  if ! switch "$sha"; then why="the new build couldn't be put in place"
  else
    systemctl restart "$svc"
    if healthy; then
      rm -f "$pending"; clear_stage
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
  local back
  back="$(cat "$keep/commit")"
  echo "Rolling back to ${back:0:7}: $why."
  if restore; then
    systemctl restart "$svc"
    if healthy; then
      result rolled-back install "$back" "$sha" "${sha:0:7} wasn't installed: $why. Back on ${back:0:7}."
    else
      result failed install "$back" "$sha" "${sha:0:7} failed ($why), and ${back:0:7} didn't come back either. See: journalctl -u $svc"
    fi
    rm -f "$pending"
  else
    result failed install "$back" "$sha" "${sha:0:7} failed ($why), and the earlier build couldn't be put back yet. It's tried again in a few minutes."
  fi
  clear_stage
  heartbeat
  return 1
}

main "$@"
