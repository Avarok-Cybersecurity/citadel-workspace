#!/usr/bin/env bash
# Tells people that a scheduled check fails, and that it passes again, by one GitHub issue per check
# (.github/workflows/turn-check.yml). Needs GH_TOKEN with issues: write.
#
#   alert.sh failing "<title>" "<what failed>"
#   alert.sh passing "<title>" "<what passed>"
set -euo pipefail
[ $# -eq 3 ] || { echo 'usage: alert.sh failing|passing "<title>" "<text>"' >&2; exit 2; }
TITLE="$2"
OPEN="$(gh issue list --state open --limit 200 --json number,title --jq "map(select(.title == \"$TITLE\"))[0].number // empty")"
case "$1" in
  failing)
    if [ -n "$OPEN" ]; then gh issue comment "$OPEN" --body "$3"; else gh issue create --title "$TITLE" --assignee tbraun96 --body "$3"; fi ;;
  passing)
    if [ -n "$OPEN" ]; then gh issue close "$OPEN" --comment "$3"; fi ;;
  *) echo "alert.sh: failing or passing, not $1" >&2; exit 2 ;;
esac
