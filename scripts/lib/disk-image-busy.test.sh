#!/usr/bin/env bash
# Tests scripts/lib/disk-image-busy.sh against a fake hdiutil and a fake sleep on PATH: a command
# that fails "Resource busy" is run again, with growing pauses, up to its bound; any other failure
# is returned at once; a stale mount is forced off before an attach. No real time passes.
#
# Usage: bash scripts/lib/disk-image-busy.test.sh
# shellcheck disable=SC2016 # the checks are eval'd strings, expanded when run
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
FAILS=()

# The fake hdiutil: each verb fails "Resource busy" $FAKE_BUSY times, then answers with $FAKE_LAST
# ("ok", or "other" for a different error, exit 1). Every call is logged; `info` lists the
# mount points in $FAKE_MOUNTED.
mkdir "$WORK/bin"
cat >"$WORK/bin/hdiutil" <<'FAKE'
#!/usr/bin/env bash
echo "hdiutil $*" >>"$STATE/calls"
if [ "$1" = info ]; then
  for m in $FAKE_MOUNTED; do printf '/dev/disk9s1\tApple_HFS\t%s\n' "$m"; done
  exit 0
fi
n=$(cat "$STATE/busy-$1" 2>/dev/null || echo 0)
if [ "$n" -lt "$FAKE_BUSY" ]; then
  echo $((n + 1)) >"$STATE/busy-$1"
  echo "hdiutil: $1 failed - Resource busy" >&2
  exit 1
fi
[ "$FAKE_LAST" = ok ] && { echo "created: fine"; exit 0; }
echo "hdiutil: $1 failed - No space left on device" >&2
exit 1
FAKE
printf '#!/usr/bin/env bash\necho "sleep $*" >>"$STATE/calls"\n' >"$WORK/bin/sleep"
chmod +x "$WORK/bin/hdiutil" "$WORK/bin/sleep"

# <subject> <busy> <last> <mounted> <command...> : sets CODE, OUT and CALLS
run_case() {
  local subject=$1 busy=$2 last=$3 mounted=$4; shift 4
  export STATE; STATE="$(mktemp -d "$WORK/state.XXXX")"
  CODE=0
  OUT=$(PATH="$WORK/bin:$PATH" FAKE_BUSY=$busy FAKE_LAST=$last FAKE_MOUNTED=$mounted \
    bash -c '. "$1"; shift; "$@"' _ "$subject" "$@" 2>&1) || CODE=$?
  CALLS=$(cat "$STATE/calls" 2>/dev/null || true)
}
calls_of() { grep -c "^$1" <<<"$CALLS" || true; }
expect() { local name=$1; shift; if "$@"; then echo "ok: $name"; else FAILS+=("$name"); echo "FAIL: $name (exit $CODE)"; printf '%s\n' "$OUT" "$CALLS" | sed 's/^/    /'; fi; }

cases() { # <subject> : every case, against that copy of the helper
  local s=$1
  run_case "$s" 2 ok "" hdiutil_retrying_busy create -srcfolder x out.dmg
  expect "busy twice, then created: three runs, two growing pauses, success" eval \
    '[ "$CODE" -eq 0 ] && [ "$(calls_of "hdiutil create")" -eq 3 ] && grep -q "^sleep 2$" <<<"$CALLS" && grep -q "^sleep 4$" <<<"$CALLS" && grep -q "created: fine" <<<"$OUT"'
  run_case "$s" 0 other "" hdiutil_retrying_busy create -srcfolder x out.dmg
  expect "another error: one run, no pause, its exit and message" eval \
    '[ "$CODE" -eq 1 ] && [ "$(calls_of "hdiutil create")" -eq 1 ] && [ "$(calls_of sleep)" -eq 0 ] && grep -q "No space left" <<<"$OUT"'
  run_case "$s" 99 ok "" hdiutil_retrying_busy create -srcfolder x out.dmg
  expect "busy every time: stops at its bound, fails, and says so" eval \
    '[ "$CODE" -eq 1 ] && [ "$(calls_of "hdiutil create")" -eq 5 ] && [ "$(calls_of sleep)" -eq 4 ] && grep -q "still busy after 5 attempts" <<<"$OUT"'
  run_case "$s" 1 other "" hdiutil_retrying_busy create -srcfolder x out.dmg
  expect "busy once, then another error: that error, not a third run" eval \
    '[ "$CODE" -eq 1 ] && [ "$(calls_of "hdiutil create")" -eq 2 ] && grep -q "No space left" <<<"$OUT"'
  run_case "$s" 1 ok "/tmp/stale-mnt" disk_image_attach /tmp/stale-mnt image.dmg
  expect "attach: a stale mount there is forced off first, and a busy attach is run again" eval \
    '[ "$CODE" -eq 0 ] && grep -q "^hdiutil detach -force /tmp/stale-mnt$" <<<"$CALLS" && [ "$(calls_of "hdiutil attach")" -eq 2 ] && grep -q "attach -quiet -nobrowse -readonly -mountpoint /tmp/stale-mnt image.dmg" <<<"$CALLS"'
  run_case "$s" 0 ok "/tmp/other-mnt" disk_image_attach /tmp/stale-mnt image.dmg
  expect "attach: a mount elsewhere is left alone" eval \
    '[ "$CODE" -eq 0 ] && [ "$(calls_of "hdiutil detach")" -eq 0 ]'
  run_case "$s" 2 ok "" disk_image_detach /tmp/m
  expect "detach: a busy detach is run again" eval '[ "$CODE" -eq 0 ] && [ "$(calls_of "hdiutil detach")" -eq 3 ]'
}

echo "== the helper"
cases "$HERE/disk-image-busy.sh"

# Controls: each mechanism removed must fail its case.
control() { # <name> <sed expression> <case name expected to fail>
  local copy="$WORK/control-$1.sh" before=${#FAILS[@]}
  sed "$2" "$HERE/disk-image-busy.sh" >"$copy"
  if cmp -s "$copy" "$HERE/disk-image-busy.sh"; then FAILS+=("control $1 did not apply"); return; fi
  echo "== control: $1"
  cases "$copy" >"$WORK/control-$1.log" 2>&1 || true
  local caught=$(( ${#FAILS[@]} - before ))
  FAILS=("${FAILS[@]:0:$before}")
  if grep -q "^FAIL: $3" "$WORK/control-$1.log"; then echo "ok: control $1 fails \"$3\""
  else FAILS+=("control $1 did not fail \"$3\""); echo "FAIL: control $1 did not fail \"$3\" ($caught failed)"; fi
}
control no-retry 's/^readonly DISK_IMAGE_ATTEMPTS=5$/readonly DISK_IMAGE_ATTEMPTS=1/' "busy twice"
control blanket-retry 's/^    \*"\$DISK_IMAGE_BUSY"\*) ;;$/    *) ;;/' "another error"
control no-stale-detach 's/^  disk_image_detach_stale "\$1"$/  : stale detach removed/' "attach: a stale mount"

if [ "${#FAILS[@]}" -gt 0 ]; then printf 'FAILED: %s\n' "${FAILS[@]}"; exit 1; fi
echo "disk-image-busy.test.sh: all cases and 3 controls passed"
