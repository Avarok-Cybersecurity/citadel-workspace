#!/usr/bin/env bash
# Wait, up to a deadline, until a log contains a line matching a pattern.
#
#   wait-for-log-line.sh <deadline-seconds> <extended-regex> <command> [args...]
#
# <command> prints the log (e.g. `docker compose logs server --since <t>`); it is re-run every
# two seconds. Exits 0 as soon as a line matches, printing it. At the deadline it exits 1 with an
# `::error` naming the pattern and the last 40 lines the command printed.
#
# Why: a healthcheck says a port is open, not that the code after it has run. The production
# persistence check searched the server log ONCE for the seed guard's line right after the
# healthcheck passed, and the port opens before the guard runs, so it failed #369 on a correct
# server. A single search of a log that is still being written is a race; this is the bounded wait.
set -euo pipefail

die() { echo "::error::wait-for-log-line: $*" >&2; exit 2; }
[ $# -ge 3 ] || die "usage: wait-for-log-line.sh <deadline-seconds> <extended-regex> <command> [args...]"
deadline="$1" pattern="$2"
shift 2
[[ "$deadline" =~ ^[1-9][0-9]*$ ]] || die "the deadline must be a whole number of seconds, not '$deadline'"
[ -n "$pattern" ] || die "an empty pattern matches every log"

started=$SECONDS
while :; do
  # Captured first, then searched: `cmd | grep -q` can end the pipe early and, under pipefail,
  # turn a match into a failure.
  log="$("$@" 2>&1 || true)"
  if match="$(printf '%s\n' "$log" | grep -E -m1 -- "$pattern")"; then
    echo "found after $((SECONDS - started))s: $match"
    exit 0
  fi
  if [ $((SECONDS - started)) -ge "$deadline" ]; then
    echo "::error title=Log line never appeared::no line matching /$pattern/ within ${deadline}s"
    echo "--- the last 40 lines it printed ---"
    printf '%s\n' "$log" | tail -40
    exit 1
  fi
  sleep 2
done
