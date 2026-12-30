#!/usr/bin/env bash
# Machine a falls asleep, or wakes on the network it slept on: its line is cut and every program on
# it stands still. A real computer's monotonic clock may stand still too, which this cannot do: here
# a program finds on waking that its timers ran out.
# Usage (root): sleep.sh sleeps|wakes
set -euo pipefail
cd "$(dirname "$0")"
# shellcheck source=plan.env
. ./plan.env
all() { ip netns pids "$NS_A" | xargs --no-run-if-empty kill "$1"; }
case "${1:?sleeps or wakes}" in
    sleeps)
        all -STOP
        ip -n "$NS_A" link set home down
        ;;
    wakes)
        ip -n "$NS_A" link set home up
        ip -n "$NS_A" route replace default via "$LAN_HOME_A.1" dev home
        all -CONT
        ;;
    *) echo "sleep: $1 is neither sleeps nor wakes" >&2; exit 2 ;;
esac
