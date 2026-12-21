#!/usr/bin/env bash
# A lab node on a LAN: its only way out is its router (ROUTER), then the lab node itself.
set -euo pipefail
: "${ROUTER:?}"
ip route replace default via "$ROUTER"
echo "behind: default via $ROUTER"
exec nat_lab
