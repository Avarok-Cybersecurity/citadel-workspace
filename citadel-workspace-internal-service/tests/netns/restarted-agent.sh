#!/usr/bin/env bash
# A whole agent ended, stopped and started again beside the helper it left (docs/plans/vpn/24), with
# nothing faked: the programs people run, in the network of hosts.sh. Root, Linux, a throwaway
# machine: .github/workflows/vpn-full-tunnel.yml.
#
#   restarted-agent.sh restarts <agent> <server> <helper> <caddy> <results directory>
#
# Five clients at once, so that the kill switch's ten minutes, which no setting shortens, are waited
# for once. A and E have a start-up file; P, F and C (no relay runs here) have none, and a page each.
# A's, P's and C's agents are killed, E's and F's stop answering.
#
# Writes <results directory>/results.tsv, judged by verdict.mjs. Exits 1 when it could not set the
# case up at all: that is never a result.
set -euo pipefail
[ $# = 6 ] && [ "$1" = restarts ] && [ "$(id -u)" = 0 ] || { echo "usage, as root: restarted-agent.sh restarts <agent> <server> <helper> <caddy> <results directory>" >&2; exit 2; }
MODE="$1" OUT="$6"
# shellcheck source=lab.sh
. "$(dirname "$0")/lab.sh"
NET[E]=8 NET[F]=9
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
start_exit "$(accepts '"vpn-e2e-client", "vpn-e2e-client-2", "vpn-e2e-page-p", "vpn-e2e-page-f", "vpn-e2e-page-c"')"
within 120 exit_up || stuck "the exit's agent never opened its device"

say "five clients, two with a start-up file and three with a page"
for host in A E P F C; do
  watch_dns "$host"
  start_helper "$host"
  if has_page "$host"; then mkdir -p "$WORK/agent-$host/store"; chown -R "$AGENT_UID:$AGENT_UID" "$WORK/agent-$host"; fi
  start_it "$host"
done
for host in P F C; do page "$host" turns-on || stuck "the page of $host did not turn its VPN on"; done
for host in A E P F C; do
  within 240 carries "$host" || stuck "the tunnel of $host never carried"
  looks_up "$host"
done

wait_out_the_limit
for host in A P; do after_the_limit "$host"; done
told_once_it_is_back C
for host in E F; do goes_on "$host"; done
for host in A P; do turned_off_after_a_kill "$host"; done
turned_on_again A
for host in E F; do turned_off_beside_a_stopped "$host" goes-on; done
allows_on E >/dev/null
for host in E F; do turned_off_beside_a_stopped "$host" killed; done
