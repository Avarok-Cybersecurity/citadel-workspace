#!/usr/bin/env bash
# stack-check.yml's verdict, for the lower repository's commit status:
#   error    a job of the stack check itself failed (RESULTS: name=needs.<job>.result pairs)
#   failure  the check ran and the stack failed it (FAILED: the jobs' `failed` outputs, joined)
#   success  neither
# MOVES (optional): crates the SDK's lockfile refresh moved, one per line, each printed as a warning.
# NOTES (optional): what the PR that moves the pin must also do (stack-check.mjs builds), likewise.
# The run itself goes red only for error (.github/actions/stack-judged says why). Writes state and
# description to $GITHUB_OUTPUT.
set -euo pipefail
read -ra job_results <<< "${RESULTS:?RESULTS: name=result pairs}"
broken=$(printf '%s\n' "${job_results[@]}" | grep -v '=success$' | cut -d= -f1 | paste -sd, - || true)
failed=$(tr ',' '\n' <<< "${FAILED?FAILED: the jobs failed outputs, joined}" | grep -v '^$' | sort -u | paste -sd, - || true)
if [ -n "$broken" ]; then state=error; description="the stack check itself failed: $broken"
elif [ -n "$failed" ]; then state=failure; description="failed: $failed"
else state=success; description="pkg, gates and builds passed"; fi
{ echo "state=$state"; echo "description=$description"; } >> "$GITHUB_OUTPUT"
echo "### Verdict: $state ($description)" | tee -a "${GITHUB_STEP_SUMMARY:-/dev/null}"
# Crates a new SDK moved in the lockfiles: not a failure (the parent PR moving the pin carries the
# same moves), but every one printed, so the move is seen before that PR is opened.
if [ -n "${MOVES:-}" ]; then
    echo "#### Crates that move with this SDK" >> "${GITHUB_STEP_SUMMARY:-/dev/null}"
    while IFS= read -r move; do
        [ -n "$move" ] || continue
        echo "::warning title=moves with the SDK::$move"
        echo "- $move" >> "${GITHUB_STEP_SUMMARY:-/dev/null}"
    done <<< "$MOVES"
fi
# Vendored bytes the moved stack rebuilds differently: the bump PR's own --check enforces them.
if [ -n "${NOTES:-}" ]; then
    echo "#### What the bump must also do" >> "${GITHUB_STEP_SUMMARY:-/dev/null}"
    while IFS= read -r note; do
        [ -n "$note" ] || continue
        echo "::warning title=the bump must::$note"
        echo "- $note" >> "${GITHUB_STEP_SUMMARY:-/dev/null}"
    done <<< "$NOTES"
fi
