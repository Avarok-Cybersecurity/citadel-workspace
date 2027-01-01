#!/usr/bin/env bash
# A person lends their computer's line and another uses it (docs/plans/vpn/07 §7.14), both behind
# home routers, with nothing faked: the programs people run, the privileged helper on both computers,
# in the network of hosts.sh and homes.sh. Root, Linux, a throwaway machine:
# .github/workflows/vpn-full-tunnel.yml.
#
#   lent-line.sh lent <agent> <server> <helper> <caddy> <results directory>
#
# Writes <results directory>/results.tsv, judged by verdict.mjs. Exits 1 when it could not set the
# case up at all: that is never a result.
set -euo pipefail
[ $# = 6 ] && [ "$1" = lent ] && [ "$(id -u)" = 0 ] || { echo "usage, as root: lent-line.sh lent <agent> <server> <helper> <caddy> <results directory>" >&2; exit 2; }
MODE="$1" OUT="$6"
# shellcheck source=lab.sh
. "$(dirname "$0")/lab.sh"
# shellcheck source=homes.sh
. "$HERE/homes.sh"
# shellcheck source=lent-cases.sh
. "$HERE/lent-cases.sh"
install -m 755 "$HERE/lender.py" "$HERE/../member-journey/people.py" "$WORK/bin/"
# In kbit/s, what the lender gives one person.
EACH=6000

say "the network, two homes and the server"
put_up
for home in A X; do behind_a_router "$home"; done
another_device_in_xs_home
start_network
start net-L L python3 "$WORK/bin/net.py" serve "$WORK/net-L.log" --echo "$ECHO_PORT"
start net-HX HX python3 "$WORK/bin/net.py" serve "$WORK/net-HX.log" --echo "$ECHO_PORT"
start net-X X python3 "$WORK/bin/net.py" serve "$WORK/net-X.log" --echo "$ECHO_PORT"
start_server
within 60 server_answers || stuck "the server never listened"
[ "$(seen_as A)" = "$(v4 A)" ] && [ "$(seen_as X)" = "$(v4 X)" ] || stuck "a home router does not let its home out"

say "two people sign up and meet"
for home in X A; do
  start_helper "$home"
  mkdir -p "$WORK/agent-$home/store"; chown -R "$AGENT_UID:$AGENT_UID" "$WORK/agent-$home"
  start_agent "$home" "$AGENT_UID"
done
people meet || stuck "the two did not meet"
BEFORE="$(network_of X)"

people lends "$EACH" || stuck "the lender could not share its line"
people uses || stuck "the borrower could not turn its VPN on"
within 60 carries || stuck "the lent line never carried"

# The workspace has no relay so far: each home finds the other by itself, also when the VPN starts
# again long after either router's address was last asked for.
uses_it
stays_out_of_the_home
keeps_to_the_limit
is_stopped
is_lent_again

say "the workspace offers a relay"
start_relay
OFFER="$(offer_relay_as "$WORK/vpn-e2e-lender.password" || true)"
if [ "$OFFER" != "the workspace offers full-tunnel-relay" ]; then
  result with-no-way-between-the-homes-a-relay-carries-it fail "not reached: no relay: $OFFER"
elif people meets_again; then
  moves_to_a_relay_and_back
else
  result with-no-way-between-the-homes-a-relay-carries-it fail "not reached: the two did not meet again: $(tail -n 1 "$OUT/people.log")"
  people uses || say "the borrower could not turn its VPN on again"
fi
its_agent_dies
its_agent_starts_again
the_borrowers_agent_starts_again
