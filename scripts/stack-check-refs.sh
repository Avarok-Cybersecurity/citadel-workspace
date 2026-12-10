#!/usr/bin/env bash
# stack-check.yml's first job: the stack asked for, checked before any runner builds it.
# Every ref a full commit; a verdict reported only where the types-sync App is installed and a
# stack-check.yml can post the status. Writes sdk, ilm, agent, report_repo, report_sha to
# $GITHUB_OUTPUT.
# Usage: SDK_REF= ILM_REF= AGENT_REF= REPORT_REPO= REPORT_SHA= scripts/stack-check-refs.sh
set -euo pipefail
hex40() { printf '%s' "$1" | grep -Eq '^[0-9a-f]{40}$'; }
for name in SDK_REF ILM_REF AGENT_REF; do
    hex40 "${!name:-}" || { echo "::error::$name must be a full 40-character lowercase commit id, not '${!name:-}'"; exit 1; }
done
REPORT_REPO="${REPORT_REPO:-}"
REPORT_SHA="${REPORT_SHA:-}"
case "$REPORT_REPO" in
    '') [ -z "$REPORT_SHA" ] || { echo "::error::report_sha without report_repo"; exit 1; } ;;
    Citadel-Protocol|citadel-agent|intersession-layer-messaging) hex40 "$REPORT_SHA" || { echo "::error::report_sha must be 40 hex, not '$REPORT_SHA'"; exit 1; } ;;
    *) echo "::error::report_repo '$REPORT_REPO' is not Citadel-Protocol, citadel-agent or intersession-layer-messaging"; exit 1 ;;
esac
{
    echo "sdk=$SDK_REF"; echo "ilm=$ILM_REF"; echo "agent=$AGENT_REF"
    echo "report_repo=$REPORT_REPO"; echo "report_sha=$REPORT_SHA"
} >> "$GITHUB_OUTPUT"
echo "SDK $SDK_REF, ILM $ILM_REF, agent $AGENT_REF; reporting to ${REPORT_REPO:-nobody} ${REPORT_SHA}" | tee -a "${GITHUB_STEP_SUMMARY:-/dev/null}"
