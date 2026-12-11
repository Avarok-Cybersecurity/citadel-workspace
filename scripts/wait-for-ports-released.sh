#!/usr/bin/env bash
# Wait, up to a deadline, until no TCP socket in any state holds one of the given local ports.
#
#   wait-for-ports-released.sh <deadline-seconds> <port>...
#
# Exits 0 once `ss` shows no socket whose local port is one of <port>, printing how long that took
# and what it waited out. At the deadline it exits 1 with an `::error` and the sockets still there.
#
# Why: the stack runs with `network_mode: host`, and a server that is stopped leaves its accepted
# connections in TIME_WAIT on its own port for a minute. A server started again inside that minute
# exits "Address already in use (os error 98)" (docker-compose.yml's restart note; integration
# batch 1 of #382, job 148166306336, where `up --wait` then failed the restart for test:tree-move).
# A job's first `up` never meets this; an `up` straight after a `down` does.
set -euo pipefail

die() { echo "::error::wait-for-ports-released: $*" >&2; exit 2; }
[ $# -ge 2 ] || die "usage: wait-for-ports-released.sh <deadline-seconds> <port>..."
deadline="$1"
shift
[[ "$deadline" =~ ^[1-9][0-9]*$ ]] || die "the deadline must be a whole number of seconds, not '$deadline'"
for port in "$@"; do
  [[ "$port" =~ ^[1-9][0-9]*$ ]] && [ "$port" -le 65535 ] || die "'$port' is not a TCP port"
done
ports=" $* "

held() { # the sockets (any state) on one of the ports, one per line
  ss -Htan | awk -v ports="$ports" '{ n = split($4, a, ":"); if (index(ports, " " a[n] " ")) print }'
}

started=$SECONDS
seen=""
while :; do
  now="$(held)"
  if [ -z "$now" ]; then
    echo "ports $* released after $((SECONDS - started))s${seen:+; waited out:}"
    [ -z "$seen" ] || printf '%s\n' "$seen" | sort | uniq -c | sort -rn | sed -n 1,20p
    exit 0
  fi
  [ -n "$seen" ] || seen="$(awk '{ print $1, $4 }' <<< "$now")"
  if [ $((SECONDS - started)) -ge "$deadline" ]; then
    echo "::error title=Ports still held::ports $* still held after ${deadline}s"
    printf '%s\n' "$now" | sed -n 1,40p
    exit 1
  fi
  sleep 2
done
