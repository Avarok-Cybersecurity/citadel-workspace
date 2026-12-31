#!/usr/bin/env bash
# Tests scripts/fetch-run-artifact.sh with the real curl against a local HTTP server
# (fetch-run-artifact.test-server.mjs) that stands in for the artifacts API and the blob storage
# its zip URL redirects to. The server can end a response part-way by closing the socket -- what
# killed every attempt of a 1.5 GB fetch at ~1.3 GB on master run 51e883b02 (job 153511808231) --
# or by going silent; it can invert every byte, and it can ignore Range. A part-way transfer is
# resumed, not fetched again from byte 0: the bytes served add up to the size, not attempts x
# size. A zip that is the stated size but not the stated digest is fetched again from 0, and
# nothing is unzipped from a zip that does not match. Only `sleep` is faked, so the backoff costs
# no real time.
#
# Usage: bash scripts/lib/fetch-run-artifact.test.sh
# shellcheck disable=SC2016,SC2034 # the checks are eval'd strings, expanded when run
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SUBJECT="$HERE/../fetch-run-artifact.sh"
SERVER="$HERE/fetch-run-artifact.test-server.mjs"
WORK="$(mktemp -d)"
SERVER_PID=""
trap '[ -n "$SERVER_PID" ] && kill "$SERVER_PID" 2>/dev/null; rm -rf "$WORK"' EXIT
FAILS=()

# The artifact: a zip holding one file, and its digest as the API states it.
mkdir -p "$WORK/payload" && head -c 200000 /dev/urandom >"$WORK/payload/server.tar.zst"
(cd "$WORK/payload" && zip -q "$WORK/whole.zip" server.tar.zst)
DIGEST="$(sha256sum "$WORK/whole.zip" | cut -d' ' -f1)"
SIZE="$(wc -c <"$WORK/whole.zip" | tr -d ' ')"
CUT=60000 # a response cut here takes four to deliver the whole zip

mkdir "$WORK/bin"
printf '#!/usr/bin/env bash\necho "sleep $*" >>"$STATE/calls"\n' >"$WORK/bin/sleep"
chmod +x "$WORK/bin/sleep"

list() { printf '{"total_count":%s,"artifacts":[%s]}' "$1" "$2"; }
ARTIFACT="{\"id\":42,\"name\":\"ci-stack-server\",\"size_in_bytes\":$SIZE,\"digest\":\"sha256:$DIGEST\",\"expired\":false}"
ONE="$(list 1 "$ARTIFACT")"

# <case> <list> <attempts> <stall-rate> <stall-seconds> <floor-rate> [VAR=value for the server...]
# Runs the subject against a fresh server; sets CODE, OUT, CALLS, BLOBS, SENT, DEST.
run_case() {
  local dir="$WORK/$1" list_json="$2"; shift 2
  local args=("$1" "$2" "$3" "$4"); shift 4
  mkdir -p "$dir"; DEST="$dir/dest"
  printf '%s' "$list_json" >"$dir/list.json"; : >"$dir/blobs"; : >"$dir/port" # read before the server writes it
  env ZIP_FILE="$WORK/whole.zip" LIST_FILE="$dir/list.json" LOG_FILE="$dir/blobs" RANGE=honour \
    CUT_TIMES=0 CUT_AFTER="$CUT" CUT_MODE=close CORRUPT_TIMES=0 "$@" node "$SERVER" >"$dir/port" &
  SERVER_PID=$!
  local port="" i
  for i in $(seq 1 100); do port="$(cat "$dir/port")"; [ -n "$port" ] && break; /bin/sleep 0.05; done
  [ -n "$port" ] || { echo "test server did not start ($i polls)" >&2; exit 1; }
  set +e
  OUT="$(env PATH="$WORK/bin:$PATH" STATE="$dir" GITHUB_API_URL="http://127.0.0.1:$port" \
    GITHUB_REPOSITORY=o/r GITHUB_RUN_ID=7 GH_TOKEN=t bash "$SUBJECT" ci-stack-server "$DEST" "${args[@]}" 2>&1)"
  CODE=$?
  set -e
  kill "$SERVER_PID" 2>/dev/null || true; wait "$SERVER_PID" 2>/dev/null || true; SERVER_PID=""
  CALLS="$(cat "$dir/calls" 2>/dev/null || true)"
  BLOBS="$(cat "$dir/blobs")"
  SENT="$(awk '{s += $3} END {print s + 0}' "$dir/blobs")"
}
check() { if ! eval "$2"; then FAILS+=("$1: $2 (exit $CODE; blobs: ${BLOBS//$'\n'/, }; output: $OUT)"); fi; }
blobs() { grep -c . <<<"$BLOBS" || true; }
blob() { sed -n "$1p" <<<"$BLOBS"; }
extracted() { cmp -s "$WORK/payload/server.tar.zst" "$DEST/server.tar.zst" && [ ! -e "$DEST/artifact.zip" ]; }
REFUSED='[ "$CODE" -ne 0 ] && [ ! -e "$DEST/server.tar.zst" ] && [ ! -e "$DEST/artifact.zip" ]'

run_case whole "$ONE" 5 1000 2 1
check "whole" '[ "$CODE" -eq 0 ] && [ "$(blobs)" -eq 1 ] && [ "$SENT" -eq "$SIZE" ] && extracted'

# What run 51e883b02 hit: every attempt ended part-way. Each resumes where the last stopped.
run_case resume-after-close "$ONE" 5 1000 2 1 CUT_TIMES=3
check "cut three times: resumed" '[ "$CODE" -eq 0 ] && [ "$(blobs)" -eq 4 ] && extracted'
check "cut three times: resumed" '[ "$SENT" -eq "$SIZE" ] && [[ "$CALLS" == *"sleep 30"* ]]'
check "cut three times: resumed" '[ "$(blob 2)" = "206 bytes=$CUT- $CUT" ] && [ "$(blob 4)" = "206 bytes=$((3 * CUT))- $((SIZE - 3 * CUT))" ]'

run_case resume-after-stall "$ONE" 5 1000 2 1 CUT_TIMES=1 CUT_MODE=stall
check "stalled once: given up on, resumed" '[ "$CODE" -eq 0 ] && [ "$(blobs)" -eq 2 ] && [ "$SENT" -eq "$SIZE" ] && extracted'
check "stalled once: given up on, resumed" '[[ "$OUT" == *"curl exit 28"* ]]'

# All the bytes, the wrong ones: fetched again from byte 0, not resumed past the end.
run_case corrupt-whole "$ONE" 5 1000 2 1 CORRUPT_TIMES=1
check "whole but wrong: fetched again from 0" '[ "$CODE" -eq 0 ] && [ "$(blobs)" -eq 2 ] && [ "$(blob 2)" = "200 - $SIZE" ] && extracted'
check "whole but wrong: fetched again from 0" '[[ "$OUT" == *"is not $DIGEST; starting again from 0"* ]]'

run_case corrupt-prefix "$ONE" 5 1000 2 1 CORRUPT_TIMES=1 CUT_TIMES=1
check "wrong prefix, resumed to full length: fetched again from 0" '[ "$CODE" -eq 0 ] && [ "$(blobs)" -eq 3 ] && extracted'
check "wrong prefix, resumed to full length: fetched again from 0" '[[ "$(blob 2)" == "206 bytes=$CUT- "* ]] && [ "$(blob 3)" = "200 - $SIZE" ]'

# A server that answers a Range with 200: curl refuses to append (exit 33); start again from 0.
run_case range-ignored "$ONE" 5 1000 2 1 RANGE=ignore CUT_TIMES=1
check "range ignored: whole from 0, not appended" '[ "$CODE" -eq 0 ] && [ "$(blobs)" -eq 3 ] && extracted'
check "range ignored: whole from 0, not appended" '[[ "$OUT" == *"will not resume from byte $CUT"* ]] && [[ "$OUT" == *"(attempt 2/5)"* ]]'

run_case short-always "$ONE" 2 1000 2 1 CUT_TIMES=99
check "cut short on every attempt" "$REFUSED"' && [ "$(blobs)" -eq 2 ] && [[ "$OUT" == *"not fetched whole after 2"* ]]'

# A floor rate the transfer can never meet leaves a budget of one stall window plus one second.
run_case budget-spent "$ONE" 5 1000 2 1000000000 CUT_TIMES=99 CUT_MODE=stall
check "transfer budget spent" "$REFUSED"' && [[ "$OUT" == *"budget is spent"* ]] && [ "$(blobs)" -le 2 ]'

run_case wrong-digest "${ONE/$DIGEST/0000000000000000000000000000000000000000000000000000000000000000}" 3 1000 2 1
check "digest mismatch" "$REFUSED"

run_case no-digest "${ONE/\"sha256:$DIGEST\"/null}" 3 1000 2 1
check "no digest stated" '[ "$CODE" -ne 0 ] && [ "$(blobs)" -eq 0 ]'

# A re-run's newer artifact of the same name wins; the older one here states a digest nothing matches.
STALE="{\"id\":41,\"name\":\"ci-stack-server\",\"size_in_bytes\":1,\"digest\":\"sha256:$(printf '1%.0s' {1..64})\",\"expired\":false}"
run_case rerun "$(list 2 "$STALE,$ARTIFACT")" 3 1000 2 1
check "two of that name, newest used" '[ "$CODE" -eq 0 ] && extracted'

run_case absent "$(list 0 '')" 3 1000 2 1
check "no artifact by that name" '[ "$CODE" -ne 0 ] && [ "$(blobs)" -eq 0 ]'

run_case no-floor "$ONE" 3 1000 2 0
check "a limit that is not a positive integer" '[ "$CODE" -eq 2 ] && [ "$(blobs)" -eq 0 ] && [[ "$OUT" == *"usage:"* ]]'

if [ "${#FAILS[@]}" -gt 0 ]; then
  printf 'FAIL %s\n' "${FAILS[@]}" >&2
  exit 1
fi
echo "ok: fetch-run-artifact.sh -- resumed after cut or stalled transfers, restarted when whole but wrong or not resumable, refused when short, wrong or unstated"
