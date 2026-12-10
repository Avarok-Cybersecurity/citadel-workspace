#!/usr/bin/env bash
# Tests cf-retry.sh against a fake npx (wrangler), a fake curl and a fake sleep on PATH: a call
# Cloudflare fails with a 5xx or 429 is run again, with growing pauses, up to its bound; a 4xx or
# an auth error fails at once; and deploy.sh repeats only its reads. No real time passes.
#
# Usage: bash deploy/tenant-worker/cf-retry.test.sh
# shellcheck disable=SC2016 # the checks are eval'd strings, expanded when run
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
FAILS=()

# Each fake fails $FAKE_FAILS times with $FAKE_ERROR's answer, then succeeds. Calls are logged.
mkdir "$WORK/bin"
cat >"$WORK/bin/answer" <<'FAKE'
#!/usr/bin/env bash
# <tool> : the shared body of the fakes
echo "$*" >>"$STATE/calls"
n=$(cat "$STATE/n" 2>/dev/null || echo 0); echo $((n + 1)) >"$STATE/n"
if [ "$n" -lt "$FAKE_FAILS" ]; then
  case "$1:$FAKE_ERROR" in
    wrangler:500) printf '✘ [ERROR] A request to the Cloudflare API (/accounts) failed.\n\n  unhandled server error [code: 500]\n' ;;
    wrangler:429) printf '✘ [ERROR] A request to the Cloudflare API (/accounts) failed.\n\n  Too Many Requests [code: 429]\n' >&2 ;;
    wrangler:403) printf '✘ [ERROR] A request to the Cloudflare API (/accounts) failed.\n\n  Authentication error [code: 10000]\n' >&2 ;;
    curl:503) echo "curl: (22) The requested URL returned error: 503" >&2 ;;
    curl:404) echo "curl: (22) The requested URL returned error: 404" >&2 ;;
  esac
  exit 1
fi
echo '[{"name":"TURNSTILE_SECRET"}]'
FAKE
printf '#!/usr/bin/env bash\n[ "$1 $2" = "--no-install wrangler" ] || exit 9\nshift 2\nexec "%s/answer" wrangler "$@"\n' "$WORK/bin" >"$WORK/bin/npx"
printf '#!/usr/bin/env bash\nexec "%s/answer" curl "$@"\n' "$WORK/bin" >"$WORK/bin/curl"
printf '#!/usr/bin/env bash\necho "sleep $*" >>"$STATE/calls"\n' >"$WORK/bin/sleep"
chmod +x "$WORK/bin/"*

run_case() { # <lib> <fails> <error> <command...> : sets CODE, OUT (stdout), ERR, CALLS
  local lib=$1 fails=$2 error=$3; shift 3
  export STATE; STATE="$(mktemp -d "$WORK/state.XXXX")"
  CODE=0
  OUT=$(PATH="$WORK/bin:$PATH" FAKE_FAILS=$fails FAKE_ERROR=$error TOKEN=t \
    bash -c 'set -euo pipefail; . "$1"; shift; "$@"' _ "$lib" "$@" 2>"$STATE/err") || CODE=$?
  ERR=$(cat "$STATE/err"); CALLS=$(cat "$STATE/calls" 2>/dev/null || true)
}
runs() { grep -c "^$1" <<<"$CALLS" || true; }
expect() { local name=$1; shift; if "$@"; then echo "ok: $name"; else FAILS+=("$name"); echo "FAIL: $name (exit $CODE)"; printf '%s\n' "$OUT" "$ERR" "$CALLS" | sed 's/^/    /'; fi; }

cases() { # <lib>
  local l=$1
  run_case "$l" 2 500 cf_retry wr d1 migrations list citadel-control --remote
  expect "wrangler 500 twice, then answers: three runs, pauses of 5 and 10 s" eval \
    '[ "$CODE" -eq 0 ] && [ "$(runs "wrangler d1")" -eq 3 ] && grep -qx "sleep 5" <<<"$CALLS" && grep -qx "sleep 10" <<<"$CALLS"'
  run_case "$l" 1 429 cf_retry wr secret list
  expect "wrangler 429: run again" eval '[ "$CODE" -eq 0 ] && [ "$(runs "wrangler secret")" -eq 2 ]'
  run_case "$l" 1 403 cf_retry wr d1 migrations list citadel-control --remote
  expect "wrangler auth error: one run, no pause, fails" eval \
    '[ "$CODE" -ne 0 ] && [ "$(runs "wrangler d1")" -eq 1 ] && [ "$(runs sleep)" -eq 0 ] && grep -q "Authentication error" <<<"$OUT$ERR"'
  run_case "$l" 99 500 cf_retry wr d1 migrations list citadel-control --remote
  expect "wrangler 500 every time: stops at 4 runs, fails, says so" eval \
    '[ "$CODE" -ne 0 ] && [ "$(runs "wrangler d1")" -eq 4 ] && [ "$(runs sleep)" -eq 3 ] && grep -q "after 4 attempts" <<<"$ERR"'
  run_case "$l" 2 503 cf_retry curl -fsSI https://work.avarok.net/
  expect "curl 503 twice, then answers" eval '[ "$CODE" -eq 0 ] && [ "$(runs curl)" -eq 3 ]'
  run_case "$l" 1 404 cf_retry curl -fsSI https://work.avarok.net/
  expect "curl 404: one run, fails" eval '[ "$CODE" -ne 0 ] && [ "$(runs curl)" -eq 1 ]'
  run_case "$l" 1 500 cf_retry wr secret list --format json
  expect "on success stdout is the command's alone" eval '[ "$OUT" = "[{\"name\":\"TURNSTILE_SECRET\"}]" ]'
}
echo "== the helper"
cases "$HERE/cf-retry.sh"

# deploy.sh repeats its reads and nothing that changes Cloudflare's state.
D="$HERE/deploy.sh"
for read in 'cf_retry wr d1 migrations list citadel-control --remote' 'cf_retry wr deploy --dry-run' \
  'SECRETS_JSON="$(cf_retry secret_names)"' 'cf_retry env CLOUDFLARE_API_TOKEN="$TOKEN" node "$HERE/check-do-bindings.mjs"' \
  'headers="$(cf_retry curl -fsSI https://work.avarok.net/)"' 'status="$(cf_retry probe_status)"'; do
  expect "deploy.sh repeats: $read" grep -qF -- "$read" "$D"
done
expect "deploy.sh never repeats a call that changes state" eval \
  '! grep -E "cf_retry.*(migrations apply|wr deploy\$|wr deploy [^-])" "$D" && grep -qx "wr d1 migrations apply citadel-control --remote" "$D" && grep -qx "wr deploy" "$D"'

control() { # <name> <sed expression> <case expected to fail>
  local copy="$WORK/control-$1.sh" before=${#FAILS[@]}
  sed "$2" "$HERE/cf-retry.sh" >"$copy"
  if cmp -s "$copy" "$HERE/cf-retry.sh"; then FAILS+=("control $1 did not apply"); return; fi
  cases "$copy" >"$WORK/control-$1.log" 2>&1 || true
  FAILS=("${FAILS[@]:0:$before}")
  if grep -q "^FAIL: $3" "$WORK/control-$1.log"; then echo "ok: control $1 fails \"$3\""
  else FAILS+=("control $1 did not fail \"$3\""); echo "FAIL: control $1 did not fail \"$3\""; fi
}
control no-retry 's/^readonly CF_ATTEMPTS=4$/readonly CF_ATTEMPTS=1/' "wrangler 500 twice"
control blanket-retry "s/^readonly CF_TRANSIENT=.*/readonly CF_TRANSIENT='.'/" "wrangler auth error"
control curl-4xx-retried "s/^readonly CF_TRANSIENT='/readonly CF_TRANSIENT='returned error|/" "curl 404"

if [ "${#FAILS[@]}" -gt 0 ]; then printf 'FAILED: %s\n' "${FAILS[@]}"; exit 1; fi
echo "cf-retry.test.sh: every case and 3 controls passed"
