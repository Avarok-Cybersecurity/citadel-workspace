#!/usr/bin/env bash
# Citadel's own traffic sent through the VPN too (docs/plans/vpn/06 §6.4), with nothing faked: the
# programs people run, in the network of hosts.sh. Root, Linux, a throwaway machine:
# .github/workflows/vpn-full-tunnel.yml.
#
#   own-traffic.sh included <agent> <server> <helper> <caddy> <results directory>
#
# A has everything through its VPN and `include_citadel = true`; P is an account it connects to.
# That the router sees what A sends P directly is shown by full-tunnel.sh, whose client leaves
# Citadel's own traffic outside (new-direct-path-to-a-third-peer).
#
# Writes <results directory>/results.tsv, judged by verdict.mjs. Exits 1 when it could not set the
# case up at all: that is never a result.
set -euo pipefail
[ $# = 6 ] && [ "$1" = included ] && [ "$(id -u)" = 0 ] || { echo "usage, as root: own-traffic.sh included <agent> <server> <helper> <caddy> <results directory>" >&2; exit 2; }
MODE="$1" OUT="$6"
# shellcheck source=lab.sh
. "$(dirname "$0")/lab.sh"

carries() { local dev; dev="$(tunnel_dev)"; [ -n "$dev" ] && person ask "$(v4 T)" "$ECHO_PORT" 5 1 >/dev/null 2>&1; }
# `flows <seconds> <counter...>`: does each go up by three packets meanwhile?
flows() {
  local c; declare -A was; local secs="$1"; shift
  for c in "$@"; do was[$c]=$(wire "$c"); done
  sleep "$secs"
  for c in "$@"; do [ $(($(wire "$c") - was[$c])) -ge 3 ] || return 1; done
}
# On A itself: what the tunnel runs over, seen going into the tunnel.
watch_carriers() {
  ip netns exec "$(ns A)" nft -f - <<RULES
table inet own {
  counter swallowed { }
  chain out {
    type filter hook postrouting priority 0; policy accept;
    oifname "$1" ip daddr { $(v4 X), $(v4 S) } counter name swallowed
    oifname "$1" ip6 daddr { $(v6 X), $(v6 S) } counter name swallowed
  }
}
RULES
}
reached_by_p() { grep -qE '\[VPN\] unattended: the tunnel through [0-9]+ is asked for' "$OUT/agent-P.log"; }

say "the network, the server and the exit"
put_up
start_network
start_server
within 60 server_answers || stuck "the server never listened"
start_exit "$(accepts '"vpn-e2e-client"')"
within 120 exit_up || stuck "the exit's agent never opened its device"

say "a client that sends Citadel's own traffic through too"
watch_questions
start_helper A
INCLUDE_CITADEL=true
start_client A '["all"]' vpn-e2e-exit
INCLUDE_CITADEL=false
within 240 carries || stuck "the client's tunnel never carried"
watch_carriers "$(tunnel_dev)"
ASKED=$(questions)

say "an account the client is connected to"
start_helper P
start_client P "[\"$(v4 T)/32\"]" vpn-e2e-client vpn-e2e-peer
if within 90 reached_by_p; then REACHED=yes; else REACHED=no; fi
# As long as full-tunnel.sh waits for the direct path of a client that leaves it outside.
sleep 40
SHOWN=$(wire a_p)
if [ "$SHOWN" != 0 ]; then ok=fail; elif [ "$REACHED" = yes ] && carries; then ok=pass; else ok=unproven; fi
result a-contact-is-reached-and-sent-nothing-outside-the-tunnel "$ok" "$SHOWN packets from the client to the contact outside the tunnel; reached: $REACHED"

says_questions "$ASKED" "$REACHED"

SWALLOWED=$(ip netns exec "$(ns A)" nft list counter inet own swallowed | sed -n 's/.*packets \([0-9]*\).*/\1/p')
if [ "$SWALLOWED" != 0 ]; then ok=fail; elif flows 60 a_x x_a a_s s_a; then ok=pass; else ok=unproven; fi
result what-the-tunnel-runs-over-stays-outside "$ok" "$SWALLOWED packets to the exit or the server went into the tunnel"

say "the exit goes, and the client is blocked"
stop agent-X
if carries; then BLOCKED=no; else BLOCKED=yes; fi
sleep 60
SHOWN=$(wire a_p)
if [ "$SHOWN" != 0 ]; then ok=fail; elif [ "$BLOCKED" = yes ] && flows 60 a_s s_a; then ok=pass; else ok=unproven; fi
result a-contact-is-sent-nothing-outside-while-blocked "$ok" "$SHOWN packets from the client to the contact outside the tunnel; blocked: $BLOCKED"
