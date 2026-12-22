#!/usr/bin/env bash
# The browser file stores (OPFS and IndexedDB) in real browsers, in a dedicated Worker as the
# in-page agent runs them: the cases the native filesystem store passes, and the browser's own.
# Then, on a page, a browser volunteer forwarding a tunnel over two real WebRTC connections
# (citadel_sdk's wasm_volunteer_forwarder, built with the localhost-testing surface it drives).
#
# Usage: FORWARDER_ENGINES="<engine>..." ci/browser-store-test.sh <package.json whose node_modules
#        hold Playwright> <engine>...
# The stores run in every <engine>; the forwarder in FORWARDER_ENGINES, which must be set (empty
# where no engine there can gather an ICE candidate, as on the macOS runner: see the workflow).
# Run from the repository root. wasm-bindgen-test-runner must be of Cargo.lock's wasm-bindgen
# version.
set -euo pipefail
playwright=$1
shift
read -ra forwarder_engines <<<"${FORWARDER_ENGINES?name the engines the forwarder runs in (may be empty)}"
[ "$#" -gt 0 ] || { echo "name at least one engine" >&2; exit 2; }
artifacts="$(mktemp)"
trap 'rm -f "$artifacts"' EXIT
# The executables of one package's named tests, built with the given features. Chained, since a
# command substitution's subshell drops `set -e`.
build() {
    local package=$1 features=$2
    shift 2
    local args=()
    for t in "$@"; do args+=(--test "$t"); done
    cargo test --locked -p "$package" --target wasm32-unknown-unknown --no-default-features \
        --features "$features" "${args[@]}" --no-run --message-format=json >"$artifacts" &&
        python3 ci/wasm-test-executables.py "$artifacts" "$@"
}
stores="$(build citadel_user browser-storage browser_store browser_received_objects \
    browser_full_store browser_account_store browser_account_deletion browser_dead_records)"
forwarder="$(build citadel_sdk localhost-testing wasm_volunteer_forwarder)"
# The shipped-binary check must find the surface in a build that holds it, or it is blind.
surface_check=ci/wasm-test-surface.mjs
found="$(node "$surface_check" "$forwarder" 2>&1)" && status=0 || status=$?
case "$status:$found" in
    1:*"holds a test surface"*) ;;
    *) echo "ERROR: $surface_check did not find the surface in $forwarder ($status): $found" >&2; exit 1 ;;
esac
# Every suite in every engine, whichever fails.
failed=()
run() {
    PLAYWRIGHT_FROM="$playwright" TEST_PORT=28771 node citadel_user/tests/browser/run.mjs "$@"
}
while read -r wasm; do
    # This one is about a browser with no room left, so it is given eight megabytes in all: room
    # for the account stores (Chromium holds a megabyte for each open OPFS slot), and little more.
    case $wasm in *browser_full_store*) export QUOTA_BYTES=8000000 ;; *) unset QUOTA_BYTES ;; esac
    run "$wasm" "$@" || failed+=("$(basename "$wasm")")
done <<<"$stores"
unset QUOTA_BYTES
if [ "${#forwarder_engines[@]}" -gt 0 ]; then
    run "$forwarder" "${forwarder_engines[@]}" || failed+=("$(basename "$forwarder")")
fi
[ "${#failed[@]}" -eq 0 ] || { echo "failed: ${failed[*]}" >&2; exit 1; }
