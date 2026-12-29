#!/usr/bin/env bash
# The second of the three ways the proof environment ends (names.mjs LIMIT_HOURS): this machine asks
# for the delete, 20 hours after the create. First is the operator's own delete after the night;
# last is the workflow's schedule, which GitHub may start hours late, and which covers this one.
#
#   ./deadline.sh start <dir> <gh>    right after `create`, in a terminal of its own, kept open: it
#                                     waits there, and ENDS, asking for nothing, once whatever
#                                     started it is gone. The same command again goes on to the same
#                                     time. <dir> (outside the repository) keeps the time and a log
#   ./deadline.sh cancel <dir> <gh>   after the delete said PROVED GONE; refused while the tracking
#                                     issue is open
#
# <gh> is the GitHub command's full path. It is never looked for: a test's stand-in that is gone
# must not turn into the real one, which could ask for a real delete (2026-12-25).
set -euo pipefail
fail() { echo "deadline: $*" >&2; exit 1; }
MODE="${1:-}" DIR="${2:-}" GH="${3:-}"
[ $# = 3 ] && [ -d "$DIR" ] || fail "usage: deadline.sh start|cancel <dir> <full path of gh>"
has_gh() { [[ "$GH" = /* ]] && [ -f "$GH" ] && [ -x "$GH" ]; }
has_gh || fail "$GH is not the full path of a program"
SELF="$(cd "$(dirname "$0")" && pwd -P)/deadline.sh"
DIR="$(cd "$DIR" && pwd -P)"
cd "$(dirname "$0")"
HOURS=20
LOOK_EVERY=5
# A process id is used again after a reboot: only this script, waiting for this directory, counts.
running() { [ -s "$DIR/deadline.pid" ] && [[ "$(ps -ww -o command= -p "$(cat "$DIR/deadline.pid")" 2>/dev/null)" == *"$SELF wait $DIR "* ]]; }
# "<number> <id>" of the open tracking issue (issue.mjs), or nothing. The id is GitHub's own, of
# that one issue among all repositories' and so of that one environment. An answer that cannot be
# had is a failure, never "none".
open_issue() {
  "$GH" issue list --app github-actions --state open --limit 200 --json number,id,title \
    --jq 'map(select(.title == "The VPN proof environment is up"))[0] // empty | "\(.number) \(.id)"'
}
kept() { local n; n="$(cat "$DIR/$1" 2>/dev/null)" && [[ "$n" =~ ^$2$ ]] || fail "$DIR/$1 does not hold $3"; echo "$n"; }
kept_at() { kept deadline.at '[0-9]+' "a time"; }
kept_issue() { kept deadline.issue '[0-9]+ [A-Za-z0-9_=-]+' "an issue's number and id"; }
parent() { ps -o ppid= -p $$ | tr -d ' '; }
note() { if [ -d "$DIR" ]; then echo "$(date -u +%FT%TZ) $*" >> "$DIR/deadline.log"; fi; echo "$*" || true; }

case "$MODE" in
  start)
    ! running || fail "already waiting, as $(cat "$DIR/deadline.pid")"
    [ "$(parent)" != 1 ] || fail "nothing that started this is still there: run it in a terminal that stays open"
    issue="$(open_issue)" || fail "GitHub does not answer"
    [ -n "$issue" ] || fail "no environment is up: the tracking issue is not open (just made? try again in a minute)"
    # The kept time is this environment's only if the issue is: another one starts its own 20 hours.
    if [ "$(cat "$DIR/deadline.issue" 2>/dev/null)" = "$issue" ]; then at="$(kept_at)"; else at="$(($(date +%s) + HOURS * 3600))"; fi
    echo "$at" > "$DIR/deadline.at"
    echo "$issue" > "$DIR/deadline.issue"
    kept_issue > /dev/null
    echo $$ > "$DIR/deadline.pid"
    exec "$SELF" wait "$DIR" "$GH"
    ;;
  wait)
    at="$(kept_at)"
    issue="$(kept_issue)"
    started_by="$(parent)"
    note "the delete for issue #${issue% *} is asked for in $(((at - $(date +%s)) / 60)) minutes, by $$. Keep this terminal open and this machine on: if either ends, nothing is asked for until the same command is run again"
    while :; do
      # Any of these gone, and this is a process nobody is running any more.
      [ "$(parent)" = "$started_by" ] || { note "what started this is gone: ended, and nothing is asked for"; exit 1; }
      [ "$(cat "$DIR/deadline.pid" 2>/dev/null)" = $$ ] || { note "$DIR no longer names this process: ended, and nothing is asked for"; exit 1; }
      has_gh || { note "$GH is gone: ended, and nothing is asked for"; exit 1; }
      # By the clock, a little at a time: one long sleep would stop while the machine is asleep.
      if [ "$(date +%s)" -ge "$at" ] && open="$(open_issue)"; then
        [ "$open" = "$issue" ] || { note "issue #${issue% *} is not the open one (${open:-none is}): its environment is gone, and nothing is asked for"; exit 0; }
        if "$GH" workflow run vpn-proof-env.yml --ref feat/vpn -f action=delete -f send=true; then
          note "asked for the delete"
          exit 0
        fi
      fi
      sleep "$LOOK_EVERY"
    done
    ;;
  cancel)
    issue="$(kept_issue)"
    now="$("$GH" issue view "${issue% *}" --json state,id --jq '"\(.state) \(.id)"')" || fail "GitHub does not answer: not cancelled"
    [ "$now" = "CLOSED ${issue#* }" ] || fail "issue #${issue% *} is $now: not proved gone, not cancelled"
    if running; then kill "$(cat "$DIR/deadline.pid")"; fi
    rm -f "$DIR/deadline.pid" "$DIR/deadline.at" "$DIR/deadline.issue"
    echo "cancelled: the environment of issue #${issue% *} is proved gone"
    ;;
  *) fail "start or cancel, not $MODE" ;;
esac
