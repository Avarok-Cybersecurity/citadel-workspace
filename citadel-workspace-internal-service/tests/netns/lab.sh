#!/usr/bin/env bash
# Sourced by full-tunnel.sh, restarted-agent.sh and own-traffic.sh with their own arguments, once MODE and OUT are
# set: the programs installed in a folder of the run's own, and what both report with.
# shellcheck disable=SC2034 # read by the scripts that source it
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
# Whether a client's start-up file sends Citadel's own traffic through the VPN too.
INCLUDE_CITADEL=false
trap 'cp "$WORK"/net-*.log "$OUT/" 2>/dev/null || true; take_down' EXIT
: > "$OUT/results.tsv"
say() { printf '== %s\n' "$*"; }
result() { printf '%s\t%s\t%s\n' "$1" "$2" "$3" >> "$OUT/results.tsv"; say "$1: $2: $3"; }
stuck() { echo "::error::$MODE: not set up: $*" >&2; tail -n 25 "$OUT"/*.log >&2 || true; exit 1; }
# `within <seconds> <command...>`: does it succeed by then?
within() { local until=$((SECONDS + $1)); shift; until "$@"; do [ "$SECONDS" -lt "$until" ] || return 1; sleep 1; done; }
# An ordinary program of a person's on <host>, whoever the agent runs as there.
person_on() { local host="$1"; shift; on "$host" setpriv --reuid "$PERSON_UID" --regid "$PERSON_UID" --clear-groups python3 "$WORK/bin/net.py" "$@"; }
person() { person_on A "$@"; }
# `tunnel_dev [host]`
tunnel_dev() { ip -n "$(ns "${1:-A}")" -o link show type tun | sed -n 's/^[0-9]*: \([^:@]*\).*/\1/p' | sed -n 1p; }
exit_up() { ip -n "$(ns X)" link show dev "$EXIT_DEVICE" >/dev/null 2>&1; }
# `command_line <host> <flag>`: the installed agent, run by hand as its own user; the last line it prints.
command_line() { on "$1" setpriv --reuid "$AGENT_UID" --regid "$AGENT_UID" --clear-groups env "HOME=$WORK/agent-$1" "$WORK/bin/agent" "$2" 2>&1 | tail -n 1; }
