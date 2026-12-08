#!/usr/bin/env bash
# stack-check.yml's verdict, for the lower repository's commit status:
#   error    a job of the stack check itself failed (RESULTS: name=needs.<job>.result pairs)
#   failure  the check ran and the stack failed it (FAILED: the jobs' `failed` outputs, joined)
#   success  neither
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
