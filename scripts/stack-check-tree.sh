#!/usr/bin/env bash
# Move this checkout of the parent onto a stack no parent PR has pinned yet, as that PR would:
# the agent submodule at AGENT_REF, ILM inside it at ILM_REF, every SDK pin at SDK_REF
# (scripts/stack-check-pin-sdk.mjs), and each repository's change committed LOCALLY, so gates
# that read HEAD or ask whether submodule work is committed judge the stack, not a dirty tree.
# Nothing is pushed. stack-check.yml runs this on a fresh CI checkout; it refuses anywhere else.
#
# Usage: STACK_CHECK_THROWAWAY=1 SDK_REF=<40 hex> ILM_REF=<40 hex> AGENT_REF=<40 hex> \
#          scripts/stack-check-tree.sh
# Writes agent_base=<the agent commit the parent pinned> to $GITHUB_OUTPUT when that is set.
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
AGENT="$ROOT/citadel-internal-service"
ILM="$AGENT/intersession-layer-messaging"

if [ "${STACK_CHECK_THROWAWAY:-}" != "1" ]; then
    echo "stack-check-tree: this commits into the checkout and its submodules; set STACK_CHECK_THROWAWAY=1 only on a throwaway clone." >&2
    exit 2
fi
for name in SDK_REF ILM_REF AGENT_REF; do
    value="${!name:-}"
    if ! printf '%s' "$value" | grep -Eq '^[0-9a-f]{40}$'; then
        echo "stack-check-tree: $name must be a full 40-character lowercase commit id, not '$value'." >&2
        exit 2
    fi
done

agent_base=$(git -C "$ROOT" rev-parse HEAD:citadel-internal-service)
echo "The parent pins agent $agent_base; moving to agent $AGENT_REF, ILM $ILM_REF, SDK $SDK_REF."
if [ -n "${GITHUB_OUTPUT:-}" ]; then echo "agent_base=$agent_base" >> "$GITHUB_OUTPUT"; fi

# --no-recurse-submodules: a fetch otherwise also fetches every ILM commit the new agent history
# names, and one no ILM ref still reaches is refused ("not our ref"), failing the move.
git -C "$AGENT" fetch --quiet --no-tags --no-recurse-submodules origin "$AGENT_REF"
git -C "$AGENT" checkout --quiet --detach "$AGENT_REF"
git -C "$AGENT" submodule update --quiet --init --recursive
git -C "$ILM" fetch --quiet --no-tags --no-recurse-submodules origin "$ILM_REF"
git -C "$ILM" checkout --quiet --detach "$ILM_REF"

node "$ROOT/scripts/stack-check-pin-sdk.mjs" "$SDK_REF"

# Each job builds this tree afresh, and the WASM stamp records ILM by its commit id: a wall-clock
# date gave the pkg job and the gates job different ids for the same content, so the stamp the
# pkg job wrote never matched what the gates job read. A fixed date makes the id a function of
# the content and the refs alone.
commit() {
    local repo="$1"
    if [ -n "$(git -C "$repo" status --porcelain --untracked-files=no)" ]; then
        GIT_AUTHOR_DATE='@0 +0000' GIT_COMMITTER_DATE='@0 +0000' git -C "$repo" -c user.name=stack-check -c user.email=stack-check@invalid -c commit.gpgsign=false \
            commit --quiet --all --message "stack check: agent $AGENT_REF, ILM $ILM_REF, SDK $SDK_REF"
        echo "  committed locally in ${repo#"$ROOT"/}: $(git -C "$repo" rev-parse HEAD)"
    fi
}
# Innermost first, so each parent's commit records the pointer its submodule's commit made.
commit "$ILM"
commit "$AGENT"
commit "$ROOT"
