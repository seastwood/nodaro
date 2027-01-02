#!/usr/bin/env bash
# Install, once, the root helper that lets the Nodaro server update itself
# (Settings › Sync › Updates: Off / Ask me / Automatically).
#
#   sudo bash /opt/nodaro/scripts/install-autoupdate.sh
#   sudo bash /opt/nodaro/scripts/install-autoupdate.sh --remove
#
# It adds three systemd units:
#   nodaro-autoupdate.service  runs scripts/auto-update.sh as root (one go)
#   nodaro-autoupdate.path     starts it as soon as the app asks (<data>/updates/request.json)
#   nodaro-autoupdate.timer    starts it every 5 minutes, so the app knows it's there
# The app decides when (your setting, and CI on main green); this only ever
# installs commits that are on origin/main, and rolls back if the new build
# doesn't answer.

set -euo pipefail
dir="$(cd "$(dirname "$(readlink -f "${BASH_SOURCE[0]}")")/.." && pwd)"
if [ "$(id -u)" -ne 0 ]; then
  echo "Run it with sudo: sudo bash $0" >&2
  exit 1
fi
units=/etc/systemd/system
name=nodaro-autoupdate

if [ "${1:-}" = "--remove" ]; then
  systemctl disable --now "$name.path" "$name.timer" 2>/dev/null || true
  rm -f "$units/$name.service" "$units/$name.path" "$units/$name.timer" /usr/local/bin/nodaro-autoupdate
  systemctl daemon-reload
  echo "Removed. The server no longer updates itself (sudo nodaro-update still works)."
  exit 0
fi

svc="" envfile=/etc/nodaro.env
if systemctl cat nodaro >/dev/null 2>&1; then svc=nodaro
elif systemctl cat reconnotes >/dev/null 2>&1; then svc=reconnotes; envfile=/etc/reconnotes.env
else
  echo "There's no nodaro systemd service here. Set the server up first (docs/setup/Install the server.md)." >&2
  exit 1
fi
[ -d "$dir/.git" ] || { echo "$dir isn't a git checkout, so it can't update itself." >&2; exit 1; }
data="$(systemctl show -p Environment --value "$svc" | tr ' ' '\n' | sed -n 's/^\(NODARO\|RECON\)_DATA_DIR=//p' | tail -1)"
[ -z "$data" ] && data="$(sed -n 's/^\(NODARO\|RECON\)_DATA_DIR=//p' "$envfile" 2>/dev/null | tail -1)"
data="${data:-/var/lib/$svc}"
user="$(systemctl show -p User --value "$svc")"
# the server's user owns the data folder: made as that user, so a link there can't point root elsewhere
as_server=()
case "${user:-root}" in
  root | 0) ;;
  *) as_server=(setsid -w setpriv --reuid="$user" --regid="$(id -g "$user")" --init-groups --) ;;
esac
"${as_server[@]}" mkdir -p "$data/updates"
"${as_server[@]}" chmod 755 "$data/updates"
for f in /.previous-build /.next-build /.old-build; do
  grep -qxF "$f" "$dir/.git/info/exclude" 2>/dev/null || echo "$f" >> "$dir/.git/info/exclude"
done

cat > "$units/$name.service" <<EOF
[Unit]
Description=Nodaro: install an update the app asked for (scripts/auto-update.sh)
After=network-online.target
Wants=network-online.target

[Service]
Type=oneshot
ExecStart=/bin/bash $dir/scripts/auto-update.sh
TimeoutStartSec=30min
Nice=5
EOF

cat > "$units/$name.path" <<EOF
[Unit]
Description=Nodaro: watch for update requests from the app

[Path]
PathExists=$data/updates/request.json
Unit=$name.service

[Install]
WantedBy=multi-user.target
EOF

cat > "$units/$name.timer" <<EOF
[Unit]
Description=Nodaro: let the app know the updater is there

[Timer]
OnBootSec=2min
OnUnitActiveSec=5min
Unit=$name.service

[Install]
WantedBy=timers.target
EOF

ln -sf "$dir/scripts/auto-update.sh" /usr/local/bin/nodaro-autoupdate
systemctl daemon-reload
systemctl enable --now "$name.path" "$name.timer"
systemctl start "$name.service"

echo
echo "Installed. The server ($svc, code in $dir, data in $data) can now update itself."
echo "Choose how in the app: Settings › Sync & devices › Updates (Ask me is the default)."
echo "Its log: journalctl -u $name   ·   by hand: sudo nodaro-autoupdate --rollback"
echo "To remove it: sudo bash $0 --remove"
