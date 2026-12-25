#!/usr/bin/env bash
# The VPN proof's direct leg, on the wire: two hosts that each carry coturn's rendered table and
# their role's tagged accepts open no port for the agent, so its P2P UDP goes direct only because
# hole punching sends from both ends and coturn's `ct state established,related accept` admits the
# replies. Two network namespaces, nothing on the machine itself. Root, Linux; run by CI
# (validate.yml, turn-relay-tests).
#
#   vpn-proof-direct.sh <coturn nftables.conf> <the exit's rendered dir> <the client's rendered dir> pass|noestablished
#
# pass:          in both families both ends hear each other, each from a port the system's
#                ephemeral range would give (server/sysctl.conf), which nothing accepts by port.
# noestablished: coturn's established/related accept taken out of both hosts: in both families
#                neither end hears the other.
#
# The addresses are outside every set the proof drops (limits.mjs DENIED_PEERS); they exist only
# inside the test's namespaces.
set -euo pipefail
fail() { echo "vpn-proof-direct: $*" >&2; exit 1; }
[ $# = 4 ] || fail "usage: vpn-proof-direct.sh <coturn nftables.conf> <exit's dir> <client's dir> pass|noestablished"
COTURN="$1" EXIT_DIR="$2" CLIENT_DIR="$3" MODE="$4"
case "$MODE" in pass | noestablished) ;; *) fail "pass or noestablished, not '$MODE'" ;; esac
[ "$(id -u)" = 0 ] || fail "run as root"
HERE="$(cd "$(dirname "$0")" && pwd)"
read -r EPH_MIN EPH_MAX < <(sed -n 's/^net\.ipv4\.ip_local_port_range = \([0-9]*\) \([0-9]*\)$/\1 \2/p' "$HERE/../../server/sysctl.conf")
[ -n "${EPH_MIN:-}" ] || fail "server/sysctl.conf sets no ephemeral range"
# One port inside the relays' ephemeral range per end, as the system would choose.
PA=$((EPH_MIN + 101)) PB=$((EPH_MIN + 202))
[ "$PB" -le "$EPH_MAX" ] || fail "the ephemeral range $EPH_MIN-$EPH_MAX is too narrow"
A4=11.22.34.1 B4=11.22.34.2 A6=2a0d:7600:7601::1 B6=2a0d:7600:7601::2

EX="vpnde$$" CL="vpndc$$" PIDS=()
cleanup() {
  for pid in "${PIDS[@]}"; do kill "$pid" 2>/dev/null || true; done
  for ns in "$EX" "$CL"; do ip netns delete "$ns" 2>/dev/null || true; done
}
trap cleanup EXIT
nsx() { local ns="$1"; shift; ip netns exec "$ns" "$@"; }

for ns in "$EX" "$CL"; do ip netns add "$ns"; ip -n "$ns" link set lo up; done
ip link add w0 netns "$EX" type veth peer name w0 netns "$CL"
ip -n "$EX" addr add "$A4/24" dev w0
ip -n "$EX" addr add "$A6/64" dev w0 nodad
ip -n "$CL" addr add "$B4/24" dev w0
ip -n "$CL" addr add "$B6/64" dev w0 nodad
ip -n "$EX" link set w0 up; ip -n "$CL" link set w0 up

for pair in "$EX $EXIT_DIR" "$CL $CLIENT_DIR"; do
  read -r ns dir <<<"$pair"
  nsx "$ns" nft --file "$COTURN"
  nsx "$ns" nft --file "$dir/vpn-proof.nft"
  nsx "$ns" nft --file "$dir/vpn-proof-turn.nft"
  if [ "$MODE" = noestablished ]; then
    handle="$(nsx "$ns" nft -a list chain inet turn input \
      | sed -n 's/^[[:space:]]*ct state established,related accept # handle \([0-9]*\)$/\1/p')"
    [ -n "$handle" ] || fail "no established/related accept in $ns's input chain to take out"
    nsx "$ns" nft delete rule inet turn input handle "$handle"
    [ -z "$(nsx "$ns" nft list chain inet turn input | sed -n '/ct state established,related accept/p')" ] || fail "the accept is still there"
  fi
done

ok=0 failed=0
for pair in "4 $A4 $B4" "6 $A6 $B6"; do
  read -r family a b <<<"$pair"
  nsx "$EX" python3 "$HERE/udp-punch.py" "$PA" "$b" "$PB" 5 & ea=$!
  nsx "$CL" python3 "$HERE/udp-punch.py" "$PB" "$a" "$PA" 5 & eb=$!
  PIDS=("$ea" "$eb")
  heard=0
  wait "$ea" && heard=$((heard + 1))
  wait "$eb" && heard=$((heard + 1))
  if [ "$heard" = 2 ]; then
    echo "IPv$family: both ends heard each other, from ports $PA and $PB that no rule opens"
    ok=$((ok + 1))
  else
    echo "IPv$family: $heard of 2 ends heard the other"
    failed=$((failed + 1))
  fi
done

if [ "$MODE" = pass ]; then
  [ "$failed" = 0 ] || fail "with coturn's table as rendered, $failed of 2 families did not go direct"
  echo "vpn-proof-direct: pass: both families went direct through two hosts' tables, no port opened"
else
  [ "$ok" = 0 ] || fail "with the established accept out, $ok of 2 families still went direct: this test cannot see it"
  echo "vpn-proof-direct: noestablished: with the accept out, neither family went direct, as it must"
fi
