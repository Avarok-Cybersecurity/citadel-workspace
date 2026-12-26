# shellcheck shell=bash
# The WASM pkg's build and stamp, sourced by sync-wasm-clients.sh and by
# scripts/regenerate-committed-pkg.sh so both produce and stamp it the same way.
# Needs WORKSPACE_ROOT and INTERNAL_SERVICE_ROOT set by the caller.

# wasm-pack, then the name stripper, in the crate's own pkg/.
#
# Source paths are mapped (scripts/lib/remap-paths.mjs): unmapped, the binary
# carries the building machine's home directory, which every user's console
# printed, and check-no-home-paths-shipped refuses it. Mapped here, in the one
# build both sync-wasm-clients.sh and the pinned CI recipe
# (regenerate-committed-pkg.sh) run, so the committed pkg and a developer's
# sync are built the same way. Assigned before use, so a failure stops the build.
#
# $1 is wasm-pack's --mode, required: `no-install` for the pinned recipe, which must use the
# wasm-bindgen release install-wasm-toolchain.sh put on PATH and never fetch or compile one
# (a cargo-installed CLI writes different bytes); `normal` for a developer's sync.
build_wasm_pkg() {
    local mode="${1:?build_wasm_pkg needs a wasm-pack --mode (no-install or normal)}"
    local crate="$INTERNAL_SERVICE_ROOT/citadel-internal-service-wasm-client"
    local remap
    remap="$(node "$WORKSPACE_ROOT/scripts/remap-path-env.mjs" --toolchain-dir "$crate" wasm32-unknown-unknown)" || return 1
    rm -rf "$crate/pkg"
    (cd "$crate" && export "$remap" && wasm-pack build --mode "$mode" --target web --out-dir pkg) || return 1
    [ -d "$crate/pkg" ] || { echo "ERROR: wasm-pack created no pkg directory" >&2; return 1; }
    node "$WORKSPACE_ROOT/scripts/strip-wasm-names.mjs" "$crate/pkg/citadel_internal_service_wasm_client_bg.wasm"  # 40% of the binary is names
}

# Where sync-wasm-clients.sh takes the package from: WASM_PKG_SOURCE, required, no default.
#   build      compile this checkout's source: a developer's stack (.env.example)
#   committed  the committed package, the one the live site serves: CI and the published image
# A CI that compiled its own tested a package no user of the live site ran.
require_wasm_pkg_source() {
    case "${WASM_PKG_SOURCE:-}" in
        build|committed) ;;
        *)
            echo "ERROR: WASM_PKG_SOURCE is '${WASM_PKG_SOURCE:-}'; set it to 'build' (compile this checkout's source) or 'committed' (use citadel-workspace-client-ts/pkg as it is)." >&2
            echo "For a local stack, add WASM_PKG_SOURCE=build to .env (see .env.example)." >&2
            return 1 ;;
    esac
}

# Leaves the package in the crate's own pkg/, from the source the caller stated.
provide_wasm_pkg() {
    require_wasm_pkg_source || return 1
    if [ "$WASM_PKG_SOURCE" = build ]; then build_wasm_pkg normal; return; fi
    local committed="$WORKSPACE_ROOT/citadel-workspace-client-ts/pkg"
    local pkg="$INTERNAL_SERVICE_ROOT/citadel-internal-service-wasm-client/pkg"
    local content
    content="$(node "$WORKSPACE_ROOT/scripts/lib/pkg-content-hash.mjs" "$committed")" || return 1
    if ! grep -qxF "$content" "$committed/.wasm-source-tree"; then
        echo "ERROR: $committed is not the package its stamp names; restore it from git" >&2
        return 1
    fi
    rm -rf "$pkg"
    mkdir -p "$pkg"
    cp "$committed"/*.wasm "$committed"/*.js "$committed"/*.d.ts "$pkg/"
}

# The ids of every path a list names, in its order: $1 is scripts/wasm-source-trees.txt or
# scripts/agent-source-trees.txt. The staleness gates read the same files, so writer and checker
# cannot disagree about what counts as source.
source_stamp() {
    local list="$1" path
    while IFS= read -r path; do
        # The build reads the working tree; the stamp names HEAD. Refuse to name a
        # HEAD the working tree does not match, or a dirty build gets a clean stamp.
        if [ -n "$(git -C "$INTERNAL_SERVICE_ROOT" status --porcelain -- "$path" 2>/dev/null)" ]; then
            echo "ERROR: $path has uncommitted changes (from citadel-internal-service); commit them before stamping" >&2
            return 1
        fi
    done < <(grep -v -e '^[[:space:]]*#' -e '^[[:space:]]*$' "$list")
    # The ids the staleness gates compute, by the same code: each tree less what reaches no binary
    # (scripts/lib/in-no-agent.mjs). With nothing uncommitted, as checked above, they are HEAD's.
    node "$WORKSPACE_ROOT/scripts/lib/source-tree-ids.mjs" "$list"
}

# Stamp the TRACKED copy, the one check-wasm-matches-its-source reads. Two
# lines: the source the binary was built from, then the content hash of the pkg
# beside it (scripts/lib/pkg-content-hash.mjs, which the gate also imports).
# Written to a temporary file outside pkg/ (pkg/ is what line two hashes) and
# moved into place only when both succeed, so a failure never leaves a
# truncated stamp that names nothing.
stamp_committed_pkg() {
    local pkg="$1"
    local tmp
    tmp="$(dirname "$pkg")/.wasm-source-tree.tmp"
    if source_stamp "$WORKSPACE_ROOT/scripts/wasm-source-trees.txt" > "$tmp" \
        && node "$WORKSPACE_ROOT/scripts/lib/pkg-content-hash.mjs" "$pkg" >> "$tmp"; then
        mv "$tmp" "$pkg/.wasm-source-tree"
        echo "  Stamped $pkg/.wasm-source-tree"
    else
        rm -f "$tmp"
        echo "  WARNING: could not stamp $pkg; check-wasm-matches-its-source will fail" >&2
        return 1
    fi
}
