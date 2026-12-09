#!/usr/bin/env bash
# Tests scripts/wait-for-ports-released.sh against a stand-in `ss` that prints a socket table from
# a file (the one stand-in: the real table is the kernel's, and these cases need one that changes
# on cue). A server's TIME_WAIT socket on a watched port that clears is waited out; one that never
# clears fails at the deadline (not before) showing the socket; a socket on another port, or a
# client's on a watched REMOTE port, is not waited for; bad arguments are refused.
set -euo pipefail
cd "$(dirname "$0")/.."
wait_for="$PWD/scripts/wait-for-ports-released.sh"

work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
mkdir "$work/bin"
printf '#!/bin/sh\ncat "%s/table"\n' "$work" > "$work/bin/ss"
chmod +x "$work/bin/ss"
run() { PATH="$work/bin:$PATH" "$wait_for" "$@"; }
failures=0
fail() { echo "FAIL: $*"; failures=$((failures + 1)); }

# ss -Htan columns: State Recv-Q Send-Q Local:Port Peer:Port
server_tw='TIME-WAIT 0 0 127.0.0.1:12349 127.0.0.1:41234'
client_tw='TIME-WAIT 0 0 127.0.0.1:41234 127.0.0.1:12349'
other='LISTEN 0 4096 0.0.0.0:22 0.0.0.0:*'

printf '%s\n%s\n' "$server_tw" "$other" > "$work/table"
( sleep 3; printf '%s\n' "$other" > "$work/table" ) &
started=$SECONDS
if out="$(run 20 12349 5291 2>&1)"; then
  took=$((SECONDS - started))
  [ "$took" -ge 3 ] || fail "it returned after ${took}s while the port was still held for 3s"
  grep -q 'TIME-WAIT 127.0.0.1:12349' <<< "$out" || fail "it did not say what it waited out: $out"
else
  fail "a socket that cleared after 3s was not waited out: $out"
fi
wait

printf '%s\n' "$server_tw" > "$work/table"
started=$SECONDS
if out="$(run 4 12349 2>&1)"; then
  fail "a port held past the deadline passed"
else
  took=$((SECONDS - started))
  [ "$took" -ge 4 ] || fail "it gave up after ${took}s, before its 4s deadline"
  grep -q 'still held' <<< "$out" || fail "the timeout did not say what it waited for: $out"
  grep -q '127.0.0.1:12349 127.0.0.1:41234' <<< "$out" || fail "the timeout did not show the socket: $out"
fi

printf '%s\n%s\n' "$client_tw" "$other" > "$work/table"
started=$SECONDS
out="$(run 10 12349 2>&1)" || fail "a client socket to the port, or another port's socket, was waited for: $out"
[ $((SECONDS - started)) -lt 2 ] || fail "sockets on other local ports delayed it"

for args in "0 12349" "abc 12349" "5 0" "5 70000" "5 x" "5"; do
  # shellcheck disable=SC2086
  if run $args >/dev/null 2>&1; then fail "arguments '$args' were accepted"; fi
done

if [ "$failures" -gt 0 ]; then echo "$failures failure(s)"; exit 1; fi
echo "wait-for-ports-released: a held port is waited out, one held past the deadline fails with the socket, other sockets are ignored, bad arguments are refused  ok"
