#!/usr/bin/env bash
# The two proof relays' TURN secrets, on this machine only while a proof runs, for its probes.
#
#   ./vpn-proof-secrets.sh copy <dir>            shortly before `vpn-proof-run.sh begin`: each relay's
#                                                /etc/turn/secret into <dir>/relay-<id>.turn-secret (0600)
#   ./vpn-proof-secrets.sh probe <dir> <args>    probe/cli.mjs <args>, the one process given them
#   ./vpn-proof-secrets.sh delete <dir>          after teardown, or when the run is called off
#
# A value goes from the login's output straight into its file: never shown, never an argument.
# <dir> is the operator's own, mode 700, outside this repository.
set -euo pipefail
fail() { echo "vpn-proof-secrets: $*" >&2; exit 1; }
MODE="${1:-}" DIR="${2:-}"
[ $# -ge 2 ] && [ -d "$DIR" ] || fail "usage: vpn-proof-secrets.sh copy|probe|delete <dir> [probe arguments]"
DIR="$(cd "$DIR" && pwd -P)"
cd "$(dirname "$0")"
# GNU first: its `-f` asks about the file system, and prints that before it fails.
mode() { stat -c %a "$1" 2>/dev/null || stat -f %Lp "$1"; }
IDS="$(node --input-type=module -e '
import i from "./inventory.json" with { type: "json" };
import { proofServers, readVpnProof } from "./vpn-proof-inventory.mjs";
const { exit, client } = proofServers(readVpnProof(i));
console.log(exit.id, client.id);')" || fail "inventory.json names no VPN proof"
file() { printf '%s/relay-%s.turn-secret' "$DIR" "$1"; }
remove() { rm -f "$DIR"/relay-*.turn-secret "$DIR"/.relay-*; }
whole() { [ "$(mode "$1")" = 600 ] && LC_ALL=C grep -Eqx '[0-9a-f]{64}' "$1"; }

# shellcheck disable=SC2034 # ID is read by login.sh
read_secret() { (ID="$1"; . ./login.sh; fresh 'sudo -n cat /etc/turn/secret'); }

case "$MODE" in
  copy)
    [ "$(mode "$DIR")" = 700 ] || fail "$DIR is mode $(mode "$DIR"), not 700"
    ! git -C "$DIR" rev-parse --git-dir >/dev/null 2>&1 || fail "$DIR is inside a repository"
    umask 077
    # Both or neither: what a failed copy leaves is nothing.
    trap 'remove' EXIT
    for id in $IDS; do
      tmp="$(mktemp "$DIR/.relay-$id.XXXXXX")"
      read_secret "$id" > "$tmp" || fail "$id did not give its secret"
      whole "$tmp" || fail "$id's answer is not a relay's secret (not shown)"
      mv "$tmp" "$(file "$id")"
      echo "$id: copied (not shown)"
    done
    trap - EXIT
    ;;
  probe)
    shift 2
    for id in $IDS; do
      whole "$(file "$id")" || fail "no secret of $id in $DIR: copy first"
      name="TURN_SECRET_$(printf '%s' "$id" | tr '[:lower:]' '[:upper:]')"
      printf -v "$name" '%s' "$(cat "$(file "$id")")"
      export "${name?}"
    done
    exec node probe/cli.mjs "$@"
    ;;
  delete)
    remove
    left="$(find "$DIR" -maxdepth 1 \( -name 'relay-*.turn-secret' -o -name '.relay-*' \) | wc -l | tr -d ' ')"
    [ "$left" = 0 ] || fail "$left secret file(s) are STILL in $DIR"
    echo "the relays' secrets are gone from this machine"
    ;;
  *) fail "copy, probe or delete, not '$MODE'" ;;
esac
