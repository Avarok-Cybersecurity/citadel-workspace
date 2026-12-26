#!/usr/bin/env bash
# A member turns the VPN on, with nothing faked and nothing done by hand that a person would do in
# the page: an Ubuntu computer with the .deb installed and its helper running, a workspace server,
# an admin, and a VPN server on another network. The member's and the admin's side send the
# requests the page sends. Root, Linux, a throwaway machine: .github/workflows/vpn-linux.yml.
#
#   journey.sh <kind of VPN server> <the .deb> <the workspace server> <caddy> <computer> <its password file> <results folder>
#   journey.sh --set-up <the same>    everything but the member's computer, which need not exist yet:
#                                     each program takes its settings and comes up, in seconds
#
# <kind>, the same steps and the same checks for each:
#   advertised  a computer that only serves, which the workspace's admin advertises
#   member      another member's computer, offered to this member      not built yet (J11)
#   workspace   the workspace's own server                             not built yet (J19)
#   both        a computer that uses one server and offers itself      not built yet (J11)
#
# NOT PROVED HERE: the kill switch. Nothing below drops the tunnel and asks what still leaves.
#
# Writes <results folder>/results.tsv. Exits 1 when a step failed, naming the first.
set -euo pipefail
SET_UP_ONLY=""
if [ "${1:-}" = --set-up ]; then SET_UP_ONLY=1; shift; fi
[ $# = 7 ] && [ "$(id -u)" = 0 ] || { echo "usage, as root: journey.sh [--set-up] <kind> <deb> <server> <caddy> <computer> <password file> <results folder>" >&2; exit 2; }
KIND="$1" DEB="$2" COMPUTER_DIR="$5" OUT="$7"
case "$KIND" in
  advertised) ;;
  member | workspace | both) echo "::error::a VPN server of the kind '$KIND' is not built yet, so no step can run" >&2; exit 1 ;;
  *) echo "advertised, member, workspace or both, not '$KIND'" >&2; exit 2 ;;
esac
HERE="$(cd "$(dirname "$0")" && pwd)"
REPO="$(cd "$HERE/../../.." && pwd)"
NETNS="$HERE/../netns"
WORK="$(mktemp -d /tmp/cvmj.XXXXXX)"
mkdir -p "$OUT" "$WORK/bin" "$WORK/deb"
chmod 755 "$WORK" "$WORK/bin"
# The VPN server and the admin run the agent of the same package.
dpkg-deb -x "$DEB" "$WORK/deb"
install -m 755 "$3" "$WORK/bin/server"
install -m 755 "$4" "$WORK/bin/caddy"
install -m 755 "$NETNS/net.py" "$NETNS/window.py" "$HERE"/*.py "$WORK/bin/"
[ -n "$SET_UP_ONLY" ] || install -m 644 "$DEB" "$COMPUTER_DIR/opt/citadel-agent.deb"
# shellcheck source=../netns/hosts.sh
. "$NETNS/hosts.sh"
# shellcheck source=../netns/nodes.sh
. "$NETNS/nodes.sh"
install_agent "$WORK/deb/usr/bin/citadel-agent"
# shellcheck source=machine.sh
. "$HERE/machine.sh"
trap 'keep_its_logs; turn_off_computer; cp "$WORK"/net-*.log "$OUT/" 2>/dev/null || true; take_down' EXIT
say() { printf '== %s\n' "$*"; }
stuck() { echo "::error::not set up: $*" >&2; tail -n 25 "$OUT"/*.log >&2 || true; exit 1; }
# `comes_up <program> <seconds> <what holds once it is up>`: at once not, when the program has ended.
comes_up() {
  local name="$1" until=$((SECONDS + $2)); shift 2
  until "$@"; do kill -0 "$(running "$name")" 2>/dev/null && [ "$SECONDS" -lt "$until" ] || return 1; sleep 1; done
}
within() { local until=$((SECONDS + $1)); shift; until "$@"; do [ "$SECONDS" -lt "$until" ] || return 1; sleep 1; done; }

SITE_NAME=outside.citadel.test
KNOWN_NAMES+=(--name "$SITE_NAME=$(v4 T),$(v6 T)")
# The STUN servers the package's own launcher names are this network's.
while IFS=: read -r name port; do
  KNOWN_NAMES+=(--name "$name=$(v4 S)")
  case " ${STUN_PORTS[*]} " in *" $port "*) ;; *) STUN_PORTS+=("$port") ;; esac
done < <(python3 "$REPO/scripts/lib/agent-settings.py" "$REPO/apps/macos-agent/Info.plist" get CitadelAgentStunServers | tr ',' '\n')

say "the network, the workspace server and its admin"
put_up
start_network
start_server
comes_up server 60 server_answers || stuck "the server never listened"
install -d -o "$AGENT_UID" -g "$AGENT_UID" "$WORK/agent-P" "$WORK/agent-P/store"
start_agent P "$AGENT_UID"
agent_answers() { grep -q LISTEN <<<"$(ip netns exec "$(ns P)" ss -Hltn "sport = :9360")"; }
comes_up agent-P 30 agent_answers || stuck "the admin's agent never listened"
JOURNEY=(env "WORK=$WORK" "OUT=$OUT" "SERVER=wss://$SERVER_NAME/" "SITE=http://$SITE_NAME/" "SITE_NAME=$SITE_NAME"
  "MEMBER_ADDRESSES=$(v4 A) $(v6 A)" "EXIT_ADDRESSES=$(v4 X) $(v6 X)" "OUTSIDE_ADDRESSES=$(v4 T) $(v6 T)" "SERVER_ADDRESS=$(v4 S)" "SERVER_PORT=$SERVER_PORT"
  "CANARY_PORT=$CANARY_PORT" "COMPUTER=$COMPUTER" "PASSWORD_FILE=$6" "KIND=$KIND" "EXIT_LABEL=full-tunnel test" PYTHONUNBUFFERED=1 python3)
"${JOURNEY[@]}" "$WORK/bin/people.py" || stuck "the admin could not sign up"

say "the VPN server"
exit_up() { ip -n "$(ns X)" link show dev "$EXIT_DEVICE" >/dev/null 2>&1; }
start_exit "$(printf '[peers.workspace]\nrestate_every_secs = 300\nverdict_good_for_secs = 900')"
comes_up agent-X 120 exit_up || stuck "the VPN server never opened its device"

if [ -n "$SET_UP_ONLY" ]; then say "every program took its settings and came up"; exit 0; fi

say "the member's computer"
boot_computer "$COMPUTER_DIR"
install_package "$6" || stuck "the package did not install"
log_in || stuck "the package's login entry did not start"
"${JOURNEY[@]}" "$WORK/bin/journey.py"
