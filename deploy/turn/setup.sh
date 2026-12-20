#!/usr/bin/env bash
# Sets up or updates one relay server from this machine, over key-only SSH. Safe to run again.
#
#   ./setup.sh <id> ssh           lock SSH to keys, proving a new key login works before it is kept
#   ./setup.sh <id> relay         everything else (server/install.sh)
#   ./setup.sh <id> reboot        install every pending update, reboot, and check it all came back
#   ./setup.sh <id> certificate   the Let's Encrypt certificate, once the server's DNS records exist
#   ./setup.sh <id> wt            `relay`, then bring back the WebTransport edge's certificate request
#                                 for CI to issue (wt-certs/<id>.csr.pem: commit it)
#   ./setup.sh <id> relay|wt --dry-run
#                                 what the server would change, with the differences; changes nothing
#
# <id> is a server of inventory.json. One server at a time: the other carries the calls meanwhile.
# A server whose entry says "webtransport": true also gets the edge (README.md "WebTransport edge"),
# whose binary is downloaded here, from the release wt-edge-release.json pins, never built there.
set -euo pipefail
cd "$(dirname "$0")"
fail() { echo "setup: $*" >&2; exit 1; }
[ $# -eq 2 ] || { [ $# -eq 3 ] && [ "$3" = --dry-run ]; } || fail "usage: ./setup.sh <id> ssh|relay|reboot|certificate|wt [--dry-run]"
ID="$1"
DRY_RUN="${3:-}"
[ -z "$DRY_RUN" ] || [ "$2" = relay ] || [ "$2" = wt ] || fail "--dry-run is for relay and wt"
WT="$(node -p 'require("./inventory.json").servers.find((s) => s.id === process.argv[1])?.webtransport === true' "$ID")"
REPO=Avarok-Cybersecurity/citadel-workspace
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

# The edge's binary, as CI built it: the pinned hash, and GitHub's attestation that CI built it.
fetch_edge() {
  pin() { node -p 'require("./wt-edge-release.json")[process.argv[1]]' "$1"; }
  local sha asset
  sha="$(pin sha256)"
  asset="$(pin asset)"
  [[ "$sha" =~ ^[0-9a-f]{64}$ ]] || fail "wt-edge-release.json pins no sha256: release the edge first"
  gh release download "$(pin tag)" --repo "$REPO" --pattern "$asset" --dir "$LOCAL/edge"
  [ "$(openssl dgst -sha256 -r "$LOCAL/edge/$asset" | cut -d' ' -f1)" = "$sha" ] || fail "$asset is not the pinned build"
  gh attestation verify "$LOCAL/edge/$asset" --repo "$REPO" >/dev/null || fail "GitHub does not attest $asset"
  install -m 755 "$LOCAL/edge/$asset" "$LOCAL/files/citadel-wt-edge"
}

copy_files() {
  node render.mjs "$ID" "$LOCAL/files"
  cp server/* wt-edge-release.json "$LOCAL/files/"
  if [ "$WT" = true ]; then fetch_edge; fi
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
  relay | wt)
    [ "$2" = relay ] || [ "$WT" = true ] || fail "$ID's entry in inventory.json does not turn webtransport on"
    copy_files
    if [ -n "$DRY_RUN" ]; then
      fresh 'sudo -n bash turn-setup/install.sh --dry-run; status=$?; rm -rf turn-setup; exit $status'
      exit 0
    fi
    fresh 'sudo -n bash turn-setup/install.sh'
    # The proof that the new firewall lets a login in; only now does it stay, and start at boot.
    fresh 'sudo -n systemctl stop citadel-firewall-drop.timer && sudo -n systemctl enable --quiet nftables && rm -rf turn-setup'
    if [ "$2" = wt ]; then
      host="$(node --input-type=module -e 'import { wtHost } from "./wt-host.mjs"; import i from "./inventory.json" with { type: "json" }; console.log(wtHost(i, process.argv[1]))' "$ID")"
      fresh 'sudo -n cat /etc/wt-edge/request.csr' > "$LOCAL/request.csr"
      openssl req -in "$LOCAL/request.csr" -noout -verify 2>/dev/null || fail "the server's certificate request does not verify"
      san="$(openssl req -in "$LOCAL/request.csr" -noout -text | grep -o 'DNS:[^, ]*' | sort -u | tr '\n' ' ')"
      [ "$san" = "DNS:$host " ] || fail "the server's certificate request names $san, not DNS:$host"
      mkdir -p wt-certs
      cp "$LOCAL/request.csr" "wt-certs/$ID.csr.pem"
      echo "commit deploy/turn/wt-certs/$ID.csr.pem; CI then issues its certificate (wt-edge-certs.yml)"
    fi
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
  *) fail "ssh, relay, reboot, certificate or wt, not $2" ;;
esac
