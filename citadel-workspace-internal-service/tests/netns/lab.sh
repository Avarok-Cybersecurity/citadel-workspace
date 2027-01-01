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
install -m 755 "$HERE/net.py" "$HERE/admin.py" "$HERE/pick_path.py" "$HERE/window.py" "$WORK/bin/"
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
exit_up() { ip -n "$(ns X)" link show dev "$EXIT_DEVICE" >/dev/null 2>&1; }
# `command_line <host> <flag>`: the installed agent, run by hand as its own user; the last line it prints.
command_line() { on "$1" setpriv --reuid "$AGENT_UID" --regid "$AGENT_UID" --clear-groups env "HOME=$WORK/agent-$1" "$WORK/bin/agent" "$2" 2>&1 | tail -n 1; }
# The helper's block, on <host>.
BLOCK_TABLE=citadel_vpn_client
has_block() { on "${1:-A}" nft list table inet "$BLOCK_TABLE" >/dev/null 2>&1; }
yes_if() { if "$@"; then echo yes; else echo no; fi; }
all_yes() { local one; for one in "$@"; do [ "$one" = yes ] || { echo fail; return 0; }; done; echo pass; }
# `moment`: now, as a connection record writes it.
moment() { date -u +%Y-%m-%dT%H:%M:%SZ; }
# `is_kept <folder> <member> <since> [until]`: is there a record of that member's connection to what `ask` asks, begun since
# then and before `until`?
is_kept() {
  awk -F'\t' -v member="$2" -v since="$3" -v until="${4:-9999}" -v to="$(v4 T)" -v port="$ECHO_PORT" \
    '$1 >= since && $1 < until && ($3 "") == (member "") && $5 == to && $6 == port && $7 > 0 && $8 > 0 { found = 1 } END { exit !found }' "$1"/connections-*.tsv 2>/dev/null
}
# `names_nobody_else <folder> <member>`: every record there is of that member.
names_nobody_else() { awk -F'\t' -v member="$2" 'FNR > 2 && ($3 "") != (member "") { other = 1 } END { exit other }' "$1"/connections-*.tsv; }
# `kills <host>`: its agent, as a crash or a power cut ends it. A stopped agent dies of it too.
kills() { kill -KILL "$(running "agent-$1")" 2>/dev/null || true; }
# `comes_back_blocked <host> <seconds>`: its tunnel carries again by then, as the script's own `carries` sees it, with the
# block there at every look until it does.
comes_back_blocked() {
  local until=$((SECONDS + $2))
  while [ "$SECONDS" -lt "$until" ]; do
    has_block "$1" || return 1
    if carries "$1"; then return 0; fi
    sleep 1
  done
  return 1
}
