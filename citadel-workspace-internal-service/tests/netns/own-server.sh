#!/usr/bin/env bash
# The workspace's own server as the exit of its members (docs/plans/vpn/07 §7.8), with nothing
# faked: the programs people run, in the network of hosts.sh. Root, Linux, a throwaway machine:
# .github/workflows/vpn-full-tunnel.yml.
#
#   own-server.sh own-server|own-server-included <agent> <server> <helper> <caddy> <results directory>
#
# S has a [vpn_exit]. A is a member with a page, everything of its machine through the VPN, and in
# own-server-included Citadel's own traffic too; P is the workspace's admin. What the tunnel runs
# over goes to the same address as the tunnel: the last case takes away what keeps it outside.
#
# Writes <results directory>/results.tsv, judged by verdict.mjs. Exits 1 when it could not set the
# case up at all: that is never a result.
set -euo pipefail
[ $# = 6 ] && [ "$(id -u)" = 0 ] || { echo "usage, as root: own-server.sh own-server|own-server-included <agent> <server> <helper> <caddy> <results directory>" >&2; exit 2; }
MODE="$1" OUT="$6"
case "$MODE" in own-server) INCLUDED=() ;; own-server-included) INCLUDED=(included) ;; *) echo "own-server or own-server-included, not '$MODE'" >&2; exit 2 ;; esac
# shellcheck source=lab.sh
. "$(dirname "$0")/lab.sh"
# shellcheck source=own-server-cases.sh
. "$HERE/own-server-cases.sh"
install -m 755 "$HERE/page_member.py" "$HERE/../member-journey/people.py" "$WORK/bin/"

say "the network, and the server that is an exit"
put_up
# What a machine in a cloud reaches and no member may: a private service, and the metadata address.
for there in "$PRIVATE" "$METADATA"; do
  ip -n "$(ns T)" addr add "$there/32" dev eth0
  ip -n "$(ns R)" route add "$there/32" via "$(v4 T)"
done
start_network
forwards S
{ printf '\n[vpn_exit]\n'; exit_keys "the office" false; } > "$WORK/vpn_exit.toml"
VPN_EXIT="$WORK/vpn_exit.toml" start_server
within 60 server_answers || stuck "the server never listened"
within 60 own_exit_up || stuck "the server never opened its exit's device"

say "the admin, and a member whose page chooses the workspace's own server"
start_helper A
for host in P A; do
  mkdir -p "$WORK/agent-$host/store"
  chown -R "$AGENT_UID:$AGENT_UID" "$WORK/agent-$host"
  start_agent "$host" "$AGENT_UID"
done
page P signs-up || stuck "the admin did not sign up"
page A another-signs-up vpn-e2e-page-a-2 || stuck "the member's other account did not sign up"
page A turns-on-own "${INCLUDED[@]}" || stuck "the member's page did not turn its VPN on"
within 60 carries || stuck "the tunnel never carried"
watch_the_way "$(tunnel_dev)"

traffic_leaves_from_the_server
the_way_stays_outside
nothing_goes_round
another_account_reaches_its_server
closed_addresses_stay_closed
again_after_turning_off
not_allowed_any_more
the_server_restarts
the_members_agent_starts_again
the_way_put_into_the_tunnel
