#!/usr/bin/env bash
# Notarises a macOS artefact, staples the ticket where one can be stapled, and proves both.
#
#   NOTARY_KEY_ID=... NOTARY_ISSUER_ID=... NOTARY_KEY_P8_BASE64=... \
#     scripts/notarise-macos.sh <artefact.dmg|.app|binary> [covered-binary ...]
#
# The key comes from exactly one of NOTARY_KEY_P8_BASE64 (CI, the org secret) or NOTARY_KEY_FILE
# (an operator's machine). There is no fallback that quietly skips: signed but un-notarised is
# refused by Gatekeeper, so a release that skipped this would look fixed and behave the same.
#
# Each covered-binary is code INSIDE the artefact that also ships on its own (the agent in the
# .tar.gz). Apple notarises nested code along with its container, so one submission covers both;
# this checks that it did, rather than assuming it.
set -euo pipefail

ARTEFACT="${1:?usage: notarise-macos.sh <artefact> [covered-binary ...]}"
shift
[ -e "$ARTEFACT" ] || { echo "notarise-macos: no such artefact: $ARTEFACT" >&2; exit 1; }
: "${NOTARY_KEY_ID:?NOTARY_KEY_ID must be set}"
: "${NOTARY_ISSUER_ID:?NOTARY_ISSUER_ID must be set}"

work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
if [ -n "${NOTARY_KEY_P8_BASE64:-}" ] && [ -n "${NOTARY_KEY_FILE:-}" ]; then
  echo "notarise-macos: set NOTARY_KEY_P8_BASE64 or NOTARY_KEY_FILE, not both" >&2; exit 1
elif [ -n "${NOTARY_KEY_P8_BASE64:-}" ]; then
  key="$work/notary.p8"
  printf '%s' "$NOTARY_KEY_P8_BASE64" | base64 -d > "$key"
elif [ -n "${NOTARY_KEY_FILE:-}" ]; then
  key="$NOTARY_KEY_FILE"
else
  echo "notarise-macos: set NOTARY_KEY_P8_BASE64 or NOTARY_KEY_FILE" >&2; exit 1
fi

# notarytool takes .zip, .pkg or .dmg -- never a bare binary -- so a binary is zipped for submission.
case "$ARTEFACT" in
  *.dmg|*.pkg) upload="$ARTEFACT"; staple=1 ;;
  # A bundle goes zipped with its folder name kept, and takes a staple like an image does.
  *.app) upload="$work/notarize.zip"; ditto -c -k --keepParent "$ARTEFACT" "$upload"; staple=1 ;;
  *) upload="$work/notarize.zip"; ditto -c -k "$ARTEFACT" "$upload"; staple=0 ;;
esac

# A release build must not be lost to a moment without network. So: a submission that never reached
# Apple is sent again; one that got an id is never sent twice, its id is waited for instead; and any
# answer from Apple other than Accepted ends this at once. Seconds before each further try:
pauses=(15 30 60 120)

auth=(--key "$key" --key-id "$NOTARY_KEY_ID" --issuer "$NOTARY_ISSUER_ID")
# NSURLError: timed out, host not found, cannot connect, connection lost, DNS failed, offline.
lost_connection() { grep -qE 'NSURLErrorDomain Code=-100[134569]([^0-9]|$)' <<<"$1"; }
submission_id() { awk '!found && $1 == "id:" {print $2; found = 1}' <<<"$1"; }

id=""
for ((try = 0; ; try++)); do
  if [ -n "$id" ]; then ask=(wait "$id"); else ask=(submit "$upload" --wait); fi
  rc=0
  out="$(xcrun notarytool "${ask[@]}" "${auth[@]}" --timeout 30m 2>&1)" || rc=$?
  echo "$out"
  [ -n "$id" ] || id="$(submission_id "$out")"
  if [ "$rc" -eq 0 ] && grep -q "status: Accepted" <<<"$out"; then break; fi
  if [ "$rc" -eq 0 ] || ! lost_connection "$out" || [ "$try" -ge "${#pauses[@]}" ]; then
    echo "::error::notarisation did not return Accepted." >&2
    [ -n "$id" ] && xcrun notarytool log "$id" "${auth[@]}" >&2 || true
    exit 1
  fi
  echo "notarise-macos: no connection to Apple; trying again in ${pauses[$try]} s" >&2
  sleep "${pauses[$try]}"
done

if [ "$staple" = 1 ]; then
  xcrun stapler staple "$ARTEFACT"
  xcrun stapler validate "$ARTEFACT"
fi

# Apple's ticket service can take a few seconds to answer for a ticket it has just issued.
notarised() {
  for _ in $(seq 1 12); do
    codesign --verify --check-notarization -R='notarized' "$1" >/dev/null 2>&1 && return 0
    sleep 5
  done
  return 1
}
for code in "$ARTEFACT" "$@"; do
  notarised "$code" || { echo "::error::$code is not notarised after an Accepted submission" >&2; exit 1; }
  echo "notarised: $code"
done
