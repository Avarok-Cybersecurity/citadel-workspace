# shellcheck shell=bash
# Shared by vpn-proof-run.sh and vpn-proof-bench.sh, from this directory: the two proof hosts, a
# login to each, the run's directory, and what the relays carry for real people right now.
fail() { echo "$(basename "$0" .sh): $*" >&2; exit 1; }
say() { printf '%s == %s\n' "$(date -u +%H:%M:%S)" "$*"; }

# `limit unit`, `limit load.sampleSeconds`: a value of limits.mjs VPN_PROOF.
limit() { node --input-type=module -e 'import { VPN_PROOF } from "./limits.mjs"; console.log(process.argv[1].split(".").reduce((o, k) => o[k], VPN_PROOF))' "$1"; }
EXIT=""
CLIENT=""
UPLINKS=""
hosts() {
  local ids
  ids="$(node --input-type=module -e '
import i from "./inventory.json" with { type: "json" };
import { proofServers, readVpnProof } from "./vpn-proof-inventory.mjs";
const { exit, client } = proofServers(readVpnProof(i));
console.log(exit.id, client.id, `${exit.id}=${exit.uplink} ${client.id}=${client.uplink}`);')" || fail "inventory.json names no VPN proof to run"
  # shellcheck disable=SC2034 # EXIT and CLIENT are the callers'
  read -r EXIT CLIENT UPLINKS <<<"$ids"
}

need_dir() {
  hosts
  [ -n "$DIR" ] || fail "$CMD needs a directory outside this repository"
  mkdir -p "$DIR"
  local real root
  real="$(cd "$DIR" && pwd -P)"
  root="$(git rev-parse --show-toplevel)"
  root="$(cd "$root" && pwd -P)"
  case "$real/" in "$root/"*) fail "$DIR is inside the repository; its snapshots hold addresses" ;; esac
  DIR="$real"
}

# shellcheck disable=SC2034 # ID is read by login.sh
on_host() { (ID="$1"; shift; . ./login.sh; fresh "$@"); }

# Both relays' load into $DIR/load-<id>.txt (vpn-proof-load.mjs hostLoad reads it): the open relay
# ports and the uplink's bytes, twice. Reads only.
loads() {
  local id uplink reading wait
  wait="$(limit load.sampleSeconds)"
  for id in "$EXIT" "$CLIENT"; do
    uplink="$(tr ' ' '\n' <<<"$UPLINKS" | sed -n "s/^$id=//p")"
    reading="ss -Huan | awk '{ for (i = 1; i <= NF; i++) if (\$i ~ /:[0-9]+\$/) { print \"udp \" \$i; break } }'; echo uplink \$(cat /sys/class/net/$uplink/statistics/rx_bytes /sys/class/net/$uplink/statistics/tx_bytes)"
    on_host "$id" "$reading; sleep $wait; echo ===; $reading" > "$DIR/load-$id.txt" || return 1
  done
}
