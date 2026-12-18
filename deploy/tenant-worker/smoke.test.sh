#!/usr/bin/env bash
# Tests deploy.sh's smoke section -- the lines themselves, cut from deploy.sh -- against a fake
# curl (an edge that keeps answering with the PREVIOUS Worker version for a while) and a fake
# sleep on PATH. The checks must read the version just uploaded, waiting for it a bounded time,
# and fail saying they timed out when it never comes. No real time passes; no network is used.
#
# Usage: bash deploy/tenant-worker/smoke.test.sh
# shellcheck disable=SC2016 # the checks are eval'd strings, expanded when run
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
FAILS=()
NEW_ENTRY=/assets/index-NEW00000.js
OLD_ENTRY=/assets/index-OLD00000.js

# The build the deploy uploaded: smoke reads its entry from ui-dist/version.json, as deploy.sh does.
mkdir -p "$WORK/build/ui-dist"
printf '{"entry":"%s","seq":2,"agent":"0.0.0","ux":1}\n' "$NEW_ENTRY" >"$WORK/build/ui-dist/version.json"

# /create answers with the previous version ($OLD_PAGE) for its first $FAKE_OLD answers, after
# curl failing outright (a 522) for the first $FAKE_DOWN; then with the new one.
mkdir "$WORK/bin"
cat >"$WORK/bin/curl" <<'FAKE'
#!/usr/bin/env bash
echo "$*" >>"$STATE/calls"
headers() { printf 'HTTP/2 200\r\ncontent-type: text/html\r\ncontent-security-policy: script-src https://challenges.cloudflare.com\r\n\r\n'; }
page() { # <deployment tag> <entry>
  printf '<head><meta name="citadel-control-plane" content="/api">%s<script type="module" crossorigin src="%s"></script></head>\n' "$1" "$2"
}
case "$*" in
  *"/pair/v1/"*) printf '404 application/json' ;;
  *"https://probe.example.test/"*) printf '426' ;;
  *"/create"*)
    n=$(cat "$STATE/n" 2>/dev/null || echo 0); echo $((n + 1)) >"$STATE/n"
    if [ "$n" -lt "$FAKE_DOWN" ]; then echo "curl: (22) The requested URL returned error: 522" >&2; exit 22; fi
    [[ " $* " == *" -D - "* || " $* " == *" -I "* ]] && headers
    if [ "$n" -lt "$((FAKE_DOWN + FAKE_OLD))" ]; then
      case "$OLD_PAGE" in
        untagged) page "" "$OLD_ENTRY" ;;
        tagged) page '<meta name="citadel-deployment" content="production">' "$OLD_ENTRY" ;;
      esac
    else
      page '<meta name="citadel-deployment" content="production">' "$NEW_ENTRY"
    fi ;;
  *" -I "*|*"-fsSI"*) headers ;;
  *) echo "fake curl: unexpected call: $*" >&2; exit 9 ;;
esac
FAKE
printf '#!/usr/bin/env bash\necho "sleep $*" >>"$STATE/calls"\n' >"$WORK/bin/sleep"
chmod +x "$WORK/bin/"*

# deploy.sh's say and fail, and its smoke section from its heading to the end of the file.
extract() { # <deploy.sh> <out>
  { grep -E '^(say|fail)\(\) ' "$1"; sed -n '/^say "smoke: /,$p' "$1"; } >"$2"
}

run_smoke() { # <deploy.sh> <down> <old> <old page kind> : sets CODE, OUT, ERR, CALLS
  local lib=$HERE # the scripts deploy.sh sources; HERE below is the build it uploaded
  export STATE; STATE="$(mktemp -d "$WORK/state.XXXX")"
  extract "$1" "$STATE/smoke-section.sh"
  CODE=0
  OUT=$(PATH="$WORK/bin:$PATH" FAKE_DOWN=$2 FAKE_OLD=$3 OLD_PAGE=$4 NEW_ENTRY=$NEW_ENTRY OLD_ENTRY=$OLD_ENTRY \
    HERE="$WORK/build" DEPLOY_ENV=production CONTROL_HOST=work.example.test SMOKE_TENANT_HOST=probe.example.test \
    bash -c 'set -euo pipefail; . "$1/cf-retry.sh"; if [ -f "$1/smoke.sh" ]; then . "$1/smoke.sh"; fi; . "$2"' \
    _ "$lib" "$STATE/smoke-section.sh" 2>"$STATE/err") || CODE=$?
  ERR=$(cat "$STATE/err"); CALLS=$(cat "$STATE/calls" 2>/dev/null || true)
}
pages() { grep -c '/create' <<<"$CALLS" || true; }
sleeps() { grep -c '^sleep' <<<"$CALLS" || true; }
expect() { local name=$1; shift; if "$@"; then echo "ok: $name"; else FAILS+=("$name"); echo "FAIL: $name (exit $CODE)"; printf '%s\n' "$OUT" "$ERR" "$CALLS" | sed 's/^/    /'; fi; }

cases() { # <deploy.sh>
  local d=$1
  run_smoke "$d" 0 3 untagged
  expect "the previous version (no deployment tag) answers 3 times, then the new one: passes on the 4th page" eval \
    '[ "$CODE" -eq 0 ] && [ "$(pages)" -eq 4 ] && [ "$(sleeps)" -eq 3 ] && grep -q "deploy OK (production)" <<<"$OUT"'
  run_smoke "$d" 0 3 tagged
  expect "a previous version that already says production is still not the new one: waits for this build's entry" eval \
    '[ "$CODE" -eq 0 ] && [ "$(pages)" -eq 4 ]'
  run_smoke "$d" 2 1 untagged
  expect "the site down (522) twice, then the previous version, then the new one: passes" eval \
    '[ "$CODE" -eq 0 ] && [ "$(pages)" -eq 4 ]'
  run_smoke "$d" 0 99 untagged
  expect "the new version never answers: 12 pages, then fails saying it timed out waiting for it" eval \
    '[ "$CODE" -ne 0 ] && [ "$(pages)" -eq 12 ] && [ "$(sleeps)" -eq 11 ] && grep -q "timed out after 60s waiting for the version just uploaded" <<<"$ERR" && ! grep -q "deploy OK" <<<"$OUT"'
  run_smoke "$d" 99 0 untagged
  expect "the site never answers: fails saying it timed out" eval \
    '[ "$CODE" -ne 0 ] && [ "$(pages)" -eq 12 ] && grep -q "timed out after 60s" <<<"$ERR"'
}
echo "== deploy.sh's smoke section"
cases "$HERE/deploy.sh"
expect "deploy.sh's smoke fetches /create only through new_version_page" eval \
  '[ "$(grep -c "/create" "$HERE/deploy.sh")" -eq 1 ] && grep -qF "new_version_page \"https://\$CONTROL_HOST/create\"" "$HERE/deploy.sh"'

control() { # <name> <sed expression> <case expected to fail>
  local copy="$WORK/control-$1" before=${#FAILS[@]}
  mkdir -p "$copy"; cp "$HERE/deploy.sh" "$HERE/cf-retry.sh" "$HERE/smoke.sh" "$copy/"
  sed "$2" "$HERE/smoke.sh" >"$copy/smoke.sh"
  if cmp -s "$copy/smoke.sh" "$HERE/smoke.sh"; then FAILS+=("control $1 did not apply"); return; fi
  ( HERE="$copy"; cases "$copy/deploy.sh" ) >"$WORK/control-$1.log" 2>&1 || true
  FAILS=("${FAILS[@]:0:$before}")
  if grep -q "^FAIL: $3" "$WORK/control-$1.log"; then echo "ok: control $1 fails \"$3\""
  else FAILS+=("control $1 did not fail \"$3\""); echo "FAIL: control $1 did not fail \"$3\""; fi
}
control any-answer 's/^    && grep -qF "src=\\"\$want_entry\\"" <<<"\$1"$/    || true/' "a previous version that already says production"
control no-wait 's/^readonly SMOKE_ATTEMPTS=12$/readonly SMOKE_ATTEMPTS=1/' "the previous version (no deployment tag)"

if [ "${#FAILS[@]}" -gt 0 ]; then printf 'FAILED: %s\n' "${FAILS[@]}"; exit 1; fi
echo "smoke.test.sh: every case and 2 controls passed"
