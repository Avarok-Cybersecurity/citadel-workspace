#!/usr/bin/env bash
# The second of the three ways the proof environment ends (names.mjs LIMIT_HOURS): this machine asks
# for the delete, 20 hours after the create, whatever else happened. First is the operator's own
# delete after the night; last is the workflow's schedule, which GitHub may start hours late.
#
#   ./deadline.sh start <dir>    right after `create`; <dir> (outside the repository) keeps its pid, its
#                                time and its log. A reboot ends the wait: `start` again with the same
#                                <dir> goes on to the same time
#   ./deadline.sh cancel <dir>   after the delete said PROVED GONE; refused while the tracking issue is open
set -euo pipefail
fail() { echo "deadline: $*" >&2; exit 1; }
MODE="${1:-}" DIR="${2:-}"
[ $# = 2 ] && [ -d "$DIR" ] || fail "usage: deadline.sh start|cancel <dir>"
SELF="$(cd "$(dirname "$0")" && pwd -P)/deadline.sh"
DIR="$(cd "$DIR" && pwd -P)"
cd "$(dirname "$0")"
HOURS=20
# A process id is used again after a reboot: only this script, waiting for this directory, counts.
running() { [ -s "$DIR/deadline.pid" ] && [[ "$(ps -ww -o command= -p "$(cat "$DIR/deadline.pid")" 2>/dev/null)" == *"$SELF wait $DIR" ]]; }
# The tracking issue (issue.mjs) says which environment this deadline is for. An answer that cannot
# be had is a failure, never "none" and never "closed".
open_issue() {
  gh issue list --app github-actions --state open --limit 200 --json number,title \
    --jq 'map(select(.title == "The VPN proof environment is up"))[0].number // empty'
}
state_of() { gh issue view "$1" --json state --jq .state; }
number() { local n; n="$(cat "$DIR/$1" 2>/dev/null)" && [[ "$n" =~ ^[0-9]+$ ]] || fail "$DIR/$1 does not hold a number"; echo "$n"; }

case "$MODE" in
  start)
    ! running || fail "already waiting, as $(cat "$DIR/deadline.pid")"
    issue="$(open_issue)" || fail "GitHub does not answer"
    [ -n "$issue" ] || fail "no environment is up: the tracking issue is not open (just made? try again in a minute)"
    # The kept time is this environment's only if the issue is: another one starts its own 20 hours.
    if [ "$(cat "$DIR/deadline.issue" 2>/dev/null)" = "$issue" ]; then at="$(number deadline.at)"; else at="$(($(date +%s) + HOURS * 3600))"; fi
    echo "$at" > "$DIR/deadline.at"
    echo "$issue" > "$DIR/deadline.issue"
    nohup "$SELF" wait "$DIR" >> "$DIR/deadline.log" 2>&1 &
    echo $! > "$DIR/deadline.pid"
    echo "the delete for issue #$issue is asked for in $(((at - $(date +%s)) / 60)) minutes, by $(cat "$DIR/deadline.pid"); keep this machine on, and start this again after a reboot"
    ;;
  wait)
    at="$(number deadline.at)"
    issue="$(number deadline.issue)"
    # By the clock, a minute at a time: one long sleep would stop while the machine is asleep.
    while [ "$(date +%s)" -lt "$at" ]; do sleep 60; done
    until state="$(state_of "$issue")"; do sleep 60; done
    [ "$state" = OPEN ] || { echo "issue #$issue is $state: its environment is gone, and nothing is asked for"; exit 0; }
    until gh workflow run vpn-proof-env.yml --ref feat/vpn -f action=delete -f send=true; do sleep 60; done
    echo "asked for the delete at $(date -u +%FT%TZ)"
    ;;
  cancel)
    issue="$(number deadline.issue)"
    state="$(state_of "$issue")" || fail "GitHub does not answer: not cancelled"
    [ "$state" = CLOSED ] || fail "issue #$issue is still open: not proved gone, not cancelled"
    if running; then kill "$(cat "$DIR/deadline.pid")"; fi
    rm -f "$DIR/deadline.pid" "$DIR/deadline.at" "$DIR/deadline.issue"
    echo "cancelled: the environment of issue #$issue is proved gone"
    ;;
  *) fail "start or cancel, not $MODE" ;;
esac
