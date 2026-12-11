#!/usr/bin/env bash
# Move this checkout onto an SDK commit no pull request here has pinned yet, as that PR would:
# every SDK pin, the agent's and ILM's included, at SDK_REF (scripts/stack-check-pin-sdk.mjs),
# committed LOCALLY, so gates that read HEAD judge the stack, not a dirty tree.
# Nothing is pushed. stack-check.yml runs this on a fresh CI checkout; it refuses anywhere else.
#
# Usage: STACK_CHECK_THROWAWAY=1 SDK_REF=<40 hex> scripts/stack-check-tree.sh
# Writes base=<the commit before the move> to $GITHUB_OUTPUT when that is set.
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

if [ "${STACK_CHECK_THROWAWAY:-}" != "1" ]; then
    echo "stack-check-tree: this commits into the checkout; set STACK_CHECK_THROWAWAY=1 only on a throwaway clone." >&2
    exit 2
fi
if ! grep -Eq '^[0-9a-f]{40}$' <<<"${SDK_REF:-}"; then
    echo "stack-check-tree: SDK_REF must be a full 40-character lowercase commit id, not '${SDK_REF:-}'." >&2
    exit 2
fi

base=$(git -C "$ROOT" rev-parse HEAD)
echo "Moving $base onto SDK $SDK_REF."
if [ -n "${GITHUB_OUTPUT:-}" ]; then echo "base=$base" >> "$GITHUB_OUTPUT"; fi

node "$ROOT/scripts/stack-check-pin-sdk.mjs" "$SDK_REF"

if [ -n "$(git -C "$ROOT" status --porcelain --untracked-files=no)" ]; then
    git -C "$ROOT" -c user.name=stack-check -c user.email=stack-check@invalid -c commit.gpgsign=false \
        commit --quiet --all --message "stack check: SDK $SDK_REF"
    echo "  committed locally: $(git -C "$ROOT" rev-parse HEAD)"
fi
