#!/usr/bin/env bash
# A person lends their computer's line to another, both behind one carrier's shared address
# (docs/plans/vpn/07 §7.14, 08 §8.3): nothing but a relay that may carry a VPN leads from one to the
# other. Nothing is faked: the programs people run, the privileged helper on both computers, in the
# network of hosts.sh, homes.sh and carrier.sh. The same two with a way between their homes are
# lent-line.sh's. Root, Linux, a throwaway machine: .github/workflows/vpn-full-tunnel.yml.
#
#   carrier-line.sh carrier <agent> <server> <helper> <caddy> <results directory>
#
# Writes <results directory>/results.tsv, judged by verdict.mjs. Exits 1 when it could not set the
# case up at all: that is never a result.
set -euo pipefail
[ $# = 6 ] && [ "$1" = carrier ] && [ "$(id -u)" = 0 ] || { echo "usage, as root: carrier-line.sh carrier <agent> <server> <helper> <caddy> <results directory>" >&2; exit 2; }
MODE="$1" OUT="$6"
# shellcheck source=lab.sh
. "$(dirname "$0")/lab.sh"
# shellcheck source=homes.sh
. "$HERE/homes.sh"
# shellcheck source=carrier.sh
. "$HERE/carrier.sh"
# shellcheck source=lent-cases.sh
. "$HERE/lent-cases.sh"
# shellcheck source=carrier-cases.sh
. "$HERE/carrier-cases.sh"
install -m 755 "$HERE/lender.py" "$HERE/../member-journey/people.py" "$WORK/bin/"
# In kbit/s, what the lender gives one person.
EACH=6000

say "the network, two homes, their carrier and the server"
put_up
for home in A X; do behind_a_router "$home"; done
behind_one_carrier
start_network
start_server
within 60 server_answers || stuck "the server never listened"
for home in A X; do looks_shared "$home" || stuck "the carrier does not hide $home's home as a carrier does"; done
leak=$(box a_leak)
[ "$(seen_as A)" = "$SHARED" ] && [ "$(box a_leak)" -gt "$leak" ] || stuck "what A sends by itself is not counted"

say "two people sign up and meet"
for home in X A; do
  start_helper "$home"
  mkdir -p "$WORK/agent-$home/store"; chown -R "$AGENT_UID:$AGENT_UID" "$WORK/agent-$home"
  start_agent "$home" "$AGENT_UID"
done
people meet || stuck "the two did not meet"
people lends "$EACH" recorded || stuck "the lender could not share its line"

nothing_may_carry_it
say "the admin lets VPN through the workspace's relay"
let_vpn_through || stuck "the admin could not let VPN through the relay"
a_relay_carries_it
nothing_goes_round_it
its_address_changes
records_go_on
