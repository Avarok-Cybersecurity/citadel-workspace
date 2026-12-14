# shellcheck shell=bash
# The in-page agent's WASM pkg: built, name-stripped and stamped the way wasm-pkg.sh does the
# client's, by the same pinned recipe (scripts/wasm-toolchain.env). Sourced by
# scripts/regenerate-committed-pkg.sh. Needs WORKSPACE_ROOT and INTERNAL_SERVICE_ROOT set.
#
# The agent in a phone's page is the whole agent -- the service, its handlers, the connector, the
# SDK -- so its stamp names the whole citadel-internal-service tree and the SDK crates it compiles
# (scripts/agent-source-trees.txt), and a change to either asks for a rebuild. source_stamp is
# wasm-pkg.sh's, which the caller sources first.

AGENT_CRATE_DIR=citadel-internal-service-wasm-agent
AGENT_PKG_FILES=(
    citadel_internal_service_wasm_agent.js
    citadel_internal_service_wasm_agent.d.ts
    citadel_internal_service_wasm_agent_bg.wasm
    citadel_internal_service_wasm_agent_bg.wasm.d.ts
)

# $1 is wasm-pack's --mode, required, as for build_wasm_pkg (wasm-pkg.sh says why).
build_agent_wasm_pkg() {
    local mode="${1:?build_agent_wasm_pkg needs a wasm-pack --mode (no-install or normal)}"
    local crate="$INTERNAL_SERVICE_ROOT/$AGENT_CRATE_DIR"
    local remap
    remap="$(node "$WORKSPACE_ROOT/scripts/remap-path-env.mjs" --toolchain-dir "$crate" wasm32-unknown-unknown)" || return 1
    rm -rf "$crate/pkg"
    (cd "$crate" && export "$remap" && wasm-pack build --mode "$mode" --target web --release --out-dir pkg) || return 1
    [ -d "$crate/pkg" ] || { echo "ERROR: wasm-pack created no agent pkg directory" >&2; return 1; }
    node "$WORKSPACE_ROOT/scripts/strip-wasm-names.mjs" "$crate/pkg/citadel_internal_service_wasm_agent_bg.wasm"
}

# Copies the built pkg into <dest> (the tracked agent-pkg/) and stamps it: source, then bytes.
commit_agent_pkg() {
    local dest="$1" file tmp
    mkdir -p "$dest"
    for file in "${AGENT_PKG_FILES[@]}"; do
        cp "$INTERNAL_SERVICE_ROOT/$AGENT_CRATE_DIR/pkg/$file" "$dest/$file" || return 1
    done
    tmp="$(dirname "$dest")/.agent-wasm-source-tree.tmp"
    if source_stamp "$WORKSPACE_ROOT/scripts/agent-source-trees.txt" > "$tmp" \
        && node "$WORKSPACE_ROOT/scripts/lib/pkg-content-hash.mjs" "$dest" >> "$tmp"; then
        mv "$tmp" "$dest/.wasm-source-tree"
        echo "  Stamped $dest/.wasm-source-tree"
    else
        rm -f "$tmp"
        echo "  ERROR: could not stamp $dest" >&2
        return 1
    fi
}
