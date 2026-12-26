#!/usr/bin/env bash
# The VPN proof beside the relay (README.md "VPN proof", docs/plans/vpn/14), run as root by
# setup.sh from the directory it staged, which holds render-vpn-proof.mjs's files.
#
#   install-vpn-proof.sh install [--dry-run]
#   install-vpn-proof.sh remove [--dry-run]
#   install-vpn-proof.sh keep              the client only, read-only: the host's own traffic stays on its
#                                          uplink (the watch, until the tunnel is up)
#   install-vpn-proof.sh scope             the client only, read-only: its tunnel carries its targets and
#                                          nothing the host needs for itself (vpn-proof-run.sh's watch)
#   install-vpn-proof.sh untouched         read-only: the host's own defaults, lookups and services are as
#                                          they were (vpn-proof-drill.sh, with an agent hung or dead)
#   install-vpn-proof.sh lease [<seconds>] the run is still there: the drop timer starts again
#   install-vpn-proof.sh revert-network    the proof's own drop timer: stops the proof, takes out
#                                          its rules, its table and its device, restores the switches
#
# A guest: it never changes coturn, the WebTransport edge, their timers, /etc/nftables.conf or
# /etc/sysctl.d. Its accepts in coturn's live table are tagged and removed by handle; its own table
# holds every restriction, is loaded before the accepts and removed after them.
set -euo pipefail
cd "$(dirname "$0")"
MODE="${1:-}"
DRY=no
if [ "${2:-}" = --dry-run ]; then DRY=yes; fi
export DRY
# shellcheck source=put.sh
. ./put.sh
fail() { echo "install-vpn-proof: $*" >&2; exit 1; }
say() { printf '== %s\n' "$*"; }
case "$MODE" in install | remove | revert-network | scope | keep | untouched | lease) ;; *) fail "install, remove, scope, keep, untouched, lease or revert-network [--dry-run], not '$MODE'" ;; esac

ENV=vpn-proof.env
[ -s "$ENV" ] || fail "no $ENV beside this script: setup.sh renders it"
grep -qvE '^(#.*|[A-Z][A-Z0-9_]*=[A-Za-z0-9_./:-]*)$' "$ENV" && fail "$ENV holds a line that is not NAME=value"
# shellcheck source=/dev/null
. "./$ENV"
for name in ROLE DEVICE UPLINK UNIT DEREGISTER_UNIT ACCOUNT USER_NAME BINARY ETC STATE TABLE AGENT_TABLE V6_GUARD_TABLE COMMENT DROP_MINUTES EXIT_UP_SECONDS PROC_SYS RESOLV_CONF LIB RECORD_DIR BENCH_DEVICE HELPER_UNIT HELPER_BINARY HELPER_JOURNAL HELPER_CALLERS HELPER_TABLE; do
  [ -n "${!name:-}" ] || fail "$ENV sets no $name"
done
case "$ROLE" in exit | client) ;; *) fail "$ENV: ROLE is exit or client, not '$ROLE'" ;; esac
# shellcheck source=vpn-proof-client.sh
if [ "$ROLE" = client ]; then . ./vpn-proof-client.sh; fi
RECORD=$RECORD_DIR/sysctl.before
DROP=citadel-vpn-proof-drop
switches() { bash ./vpn-proof-sysctl.sh "$PROC_SYS" "$UPLINK" "$@"; }

# The proof's tagged accepts in coturn's table, by handle; none when that table is gone.
untag() {
  local chain handle
  for chain in input untracked_in forward; do
    { nft -a list chain inet turn "$chain" 2>/dev/null || true; } \
      | sed -n "s/.* comment \"$COMMENT\" # handle \([0-9][0-9]*\)$/\1/p" \
      | while read -r handle; do act nft delete rule inet turn "$chain" handle "$handle"; done
  done
}
drop_pending() { [ -n "$(systemctl list-timers --all --no-legend "$DROP.timer" 2>/dev/null)" ]; }
arm_drop() {
  if drop_pending; then act systemctl stop "$DROP.timer"; fi
  act systemd-run --quiet --collect --unit="$DROP" --on-active="$1" /bin/bash "$LIB/install-vpn-proof.sh" revert-network
}
drop_table() { if nft list table inet "$1" >/dev/null 2>&1; then act nft delete table inet "$1"; fi; }

# Stop first, so nothing re-adds; then the accepts, then the restrictions; then the switches.
revert_network() {
  local gone=yes
  say "the proof stops, and its network changes come out"
  if systemctl cat "$UNIT" >/dev/null 2>&1; then act systemctl stop "$UNIT"; fi
  if [ "$ROLE" = client ]; then client_revert || gone=no; fi
  untag
  drop_table "$TABLE"
  if ip link show dev "$BENCH_DEVICE" >/dev/null 2>&1; then act ip link delete dev "$BENCH_DEVICE"; fi
  if [ "$ROLE" = exit ]; then
    drop_table "$AGENT_TABLE"
    drop_table "$V6_GUARD_TABLE"
    if ip link show dev "$DEVICE" >/dev/null 2>&1; then act ip link delete dev "$DEVICE"; fi
    if [ -s "$RECORD" ]; then switches restore "$RECORD"; else echo "no record of the switches: none was changed"; fi
  fi
  [ "$gone" = yes ] || fail "the tunnel is not wholly gone: the helper's journal and the proof's files are kept, see journalctl -u $HELPER_UNIT"
}

if [ "$MODE" = revert-network ]; then revert_network; exit 0; fi
if [ "$MODE" = untouched ]; then . ./vpn-proof-untouched.sh; untouched_ok; exit; fi
if [ "$MODE" = lease ]; then
  drop_pending || fail "the drop timer is not running: this host has taken the proof's network off, or is doing so"
  [[ "${2:-${DROP_MINUTES}min}" =~ ^[0-9]+(min)?$ ]] || fail "lease [<seconds>]"
  arm_drop "${2:-${DROP_MINUTES}min}"
  exit 0
fi
if [ "$MODE" = scope ]; then [ "$ROLE" = client ] || fail "scope is the client's"; client_scope_ok; exit; fi
if [ "$MODE" = keep ]; then [ "$ROLE" = client ] || fail "keep is the client's"; client_keep_ok; exit; fi

# The staging account the agent registered, while its store, binary and password are still here.
# A failure is reported once the host is clean: the host comes first, the account second.
deregister() {
  if [ -z "$(ls -A "$STATE" 2>/dev/null)" ]; then echo "the agent's store holds no account: nothing to deregister"; return 0; fi
  say "the staging account is deregistered"
  act systemctl start "$DEREGISTER_UNIT"
}

if [ "$MODE" = remove ]; then
  revert_network
  DEREGISTERED=yes
  deregister || DEREGISTERED=no
  say "the proof's files, user and state"
  if drop_pending; then act systemctl stop "$DROP.timer"; fi
  paths=("/etc/systemd/system/$UNIT.service" "/etc/systemd/system/$DEREGISTER_UNIT.service" "$BINARY" "$ETC" "$STATE" /opt/citadel-vpn-proof)
  if [ "$ROLE" = client ]; then mapfile -t -O "${#paths[@]}" paths < <(client_paths); fi
  for path in "${paths[@]}"; do
    if [ -e "$path" ] || [ -L "$path" ]; then act rm -rf "$path"; fi
  done
  act systemctl daemon-reload
  if getent passwd "$USER_NAME" >/dev/null 2>&1; then act userdel "$USER_NAME"; fi
  for path in "$LIB" "$RECORD_DIR"; do if [ -e "$path" ]; then act rm -rf "$path"; fi; done
  [ "$DRY" = yes ] || echo "the proof is gone; compare a new snapshot with the first (vpn-proof-run.sh)"
  [ "$DEREGISTERED" = yes ] || fail "the host is clean, but the staging account $ACCOUNT was NOT deregistered: see journalctl -u $DEREGISTER_UNIT, and deregister it by hand"
  exit 0
fi

say "what the host must already be"
nft list table inet turn >/dev/null 2>&1 || fail "coturn's firewall (table inet turn) is not loaded: set the relay up first"
route="$(ip -o -4 route show default | sed -n '1s/.* dev \([^ ]*\).*/\1/p')"
[ "$route" = "$UPLINK" ] || fail "the default route leaves by '$route', not the inventory's uplink '$UPLINK'"
route6="$(ip -o -6 route show default | sed -n '1s/.* dev \([^ ]*\).*/\1/p')"
[ -z "$route6" ] || [ "$route6" = "$UPLINK" ] || fail "the IPv6 default route leaves by '$route6', not '$UPLINK'"
if [ "$ROLE" = client ]; then client_precheck; fi

say "the binary, as CI built it"
pin() { python3 -c 'import json,sys; v=json.load(open("vpn-proof-release.json"))[sys.argv[1]]; assert v, sys.argv[1]; print(v)' "$1"; }
VERSION="$(pin version)"
SHA256="$(pin sha256)"
[[ "$SHA256" =~ ^[0-9a-f]{64}$ ]] || fail "vpn-proof-release.json pins no sha256 ($SHA256): release the vpn agent first"
HOME_OF=/opt/citadel-vpn-proof/$VERSION
RESTART=no
if [ -e citadel-vpn-proof-agent ]; then
  got="$(openssl dgst -sha256 -r citadel-vpn-proof-agent | cut -d' ' -f1)"
  [ "$got" = "$SHA256" ] || fail "citadel-vpn-proof-agent is $got, not the pinned $SHA256"
  if put citadel-vpn-proof-agent "$HOME_OF/citadel-vpn-proof-agent" 755 root; then RESTART=yes; fi
elif [ "$DRY" = yes ]; then
  [ -x "$HOME_OF/citadel-vpn-proof-agent" ] || echo "would install the agent $VERSION ($SHA256), brought by setup.sh"
else
  fail "no citadel-vpn-proof-agent beside this script: setup.sh brings it"
fi
if [ "$(readlink "$BINARY" || true)" != "$HOME_OF/citadel-vpn-proof-agent" ]; then act ln -sfn "$HOME_OF/citadel-vpn-proof-agent" "$BINARY"; RESTART=yes; fi
if [ "$ROLE" = client ]; then client_install_binary; fi
# The benchmark (docs/plans/vpn/14 §14.5), pinned the same way, beside the proof's scripts.
BENCH_SHA256="$(pin bench_sha256)"
if [ -e tun_profile_bench ]; then
  got="$(openssl dgst -sha256 -r tun_profile_bench | cut -d' ' -f1)"
  [ "$got" = "$BENCH_SHA256" ] || fail "tun_profile_bench is $got, not the pinned $BENCH_SHA256"
fi

say "its user and its files"
getent passwd "$USER_NAME" >/dev/null 2>&1 || act useradd --system --no-create-home --home-dir /nonexistent --shell /usr/sbin/nologin "$USER_NAME"
act install -d -m 750 -o root -g "$USER_NAME" "$ETC"
act install -d -m 700 -o root -g root "$LIB" "$RECORD_DIR"
# The account's password: sent by setup.sh, never shown, never in a dry run's difference.
if [ -s password ]; then
  if ! cmp -s password "$ETC/password"; then act install -m 600 -o root -g root password "$ETC/password"; echo "updated $ETC/password (withheld)"; RESTART=yes; fi
elif [ ! -s "$ETC/password" ]; then
  [ "$DRY" = yes ] || fail "no password beside this script, and none installed: setup.sh sends it"
  echo "would install $ETC/password from setup.sh (withheld)"
fi
if put vpn-proof.toml "$ETC/vpn-proof.toml" 640 "$USER_NAME"; then RESTART=yes; fi
if put "$UNIT.service" "/etc/systemd/system/$UNIT.service" 644 root; then RESTART=yes; fi
put "$DEREGISTER_UNIT.service" "/etc/systemd/system/$DEREGISTER_UNIT.service" 644 root || true
for file in install-vpn-proof.sh vpn-proof-untouched.sh vpn-proof-sysctl.sh put.sh "$ENV" vpn-proof.nft vpn-proof-turn.nft vpn-proof-v6-guard.nft; do
  if [ -e "$file" ]; then put "$file" "$LIB/$file" 644 root || true; fi
done
if [ -e tun_profile_bench ]; then put tun_profile_bench "$LIB/tun_profile_bench" 700 root || true; fi
if [ "$ROLE" = client ]; then client_install_files; fi

if [ "$ROLE" = exit ]; then
  say "the forwarding switches, recorded before anything changes"
  switches record "$RECORD"
fi

say "firewall: the proof's table, then its accepts in coturn's"
if getent passwd "$USER_NAME" >/dev/null 2>&1; then
  nft --check --file vpn-proof.nft
  nft --check --file vpn-proof-turn.nft
else
  echo "would check the tables once $USER_NAME exists"
fi
# Dropped again in DROP_MINUTES unless a new login says `lease`: setup.sh once, then the run's watch
# every round. So a host nobody can reach takes the proof off by itself. Its own unit, never coturn's: it removes only what the proof added.
arm_drop "${DROP_MINUTES}min"
act nft --file vpn-proof.nft
untag
act nft --file vpn-proof-turn.nft

if [ "$ROLE" = exit ]; then
  say "IPv6 forwarding"
  how="$(switches decide)"
  case "$how" in
    per-device) echo "the kernel forwards IPv6 per device: the exit sets force_forwarding on its device and $UPLINK itself" ;;
    already) echo "IPv6 forwarding was already on host-wide: nothing changes" ;;
    host-wide)
      # The guard first, then router advertisements kept on the uplink, then the switch.
      act nft --file vpn-proof-v6-guard.nft
      if [ "$(cat "$PROC_SYS/net/ipv6/conf/$UPLINK/accept_ra")" = 1 ]; then switches set "net/ipv6/conf/$UPLINK/accept_ra" 2; fi
      switches set net/ipv6/conf/all/forwarding 1
      ;;
    *) fail "the host has no IPv6, and the proof's exit is dual-stack" ;;
  esac
fi

say "the proof"
act systemctl daemon-reload
if [ "$ROLE" = client ]; then client_start; fi
if [ "$RESTART" = yes ]; then act systemctl restart "$UNIT"; else act systemctl start "$UNIT"; fi
act systemctl is-active "$UNIT"
if [ "$ROLE" = client ]; then client_verify; fi
if [ "$ROLE" = exit ] && [ "$DRY" = no ]; then
  say "the exit has signed in: its agent opens $DEVICE only then, and the client's needs its account"
  deadline=$((SECONDS + EXIT_UP_SECONDS))
  until ip link show dev "$DEVICE" >/dev/null 2>&1; do
    [ "$SECONDS" -lt "$deadline" ] || fail "no $DEVICE after $EXIT_UP_SECONDS s: the exit's agent has not signed in; see journalctl -u $UNIT"
    sleep 1
  done
fi
[ "$DRY" = yes ] || echo "the proof runs; it takes itself off in $DROP_MINUTES minutes unless the run renews it"
