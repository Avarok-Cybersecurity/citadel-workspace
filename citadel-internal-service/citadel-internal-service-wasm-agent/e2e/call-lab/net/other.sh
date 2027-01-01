#!/usr/bin/env bash
# Machine a gets, or loses, an interface that has nothing to do with the call, as when a container's
# bridge or a second adapter appears: an address, and no route anyone uses.
# Usage (root): other.sh up|down
set -euo pipefail
cd "$(dirname "$0")"
# shellcheck source=plan.env
. ./plan.env
case "${1:?up or down}" in
    up)
        ip -n "$NS_A" link add other type dummy
        ip -n "$NS_A" addr add "$LAN_OTHER.10/24" dev other
        ip -n "$NS_A" link set other up
        ;;
    down) ip -n "$NS_A" link del other ;;
    *) echo "other: $1 is neither up nor down" >&2; exit 2 ;;
esac
