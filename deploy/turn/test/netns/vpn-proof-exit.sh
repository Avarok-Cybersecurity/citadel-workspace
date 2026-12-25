#!/usr/bin/env bash
# The VPN proof's exit, on the wire (docs/plans/vpn/14 §14.2.1): a tunnelled client sends UDP to a
# destination port above 49152, through an exit that carries coturn's rendered table, the proof's
# table and accepts, its IPv6 guard and a stand-in for the agent's own NAT (citadel_vpn::ruleset).
# Three network namespaces, nothing on the machine itself. Root, Linux; run by CI
# (validate.yml, turn-relay-tests).
#
#   vpn-proof-exit.sh <coturn nftables.conf> <the exit's rendered directory> pass|untracked|nat
#
# pass:      in both families the exchange leaves from the uplink's address on a port of the proof's
#            NAT range, and the answer comes back.
# untracked: the tunnel's skip of coturn's `untracked_in` taken out: the datagram is never
#            translated, so in both families nothing comes back.
# nat:       the proof's masquerade taken out: the agent's own keeps the client's port, 50000, so the
#            answer arrives on a port coturn marks untracked, is never translated back, and is lost.
#
# The far end's addresses are outside every set the proof drops (limits.mjs DENIED_PEERS, which
# holds the documentation ranges); they exist only inside the test's namespaces.
set -euo pipefail
fail() { echo "vpn-proof-exit: $*" >&2; exit 1; }
[ $# = 3 ] || fail "usage: vpn-proof-exit.sh <coturn nftables.conf> <exit's directory> pass|untracked|nat"
COTURN="$1" DIR="$2" MODE="$3"
case "$MODE" in pass | untracked | nat) ;; *) fail "pass, untracked or nat, not '$MODE'" ;; esac
[ "$(id -u)" = 0 ] || fail "run as root"
HERE="$(cd "$(dirname "$0")" && pwd)"
# shellcheck source=/dev/null
. "$DIR/vpn-proof.env"
[ "$ROLE" = exit ] || fail "$DIR is not an exit's"
read -r POOL PREFIX NAT_MIN NAT_MAX < <(node --input-type=module -e '
  const { VPN_PROOF: p } = await import(process.argv[1]);
  console.log(p.v4Pool, p.v6Prefix, p.natMin, p.natMax);' "$HERE/../../limits.mjs") || fail "could not read the proof's pool, prefix and port range from limits.mjs"
[[ "$POOL" =~ ^([0-9]+\.[0-9]+\.[0-9]+\.)0/24$ ]] || fail "the pool $POOL is not a /24"
NET4="${BASH_REMATCH[1]}"
[[ "$PREFIX" =~ ^([0-9a-f:]+::)/64$ ]] || fail "the prefix $PREFIX is not a /64 ending in ::"
NET6="${BASH_REMATCH[1]}"
UP4=11.22.33.11 FAR4=11.22.33.50 UP6=2a0d:7600:7600::11 FAR6=2a0d:7600:7600::50
PORT=50001 FROM=50000

CL="vpnc$$" EX="vpne$$" FAR="vpnf$$" MIRROR=""
cleanup() {
  if [ -n "$MIRROR" ]; then kill "$MIRROR" 2>/dev/null || true; fi
  for ns in "$CL" "$EX" "$FAR"; do ip netns delete "$ns" 2>/dev/null || true; done
}
trap cleanup EXIT
nsx() { local ns="$1"; shift; ip netns exec "$ns" "$@"; }
mac() { ip -n "$1" -o link show dev "$2" | sed -n 's/.*link\/ether \([0-9a-f:]*\).*/\1/p'; }

for ns in "$CL" "$EX" "$FAR"; do ip netns add "$ns"; ip -n "$ns" link set lo up; done
ip link add c0 netns "$CL" type veth peer name "$DEVICE" netns "$EX"
ip link add "$UPLINK" netns "$EX" type veth peer name f0 netns "$FAR"
ip -n "$CL" addr add "${NET4}2/24" dev c0
ip -n "$CL" addr add "${NET6}2/64" dev c0 nodad
ip -n "$EX" addr add "${NET4}1/24" dev "$DEVICE"
ip -n "$EX" addr add "${NET6}1/64" dev "$DEVICE" nodad
ip -n "$EX" addr add "$UP4/24" dev "$UPLINK"
ip -n "$EX" addr add "$UP6/64" dev "$UPLINK" nodad
ip -n "$FAR" addr add "$FAR4/24" dev f0
ip -n "$FAR" addr add "$FAR6/64" dev f0 nodad
ip -n "$CL" link set c0 up; ip -n "$EX" link set "$DEVICE" up; ip -n "$EX" link set "$UPLINK" up; ip -n "$FAR" link set f0 up
# The tunnel is a TUN in production, with no neighbours; here a veth stands in for it, and the proof's
# `iifname <tunnel> drop` input chain drops its IPv6 neighbour discovery (ICMPv6 to the exit; ARP is
# not inet, so IPv4 resolves). Pinned both ways, or no IPv6 datagram leaves the client at all.
ip -n "$CL" -6 neigh add "${NET6}1" lladdr "$(mac "$EX" "$DEVICE")" dev c0 nud permanent
ip -n "$EX" -6 neigh add "${NET6}2" lladdr "$(mac "$CL" c0)" dev "$DEVICE" nud permanent
ip -n "$CL" route add default via "${NET4}1"
ip -n "$CL" -6 route add default via "${NET6}1"
# The far end has no route back to the tunnel's addresses: only a translated datagram is answered.
nsx "$EX" sysctl -qw "net.ipv4.conf.$DEVICE.forwarding=1" "net.ipv4.conf.$UPLINK.forwarding=1" net.ipv6.conf.all.forwarding=1

nsx "$EX" nft --file "$COTURN"
nsx "$EX" nft --file "$DIR/vpn-proof.nft"
nsx "$EX" nft --file "$DIR/vpn-proof-turn.nft"
nsx "$EX" nft --file "$DIR/vpn-proof-v6-guard.nft"
# The agent's own NAT, as citadel_vpn::ruleset writes it (test/vpn-proof-netns.test.mjs holds these
# lines to the Rust), loaded after the proof's: the first translation wins, and the proof's is at 99.
printf 'table inet %s {\n  chain postrouting {\n    type nat hook postrouting priority 100;\n    ip saddr %s oifname "%s" masquerade\n    ip6 saddr %s oifname "%s" masquerade\n  }\n}\n' \
  "$AGENT_TABLE" "$POOL" "$UPLINK" "$PREFIX" "$UPLINK" | nsx "$EX" nft --file -

case "$MODE" in
  untracked)
    handle="$(nsx "$EX" nft -a list chain inet turn untracked_in \
      | sed -n "s/.*iifname \"$DEVICE\" accept comment \"$COMMENT\" # handle \([0-9]*\)\$/\1/p")"
    [ -n "$handle" ] || fail "no tagged skip in untracked_in to take out"
    nsx "$EX" nft delete rule inet turn untracked_in handle "$handle"
    [ -z "$(nsx "$EX" nft list chain inet turn untracked_in | sed -n "/iifname \"$DEVICE\"/p")" ] || fail "the skip is still there"
    ;;
  nat)
    nsx "$EX" nft flush chain inet "$TABLE" postrouting
    [ -z "$(nsx "$EX" nft list chain inet "$TABLE" postrouting | sed -n '/masquerade/p')" ] || fail "the masquerade is still there"
    ;;
esac

nsx "$FAR" python3 "$HERE/udp-mirror.py" serve "$PORT" 60 &
MIRROR=$!
sleep 1

ok=0 failed=0
for pair in "4 $FAR4 $UP4" "6 $FAR6 $UP6"; do
  read -r family far up <<<"$pair"
  seen="$(nsx "$CL" python3 "$HERE/udp-mirror.py" send "$far" "$PORT" "$FROM" || true)"
  read -r ip port <<<"$seen"
  if [ "$ip" = "$up" ] && [ "${port:-0}" -ge "$NAT_MIN" ] && [ "$port" -le "$NAT_MAX" ]; then
    echo "IPv$family: left as $up port $port, inside $NAT_MIN-$NAT_MAX, and the answer came back"
    ok=$((ok + 1))
  else
    echo "IPv$family: no translated answer (saw: $seen)"
    failed=$((failed + 1))
  fi
done

if [ "$MODE" = pass ]; then
  [ "$failed" = 0 ] || fail "with every fix in, $failed of 2 families did not leave translated and come back"
  echo "vpn-proof-exit: pass: both families translated into the proof's range, both answered"
else
  [ "$ok" = 0 ] || fail "with the $MODE fix out, $ok of 2 families still came back: this test cannot see that fix"
  echo "vpn-proof-exit: $MODE: with that fix out, neither family came back, as it must"
fi
