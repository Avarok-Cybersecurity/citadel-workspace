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
#   ./setup.sh <id> vpn-proof [--remove] [--dry-run]
#                                 the pre-deploy VPN proof's guest unit on a server whose entry has a
#                                 vpn_proof role, or its removal (README.md "VPN proof"); the account's
#                                 password comes from VPN_PROOF_PASSWORD_<ID> and is never shown, the
#                                 proof's workspace from VPN_PROOF_SERVER (wss://<proof host>/<org>, or <host>:<port>), and the
#                                 client's public test endpoints from VPN_PROOF_TARGETS (a,b,...);
#                                 VPN_PROOF_AUDIENCE=workspace has the exit serve every member the
#                                 workspace server allows, instead of the inventory's named peers
#
# <id> is a server of inventory.json. One server at a time: the other carries the calls meanwhile.
# A server whose entry says "webtransport": true also gets the edge (README.md "WebTransport edge"),
# whose binary is downloaded here, from the release wt-edge-release.json pins, never built there.
set -euo pipefail
cd "$(dirname "$0")"
fail() { echo "setup: $*" >&2; exit 1; }
USAGE="usage: ./setup.sh <id> ssh|relay|reboot|certificate|wt [--dry-run] | <id> vpn-proof [--remove] [--dry-run]"
[ $# -ge 2 ] && [ $# -le 4 ] || fail "$USAGE"
ID="$1"
DRY_RUN=""
REMOVE=""
for flag in "${@:3}"; do
  case "$flag" in --dry-run) DRY_RUN=--dry-run ;; --remove) REMOVE=--remove ;; *) fail "$USAGE" ;; esac
done
[ -z "$DRY_RUN" ] || [ "$2" = relay ] || [ "$2" = wt ] || [ "$2" = vpn-proof ] || fail "--dry-run is for relay, wt and vpn-proof"
[ -z "$REMOVE" ] || [ "$2" = vpn-proof ] || fail "--remove is for vpn-proof"
[ "$2" != vpn-proof ] || [ -n "$REMOVE" ] || [ -n "${VPN_PROOF_SERVER:-}" ] \
  || fail "VPN_PROOF_SERVER is not set to the proof's workspace (README.md \"VPN proof\")"
WT="$(node -p 'require("./inventory.json").servers.find((s) => s.id === process.argv[1])?.webtransport === true' "$ID")"
REPO=Avarok-Cybersecurity/citadel-workspace
# shellcheck source=login.sh
. ./login.sh

# No relay set-up or reboot while the VPN proof is a guest here: coturn's firewall begins with a
# flush, which would take the proof's rules out mid-run, and a reboot resets its switches.
proof_installed() {
  local marks status=0
  marks="$(node --input-type=module -e 'import { VPN_PROOF as p } from "./limits.mjs"; console.log(`test -e /etc/systemd/system/${p.unit}.service || test -e ${p.recordDir}`)')"
  fresh "$marks" || status=$?
  case "$status" in 0) return 0 ;; 1) return 1 ;; *) fail "could not ask $ID whether the VPN proof is installed (ssh said $status)" ;; esac
}
case "$2" in
  relay | wt | reboot)
    if [ -z "$DRY_RUN" ] && proof_installed; then fail "the VPN proof is installed on $ID: no $2 until ./setup.sh $ID vpn-proof --remove (README.md \"VPN proof\")"; fi ;;
esac

LOCAL="$(mktemp -d)"
HELD=""
cleanup() { [ -z "$HELD" ] || ssh -o ControlPath="$HELD" -O exit "$LOGIN" 2>/dev/null || true; rm -rf "$LOCAL"; }
trap cleanup EXIT

# A binary as CI built it: the hash <record> pins, and GitHub's attestation that CI built it.
# <prefix> picks a second asset of the same release (bench_: bench_asset, bench_sha256).
fetch_pinned() {
  local record="$1" dest="$2" prefix="${3:-}" sha asset
  pin() { node -p 'require(process.argv[1])[process.argv[2]]' "./$record" "$1"; }
  sha="$(pin "${prefix}sha256")"
  asset="$(pin "${prefix}asset")"
  [[ "$sha" =~ ^[0-9a-f]{64}$ ]] || fail "$record pins no sha256 ($sha): release it first"
  gh release download "$(pin tag)" --repo "$REPO" --pattern "$asset" --dir "$LOCAL/pinned"
  [ "$(openssl dgst -sha256 -r "$LOCAL/pinned/$asset" | cut -d' ' -f1)" = "$sha" ] || fail "$asset is not the pinned build"
  gh attestation verify "$LOCAL/pinned/$asset" --repo "$REPO" >/dev/null || fail "GitHub does not attest $asset"
  install -m 755 "$LOCAL/pinned/$asset" "$LOCAL/files/$dest"
}
fetch_edge() { fetch_pinned wt-edge-release.json citadel-wt-edge; }

# The VPN proof's files (render-vpn-proof.mjs), its scripts, and for an install its binary and
# the account's password, which goes to the server through the login and is never printed.
stage_proof() {
  PROOF_ROLE="$(node -p 'require("./inventory.json").servers.find((s) => s.id === process.argv[1])?.vpn_proof?.role ?? ""' "$ID")"
  [ -n "$PROOF_ROLE" ] || fail "$ID has no vpn_proof role in inventory.json"
  if [ -n "$REMOVE" ]; then
    node render-vpn-proof.mjs "$ID" "$LOCAL/files" --removal
  elif [ "$PROOF_ROLE" = client ]; then
    [ -n "${VPN_PROOF_TARGETS:-}" ] || fail "VPN_PROOF_TARGETS is not set to the public test endpoints' addresses (README.md \"VPN proof\")"
    node render-vpn-proof.mjs "$ID" "$LOCAL/files" --workspace-server "$VPN_PROOF_SERVER" --targets "$VPN_PROOF_TARGETS"
  elif [ -n "${VPN_PROOF_AUDIENCE:-}" ]; then
    node render-vpn-proof.mjs "$ID" "$LOCAL/files" --workspace-server "$VPN_PROOF_SERVER" --audience "$VPN_PROOF_AUDIENCE"
  else
    node render-vpn-proof.mjs "$ID" "$LOCAL/files" --workspace-server "$VPN_PROOF_SERVER"
  fi
  cp server/install-vpn-proof.sh server/vpn-proof-sysctl.sh server/vpn-proof-client.sh server/vpn-proof-untouched.sh server/vpn-proof-udp.py server/vpn-proof-flags.sh server/put.sh vpn-proof-release.json "$LOCAL/files/"
  if [ -z "$REMOVE" ]; then
    fetch_pinned vpn-proof-release.json citadel-vpn-proof-agent
    fetch_pinned vpn-proof-release.json tun_profile_bench bench_
    if [ "$PROOF_ROLE" = client ]; then fetch_pinned vpn-proof-release.json citadel-vpn-proof-helper helper_; fi
    if [ -z "$DRY_RUN" ]; then
      local name
      name="VPN_PROOF_PASSWORD_$(printf '%s' "$ID" | tr '[:lower:]' '[:upper:]')"
      [ -n "${!name:-}" ] || fail "$name is not set to the proof account's password"
      (umask 077; printf '%s\n' "${!name}" > "$LOCAL/files/password")
    fi
  fi
  fresh 'rm -rf turn-setup && mkdir -m 700 turn-setup'
  tar -C "$LOCAL/files" -cf - . | fresh 'tar -C turn-setup -xf -'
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
  vpn-proof)
    stage_proof
    mode=install
    [ -z "$REMOVE" ] || mode=remove
    if [ "$mode" = install ]; then fresh 'bash turn-setup/vpn-proof-flags.sh || { rm -rf turn-setup; exit 1; }'; fi
    # The password leaves the server's disk whatever happens; the installed copy is the credential.
    fresh "sudo -n bash turn-setup/install-vpn-proof.sh $mode $DRY_RUN; status=\$?; rm -f turn-setup/password; exit \$status"
    if [ "$mode" = install ] && [ -z "$DRY_RUN" ]; then
      # The proof that the proof's firewall lets a login in: only a new login renews the drop timer.
      fresh "sudo -n bash $(node --input-type=module -e 'import { VPN_PROOF } from "./limits.mjs"; console.log(VPN_PROOF.lib)')/install-vpn-proof.sh lease && rm -rf turn-setup"
      echo "the proof runs on $ID, and takes its network off by itself unless vpn-proof-run.sh's watch goes on renewing it; remove it with ./setup.sh $ID vpn-proof --remove"
    else
      fresh 'rm -rf turn-setup'
    fi
    ;;
  *) fail "ssh, relay, reboot, certificate, wt or vpn-proof, not $2" ;;
esac
