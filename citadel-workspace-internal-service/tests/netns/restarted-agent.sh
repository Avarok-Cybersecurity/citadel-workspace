#!/usr/bin/env bash
# A whole agent ended, stopped and started again beside the helper it left (docs/plans/vpn/24), with
# nothing faked: the programs people run, in the network of hosts.sh. Root, Linux, a throwaway
# machine: .github/workflows/vpn-full-tunnel.yml.
#
#   restarted-agent.sh restarts <agent> <server> <helper> <caddy> <results directory>
#
# Six clients at once, so that the long absence is waited for once. A and E have a start-up file; P, F, C (no relay runs here) and G have none, and a page each.
# A's, P's and C's agents are killed, E's and F's stop answering. G's VPN is without the kill switch.
#
# Writes <results directory>/results.tsv, judged by verdict.mjs. Exits 1 when it could not set the
# case up at all: that is never a result.
set -euo pipefail
[ $# = 6 ] && [ "$1" = restarts ] && [ "$(id -u)" = 0 ] || { echo "usage, as root: restarted-agent.sh restarts <agent> <server> <helper> <caddy> <results directory>" >&2; exit 2; }
MODE="$1" OUT="$6"
# shellcheck source=lab.sh
. "$(dirname "$0")/lab.sh"
NET[E]=8 NET[F]=9 NET[G]=10
# shellcheck source=blocked-cases.sh
. "$HERE/blocked-cases.sh"
# shellcheck source=restarted-cases.sh
. "$HERE/restarted-cases.sh"
install -m 755 "$HERE/page_member.py" "$HERE/../member-journey/people.py" "$WORK/bin/"
# What the desktop app gives the agent it starts, to be sent its notices.
NOTICE_TOKEN="$(openssl rand -hex 16)"

say "the network, the server and the exit"
put_up
start_network
start_server
within 60 server_answers || stuck "the server never listened"
start_exit "$(accepts '"vpn-e2e-client", "vpn-e2e-client-2", "vpn-e2e-page-p", "vpn-e2e-page-f", "vpn-e2e-page-c", "vpn-e2e-page-g"')"
within 120 exit_up || stuck "the exit's agent never opened its device"

say "six clients, two with a start-up file and four with a page"
for host in A E P F C G; do
  watch_dns "$host"
  start_helper "$host"
  if has_page "$host"; then mkdir -p "$WORK/agent-$host/store"; chown -R "$AGENT_UID:$AGENT_UID" "$WORK/agent-$host"; fi
  start_it "$host"
done
for host in P F C; do page "$host" turns-on || stuck "the page of $host did not turn its VPN on"; done
page G turns-on without-the-kill-switch || stuck "the page of G did not turn its VPN on"
for host in A E P F C G; do
  within 240 carries "$host" || stuck "the tunnel of $host never carried"
  looks_up "$host"
done

comes_back_without_the_kill_switch
stays_blocked
for host in A P; do starts_under_the_block "$host"; done
for host in E F; do goes_on "$host"; done
for host in A P; do turned_off_after_a_kill "$host"; done
turned_on_again A
for host in E F; do turned_off_beside_a_stopped "$host" goes-on; done
allows_on E >/dev/null
for host in E F; do turned_off_beside_a_stopped "$host" killed; done
