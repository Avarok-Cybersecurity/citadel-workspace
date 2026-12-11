#!/usr/bin/env bash
# Sets up or updates one relay server from this machine, over key-only SSH. Safe to run again.
#
#   ./setup.sh <id> ssh           lock SSH to keys, proving a new key login works before it is kept
#   ./setup.sh <id> relay         everything else (server/install.sh)
#   ./setup.sh <id> reboot        install every pending update, reboot, and check it all came back
#   ./setup.sh <id> certificate   the Let's Encrypt certificate, once the server's DNS records exist
#
# <id> is a server of inventory.json. One server at a time: the other carries the calls meanwhile.
set -euo pipefail
cd "$(dirname "$0")"
fail() { echo "setup: $*" >&2; exit 1; }
[ $# -eq 2 ] || fail "usage: ./setup.sh <id> ssh|relay|reboot|certificate"
ID="$1"
ADDRESS="$(node -p 'const s = require("./inventory.json").servers.find((s) => s.id === process.argv[1]); if (!s) throw new Error("no such server"); s.ipv4' "$ID")" \
  || fail "no server $ID in inventory.json"
LOGIN="ubuntu@$ADDRESS"
KEYS_ONLY=(-o BatchMode=yes -o PreferredAuthentications=publickey -o ConnectTimeout=15 -o StrictHostKeyChecking=accept-new)
# A connection of its own, never one already open: the proof that someone new can still get in.
fresh() { ssh "${KEYS_ONLY[@]}" -o ControlMaster=no -o ControlPath=none "$LOGIN" "$@"; }

LOCAL="$(mktemp -d)"
HELD=""
cleanup() { [ -z "$HELD" ] || ssh -o ControlPath="$HELD" -O exit "$LOGIN" 2>/dev/null || true; rm -rf "$LOCAL"; }
trap cleanup EXIT

copy_files() {
  node render.mjs "$ID" "$LOCAL/files"
  cp server/* "$LOCAL/files/"
  fresh 'rm -rf turn-setup && mkdir -m 700 turn-setup'
  tar -C "$LOCAL/files" -cf - . | fresh 'tar -C turn-setup -xf -'
}

case "$2" in
  ssh)
    copy_files
    # Open before anything changes and kept to the end; a login that exists survives a reload.
    HELD="$LOCAL/held"
    ssh "${KEYS_ONLY[@]}" -o ControlMaster=yes -o ControlPersist=15m -o ControlPath="$HELD" "$LOGIN" true
    held() { ssh -o ControlPath="$HELD" "$LOGIN" "$@"; }
    held 'sudo -n bash turn-setup/lock-ssh.sh apply'
    if ! fresh 'sudo -n true'; then
      held 'sudo -n /usr/local/sbin/citadel-lock-ssh restore' || true
      fail "a new key login did not work; the old settings are back"
    fi
    fresh 'sudo -n /usr/local/sbin/citadel-lock-ssh keep'
    # What an attacker is offered now. `none` asks the server which methods it has, trying nothing.
    for user in ubuntu root; do
      offered="$(ssh -o BatchMode=yes -o PreferredAuthentications=none -o PubkeyAuthentication=no -o ControlPath=none -o ConnectTimeout=15 "$user@$ADDRESS" true 2>&1 || true)"
      case "$offered" in
        *"Permission denied (publickey)."*) echo "$user: keys only" ;;
        *) fail "$user is offered more than keys: $offered" ;;
      esac
    done
    ;;
  relay)
    copy_files
    fresh 'sudo -n bash turn-setup/install.sh'
    # The proof that the new firewall lets a login in; only now does it stay, and start at boot.
    fresh 'sudo -n systemctl stop citadel-firewall-drop.timer && sudo -n systemctl enable --quiet nftables && rm -rf turn-setup'
    ;;
  reboot)
    boot_of() { fresh cat /proc/sys/kernel/random/boot_id 2>/dev/null; }
    fresh 'sudo -n env DEBIAN_FRONTEND=noninteractive sh -c "apt-get -o DPkg::Lock::Timeout=600 update -qq && apt-get -o DPkg::Lock::Timeout=600 -y -qq -o Dpkg::Options::=--force-confold full-upgrade >/dev/null"'
    before="$(boot_of)"
    began=$SECONDS
    fresh 'sudo -n systemctl reboot' || true # the connection may close first
    until now="$(boot_of)" && [ -n "$now" ] && [ "$now" != "$before" ]; do
      [ $((SECONDS - began)) -lt 600 ] || fail "$ID has not come back in 10 minutes: use the provider's console"
      sleep 3
    done
    echo "logged in again after $((SECONDS - began)) s"
    fresh 'sudo -n bash -s' < server/after-boot.sh
    ;;
  certificate) fresh 'sudo -n /usr/local/sbin/turn-certificate issue' ;;
  *) fail "ssh, relay, reboot or certificate, not $2" ;;
esac
