#!/usr/bin/env bash
# Tests scripts/fetch-run-artifact.sh against a fake curl and a fake sleep on PATH. The fake serves
# the artifact list for the run and the artifact's zip; it can cut the zip short while still
# exiting 0 -- what download-artifact@v4 did on #394 (job 147986048344) -- or fail with curl's
# partial-file exit. A short or wrong zip is fetched again up to the bound, then refused; nothing
# is unzipped from a zip that does not match the digest the API states. No network, no real time.
#
# Usage: bash scripts/lib/fetch-run-artifact.test.sh
# shellcheck disable=SC2016 # the checks are eval'd strings, expanded when run
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SUBJECT="$HERE/../fetch-run-artifact.sh"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
FAILS=()

# The artifact: a zip holding one file, and its digest as the API states it.
mkdir -p "$WORK/payload" && head -c 200000 /dev/urandom >"$WORK/payload/server.tar.zst"
(cd "$WORK/payload" && zip -q "$WORK/whole.zip" server.tar.zst)
DIGEST="$(sha256sum "$WORK/whole.zip" | cut -d' ' -f1)"

# The fake curl: the list URL prints $FAKE_LIST; the zip URL writes the zip to -o, cut to 1000 bytes
# on the first $FAKE_SHORT attempts (exit $FAKE_SHORT_EXIT), whole after. Every call is logged.
mkdir "$WORK/bin"
cat >"$WORK/bin/curl" <<'FAKE'
#!/usr/bin/env bash
out=""; url=""
while [ $# -gt 0 ]; do
  case "$1" in -o) out=$2; shift ;; -H|--max-time|--retry|--retry-delay|--connect-timeout) shift ;; -*) ;; *) url=$1 ;; esac
  shift
done
echo "curl $url" >>"$STATE/calls"
case "$url" in
  */actions/runs/*/artifacts\?name=*) printf '%s' "$FAKE_LIST"; exit 0 ;;
  */actions/artifacts/*/zip)
    n=$(($(cat "$STATE/zips" 2>/dev/null || echo 0) + 1)); echo "$n" >"$STATE/zips"
    if [ "$n" -le "$FAKE_SHORT" ]; then head -c 1000 "$FAKE_ZIP" >"$out"; exit "$FAKE_SHORT_EXIT"; fi
    cp "$FAKE_ZIP" "$out"; exit 0 ;;
esac
echo "fake curl: unexpected url $url" >&2; exit 2
FAKE
printf '#!/usr/bin/env bash\necho "sleep $*" >>"$STATE/calls"\n' >"$WORK/bin/sleep"
chmod +x "$WORK/bin/curl" "$WORK/bin/sleep"

list() { printf '{"total_count":%s,"artifacts":[%s]}' "$1" "$2"; }
ARTIFACT="{\"id\":42,\"name\":\"ci-stack-server\",\"size_in_bytes\":$(wc -c <"$WORK/whole.zip"),\"digest\":\"sha256:$DIGEST\",\"expired\":false}"
ONE="$(list 1 "$ARTIFACT")"

# <case> <short> <short-exit> <list> : runs the subject; sets CODE, OUT, CALLS, DEST
run_case() {
  local dir="$WORK/$1"; mkdir -p "$dir"
  DEST="$dir/dest"
  set +e
  OUT="$(env PATH="$WORK/bin:$PATH" STATE="$dir" FAKE_ZIP="$WORK/whole.zip" FAKE_SHORT="$2" FAKE_SHORT_EXIT="$3" \
    FAKE_LIST="$4" GITHUB_API_URL=https://api.example GITHUB_REPOSITORY=o/r GITHUB_RUN_ID=7 GH_TOKEN=t \
    bash "$SUBJECT" ci-stack-server "$DEST" 3 600 2>&1)"
  CODE=$?
  set -e
  CALLS="$(cat "$dir/calls" 2>/dev/null || true)"
}
check() { if ! eval "$2"; then FAILS+=("$1: $2 (exit $CODE; calls: ${CALLS//$'\n'/, }; output: $OUT)"); fi; }
zips() { grep -c '/zip$' <<<"$CALLS" || true; }
extracted() { cmp -s "$WORK/payload/server.tar.zst" "$DEST/server.tar.zst"; }

run_case whole 0 0 "$ONE"
check "whole" '[ "$CODE" -eq 0 ] && [ "$(zips)" -eq 1 ] && extracted'
check "whole" '[ ! -e "$DEST/artifact.zip" ]'

# The failure #394 hit: the transfer stops part-way and the tool still exits 0.
run_case short-once 1 0 "$ONE"
check "cut short once, exit 0" '[ "$CODE" -eq 0 ] && [ "$(zips)" -eq 2 ] && extracted'
check "cut short once, exit 0" '[[ "$OUT" == *"attempt 1/3"* ]]'

run_case short-always 9 0 "$ONE"
check "cut short every time" '[ "$CODE" -ne 0 ] && [ "$(zips)" -eq 3 ] && [ ! -e "$DEST/server.tar.zst" ]'
check "cut short every time" '[[ "$OUT" == *"not fetched whole after 3"* ]]'

run_case partial-exit 2 18 "$ONE"
check "curl partial-file exit, then whole" '[ "$CODE" -eq 0 ] && [ "$(zips)" -eq 3 ] && extracted'

run_case wrong-digest 0 0 "${ONE/$DIGEST/0000000000000000000000000000000000000000000000000000000000000000}"
check "digest mismatch" '[ "$CODE" -ne 0 ] && [ ! -e "$DEST/server.tar.zst" ]'

run_case no-digest 0 0 "${ONE/\"sha256:$DIGEST\"/null}"
check "no digest stated" '[ "$CODE" -ne 0 ] && [ "$(zips)" -eq 0 ]'

# A re-run's newer artifact of the same name wins; the older one here states a digest nothing matches.
STALE="{\"id\":41,\"name\":\"ci-stack-server\",\"size_in_bytes\":1,\"digest\":\"sha256:$(printf '1%.0s' {1..64})\",\"expired\":false}"
run_case rerun 0 0 "$(list 2 "$STALE,$ARTIFACT")"
check "two of that name, newest used" '[ "$CODE" -eq 0 ] && extracted && grep -q "/artifacts/42/zip" <<<"$CALLS"'

run_case absent 0 0 "$(list 0 '')"
check "no artifact by that name" '[ "$CODE" -ne 0 ] && [ "$(zips)" -eq 0 ]'

if [ "${#FAILS[@]}" -gt 0 ]; then
  printf 'FAIL %s\n' "${FAILS[@]}" >&2
  exit 1
fi
echo "ok: fetch-run-artifact.sh -- whole, retried after short or failed transfers, refused when short, wrong or unstated"
