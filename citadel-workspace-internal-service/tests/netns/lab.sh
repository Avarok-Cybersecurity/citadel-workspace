#!/usr/bin/env bash
# Sourced by full-tunnel.sh and restarted-agent.sh with their own arguments, once MODE and OUT are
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
