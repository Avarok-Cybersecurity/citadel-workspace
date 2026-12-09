#!/usr/bin/env bash
# Tests scripts/wait-for-log-line.sh: a line written after the wait starts is found; a line that
# never appears fails at the deadline (not before), naming the pattern and showing the log's tail;
# a zero deadline or an empty pattern is refused rather than defaulted.
set -euo pipefail
cd "$(dirname "$0")/.."
wait_for=scripts/wait-for-log-line.sh

work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
failures=0
fail() { echo "FAIL: $*"; failures=$((failures + 1)); }

printf 'boot\nport 12349 open\n' > "$work/log"
( sleep 3; echo 'INFO Initial workspace structure already seeded; skipping' >> "$work/log" ) &
if out="$("$wait_for" 20 'already seeded; skipping' cat "$work/log" 2>&1)"; then
  grep -q 'already seeded; skipping' <<< "$out" || fail "a late line was found but not printed: $out"
else
  fail "a line written 3s after the wait began was not found: $out"
fi
wait

started=$SECONDS
if out="$("$wait_for" 4 'a string that never appears' cat "$work/log" 2>&1)"; then
  fail "a pattern that never appears passed"
else
  took=$((SECONDS - started))
  [ "$took" -ge 4 ] || fail "it gave up after ${took}s, before its 4s deadline"
  grep -q 'never appeared' <<< "$out" || fail "the timeout did not say what it waited for: $out"
  grep -q 'port 12349 open' <<< "$out" || fail "the timeout did not show the log's tail: $out"
fi

for args in "0 x" "abc x"; do
  # shellcheck disable=SC2086
  if "$wait_for" $args cat "$work/log" >/dev/null 2>&1; then fail "deadline '${args% *}' was accepted"; fi
done
if "$wait_for" 5 '' cat "$work/log" >/dev/null 2>&1; then fail "an empty pattern was accepted"; fi

if [ "$failures" -gt 0 ]; then echo "$failures failure(s)"; exit 1; fi
echo "wait-for-log-line: a late line is found, a missing one fails at its deadline with the log's tail, bad arguments are refused  ok"
