#!/usr/bin/env bash
# stack-check.yml's first job: the SDK commit asked for, checked before any runner builds it.
# A full commit; a verdict reported only to the one repository this one still pins by commit, where
# the types-sync App is installed and a stack-check.yml posts the status. Writes sdk, report_repo,
# report_sha to $GITHUB_OUTPUT.
# Usage: SDK_REF= REPORT_REPO= REPORT_SHA= scripts/stack-check-refs.sh
set -euo pipefail
hex40() { grep -Eq '^[0-9a-f]{40}$' <<<"$1"; }
hex40 "${SDK_REF:-}" || { echo "::error::SDK_REF must be a full 40-character lowercase commit id, not '${SDK_REF:-}'"; exit 1; }
REPORT_REPO="${REPORT_REPO:-}"
REPORT_SHA="${REPORT_SHA:-}"
case "$REPORT_REPO" in
    '') [ -z "$REPORT_SHA" ] || { echo "::error::report_sha without report_repo"; exit 1; } ;;
    Citadel-Protocol) hex40 "$REPORT_SHA" || { echo "::error::report_sha must be 40 hex, not '$REPORT_SHA'"; exit 1; } ;;
    *) echo "::error::report_repo '$REPORT_REPO' is not Citadel-Protocol"; exit 1 ;;
esac
{ echo "sdk=$SDK_REF"; echo "report_repo=$REPORT_REPO"; echo "report_sha=$REPORT_SHA"; } >> "$GITHUB_OUTPUT"
echo "SDK $SDK_REF; reporting to ${REPORT_REPO:-nobody} ${REPORT_SHA}" | tee -a "${GITHUB_STEP_SUMMARY:-/dev/null}"
