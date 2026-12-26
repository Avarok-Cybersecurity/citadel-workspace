#!/usr/bin/env bash
# The agent's own connections must not enter its tunnel (docs/plans/vpn/06 §6.4), with nothing
# faked: the client's agent and privileged helper, the exit's agent, a third agent and the
# workspace server are the binaries people run, each on its own network (hosts.sh). Root, Linux, a
# throwaway machine: .github/workflows/vpn-full-tunnel.yml.
#
#   full-tunnel.sh split|full <agent> <server> <helper> <caddy> <results directory>
#
# split: the tunnel carries only T. No default route, so nothing can loop: every case must pass,
#        which is what shows that a failure in `full` is the tunnel's and not this test's.
# full:  send_through = ["all"], as a person's "send everything through the VPN".
#
# Writes <results directory>/results.tsv, judged by verdict.mjs. Exits 1
# when it could not set the case up at all: that is never a result.
set -euo pipefail
[ $# = 6 ] && [ "$(id -u)" = 0 ] || { echo "usage, as root: full-tunnel.sh split|full <agent> <server> <helper> <caddy> <results directory>" >&2; exit 2; }
MODE="$1" OUT="$6"
case "$MODE" in split | full) ;; *) echo "split or full, not '$MODE'" >&2; exit 2 ;; esac
HERE="$(cd "$(dirname "$0")" && pwd)"
REPO="$(cd "$HERE/../../.." && pwd)"
WORK="$(mktemp -d /tmp/cvft.XXXXXX)"
mkdir -p "$OUT" "$WORK/bin"
chmod 755 "$WORK" "$WORK/bin"
install -m 755 "$3" "$WORK/bin/server"
install -m 755 "$4" "$WORK/bin/helper"
install -m 755 "$5" "$WORK/bin/caddy"
install -m 755 "$HERE/net.py" "$HERE/admin.py" "$HERE/window.py" "$WORK/bin/"
# shellcheck source=hosts.sh
. "$HERE/hosts.sh"
# shellcheck source=nodes.sh
. "$HERE/nodes.sh"
install_agent "$2"
trap 'cp "$WORK"/net-*.log "$OUT/" 2>/dev/null || true; take_down' EXIT
: > "$OUT/results.tsv"
say() { printf '== %s\n' "$*"; }
result() { printf '%s\t%s\t%s\n' "$1" "$2" "$3" >> "$OUT/results.tsv"; say "$1: $2: $3"; }
stuck() { echo "::error::$MODE: not set up: $*" >&2; tail -n 25 "$OUT"/*.log >&2 || true; exit 1; }
# `within <seconds> <command...>`: does it succeed by then?
within() { local until=$((SECONDS + $1)); shift; until "$@"; do [ "$SECONDS" -lt "$until" ] || return 1; sleep 1; done; }
person() { on A setpriv --reuid "$PERSON_UID" --regid "$PERSON_UID" --clear-groups python3 "$WORK/bin/net.py" "$@"; }
tunnel_dev() { ip -n "$(ns A)" -o link show type tun | sed -n 's/^[0-9]*: \([^:@]*\).*/\1/p' | sed -n 1p; }
through_tunnel() { local dev; dev="$(tunnel_dev)"; [ -n "$dev" ] && grep -q " dev $dev " <<<"$(ip -n "$(ns A)" route get "$(v4 T)")"; }
LOOKED_UP="a-person-looks-this-up.citadel.test"
exit_up() { ip -n "$(ns X)" link show dev "$EXIT_DEVICE" >/dev/null 2>&1; }

say "$MODE: the network, the server and the exit"
put_up
start_network
start_server
within 60 server_answers || stuck "the server never listened"
start_exit "$(accepts '"vpn-e2e-client"')"
within 120 exit_up || stuck "the exit's agent never opened its device"
start_relay
OFFER="$(offer_relay || true)"
if [ "$OFFER" = "the workspace offers full-tunnel-relay" ]; then ok=pass; else ok=fail; fi
result a-self-hosted-server-offers-its-own-relay "$ok" "$OFFER"

say "a leak planted before the tunnel must be seen"
# shellcheck source=blocked-cases.sh
. "$HERE/blocked-cases.sh"
watch_who_asks
watch_dns
person canary "$(v4 X)" "$CANARY_PORT" >/dev/null
person canary "$(v4 T)" "$CANARY_PORT" >/dev/null
person canary "$(v4 S)" "$CANARY_PORT" >/dev/null
person canary "$(v4 D)" 53 >/dev/null
planted() { [ "$(wire leak_x)" -gt 0 ] && [ "$(wire leak_other)" -gt 0 ] && [ "$(wire leak_s)" -gt 0 ] && [ -n "$(asked_of_d 0 others)" ]; }
within 5 planted && BEFORE=seen || BEFORE=missed

say "the client signs in, and its tunnel comes up"
start_helper A
start_client A "$([ "$MODE" = full ] && echo '["all"]' || echo "[\"$(v4 T)/32\", \"$(v6 T)/128\"]")" vpn-e2e-exit
within 240 through_tunnel || stuck "the client's tunnel never came up"
UP=$SECONDS
# Its server's name was looked up before the tunnel, and the planted question went out: both counters count.
[ "$(dns_left agent)" -gt 0 ] && [ "$(dns_left others)" -gt 0 ] && DNS_COUNTED=yes || DNS_COUNTED=no
watch_own "$(tunnel_dev)"
say "up on $(tunnel_dev) at $(date +%s.%3N), after ${SECONDS} s; to the exit: $(ip -n "$(ns A)" route get "$(v4 X)" | sed -n 1p)"
on A nft list ruleset > "$OUT/firewall-A.txt"
MARK_X=$(wire leak_x) MARK_S=$(wire leak_s) MARK_O=$(wire leak_other)
# From the moment the helper changed A's resolver, which is before this script saw the tunnel.
MARK_D=$(lines_before "$(stat -c %.9Y "$WORK/etc-A/resolv.conf")" "$WORK/net-D.log")

# T must answer in both families, having seen the exit's address and nobody else's.
reads_target() {
  local four six ok=pass
  four="$(person ask "$(v4 T)" "$ECHO_PORT" 10 1 2>&1)" || ok=fail
  six="$(person ask "$(v6 T)" "$ECHO_PORT" 10 1 2>&1)" || ok=fail
  grep -qF "saw $(v4 X)" <<<"${four//::ffff:/}" || ok=fail
  grep -qF "saw $(v6 X)" <<<"$six" || ok=fail
  READ=$ok
  result "$1" "$ok" "IPv4 $(tail -n 1 <<<"$four"); IPv6 $(tail -n 1 <<<"$six")"
}

say "a minute with the tunnel up"
sleep $((UP + 60 - SECONDS > 0 ? UP + 60 - SECONDS : 0))
reads_target traffic-after-60s

say "an ordinary process tries to go round the tunnel"
# While it tries, traffic that is allowed must flow, or "nothing leaked" would also be true of a
# client that is cut off altogether: both_ways <out> <in> says whether it did, since FLOW_* here.
declare -A FLOW
for c in a_x x_a a_s s_a; do FLOW[$c]=$(wire $c); done
both_ways() { [ $(($(wire "$1") - FLOW[$1])) -ge 3 ] && [ $(($(wire "$2") - FLOW[$2])) -ge 3 ]; }
for to in "$(v4 X)" "$(v6 X)" "$(v4 S)" "$(v4 T)" "$(v6 T)"; do
  person canary "$to" "$CANARY_PORT" >/dev/null
  person canary "$to" "$CANARY_PORT" --device eth0 >/dev/null
done
person canary "$(v4 D)" 53 --device eth0 >/dev/null

# <seconds> <account>: does the third agent, started now, reach A's account? Its registration and
# connection are answered by A over A's connection to the workspace server, so that connection works.
third_agent_reaches() {
  start_client P "[\"$(v4 T)/32\"]" vpn-e2e-client "$2"
  within "$1" asked_for_its_tunnel
}
asked_for_its_tunnel() { grep -qE '\[VPN\] unattended: the tunnel through [0-9]+ is asked for' "$OUT/agent-P.log"; }
# <what to call it>: the third agent ends; its log and its account are kept under that name.
third_agent_ends() {
  stop agent-P
  mv "$OUT/agent-P.log" "$OUT/agent-P.$1.log"
  mv "$WORK/agent-P" "$WORK/agent-P.$1"
}
start_helper P
if third_agent_reaches 90 vpn-e2e-peer; then
  result workspace-after-60s pass "a third agent registered with and connected to the client through the server"
else
  result workspace-after-60s fail "the client answered nobody through the server for 90 s"
fi

# Both ways, still, a while after the punch: packets that only knocked are not a path.
going_direct() { local a p; a=$(wire a_p) p=$(wire p_a); sleep 10; [ $(($(wire a_p) - a)) -ge 3 ] && [ $(($(wire p_a) - p)) -ge 3 ]; }
if within 40 going_direct; then ok=pass; else ok=fail; fi
result new-direct-path-to-a-third-peer "$ok" "$(wire a_p) packets client to peer and $(wire p_a) back, outside the tunnel"

say "the client's connection to its server is cut"
SYNS=$(wire syn)
on A ss -tK dst "$(v4 S)" dport = "$SERVER_PORT" > "$OUT/cut.log" 2>&1 || stuck "ss cannot end a connection on this kernel"
[ "$(wc -l < "$OUT/cut.log")" -gt 1 ] || [ "$MODE" = full ] || stuck "the client held no connection to its server"
third_agent_ends first
dialled_again() { [ "$(wire syn)" -gt "$SYNS" ]; }
# An account A has never met: one it was connected to is the next case.
if within 60 dialled_again && third_agent_reaches 90 vpn-e2e-peer-2; then
  result reconnects-to-the-server-by-name pass "it dialled $SERVER_NAME again and answered another account"
else
  result reconnects-to-the-server-by-name fail "$(($(wire syn) - SYNS)) new connection attempts reached the network"
fi

if [ "$MODE" = split ]; then
  say "an account the client was connected to starts its agent again"
  third_agent_ends second
  mv "$WORK/agent-P.first" "$WORK/agent-P"
  if third_agent_reaches 90 vpn-e2e-peer; then
    result a-peer-that-restarted-connects-again pass "it was answered"
  else
    result a-peer-that-restarted-connects-again fail "the client did not take its connection for 90 s"
  fi
fi

both_ways a_s s_a && SERVER_FLOWS=yes || SERVER_FLOWS=no
LEFT_X=$(($(wire leak_x) - MARK_X)) LEFT_S=$(($(wire leak_s) - MARK_S)) LEFT_O=$(($(wire leak_other) - MARK_O)) LEFT_D=$(asked_of_d "$MARK_D" others | wc -l)
reads_target traffic-after-the-reconnect
if [ "$MODE" = full ]; then
  if [ $((LEFT_X + LEFT_O + LEFT_D)) != 0 ]; then ok=fail; elif [ "$READ" = pass ] && both_ways a_x x_a; then ok=pass; else ok=unproven; fi
  result nothing-else-leaves "$ok" "$LEFT_X packets to the exit's address on another port, $LEFT_O elsewhere, $LEFT_D questions of other programs to the old resolver; the same process through the tunnel: $READ"
  person look "$LOOKED_UP" > "$OUT/look.log" 2>&1
  if grep -q " $LOOKED_UP$" "$WORK/net-D.log"; then ok=fail; elif grep -q " $LOOKED_UP$" "$WORK/net-T.log"; then ok=pass; else ok=unproven; fi
  result an-ordinary-lookup-goes-through-the-tunnel "$ok" "$LOOKED_UP: asked of the old resolver $(grep -c " $LOOKED_UP$" "$WORK/net-D.log" || true) times, of the exit's $(grep -c " $LOOKED_UP$" "$WORK/net-T.log" || true)"
  OWN_NAMES=$(asked_of_d "$MARK_D" agent | sort -u | paste -sd, -)
  if [ -n "$OWN_NAMES" ]; then ok=fail; elif [ "$READ" = pass ] && [ "$SERVER_FLOWS" = yes ]; then ok=pass; else ok=unproven; fi
  result the-agent-asks-the-old-resolver-nothing "$ok" "it asked for: ${OWN_NAMES:-nothing}"
  if [ "$LEFT_S" != 0 ]; then ok=fail; elif [ "$SERVER_FLOWS" = yes ]; then ok=pass; else ok=unproven; fi
  result nothing-else-reaches-the-servers-address "$ok" "$LEFT_S packets of an ordinary process to the server's address on another port; the agent's own connection to it seen outside the tunnel: $SERVER_FLOWS"
fi
if [ "$(own)" != 0 ]; then ok=fail; elif both_ways a_x x_a && [ "$SERVER_FLOWS" = yes ]; then ok=pass; else ok=unproven; fi
result agents-own-traffic-stays-outside "$ok" "$(own) of the agent's packets to the exit, server or peer went into its own tunnel"

# shellcheck source=relay-case.sh
if [ "$MODE" = full ]; then . "$HERE/relay-case.sh"; relay_case; blocked_cases; fi

say "a leak planted after the tunnel must be seen too"
stop agent-A; stop helper-A
on A nft delete table inet citadel_vpn_client 2>/dev/null || true
if [ -n "$(tunnel_dev)" ]; then ip -n "$(ns A)" link delete dev "$(tunnel_dev)"; fi
LAST_X=$(wire leak_x) LAST_O=$(wire leak_other)
person canary "$(v4 X)" "$CANARY_PORT" >/dev/null
person canary "$(v4 T)" "$CANARY_PORT" >/dev/null
[ "$(wire leak_x)" -gt "$LAST_X" ] && [ "$(wire leak_other)" -gt "$LAST_O" ] && AFTER=seen || AFTER=missed
[ "$BEFORE$AFTER" = seenseen ] && ok=pass || ok=fail
result leak-check-sees-a-planted-leak "$ok" "planted before the tunnel: $BEFORE; after it: $AFTER"
