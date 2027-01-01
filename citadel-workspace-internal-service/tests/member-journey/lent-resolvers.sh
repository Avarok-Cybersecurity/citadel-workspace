#!/usr/bin/env bash
# The resolvers the agent names to whoever borrows a line, read where the agent has them: "9.9.9.9, 1.1.1.1".
set -euo pipefail
RULES="$(cd "$(dirname "$0")/../../.." && pwd)/citadel-internal-service/citadel-internal-service/src/kernel/vpn/lend/rules.rs"
FOUND="$(sed -n '/^const RESOLVERS/,/^];/s/.*Ipv4Addr::new(\([0-9, ]*\)).*/\1/p' "$RULES" | sed 's/, /./g' | paste -sd, - | sed 's/,/, /g')"
[ -n "$FOUND" ] || { echo "::error::no resolvers in $RULES" >&2; exit 1; }
echo "$FOUND"
