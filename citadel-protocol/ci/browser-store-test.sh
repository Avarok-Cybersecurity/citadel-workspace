#!/usr/bin/env bash
# The browser file stores (OPFS and IndexedDB) in real browsers, in a dedicated Worker as the
# in-page agent runs them: the cases the native filesystem store passes, and the browser's own.
# Then, on a page, a browser volunteer forwarding a tunnel over two real WebRTC connections
# (citadel_sdk's wasm_volunteer_forwarder, built with the localhost-testing surface it drives).
#
# Usage: ci/browser-store-test.sh <package.json whose node_modules hold Playwright> <engine>...
# Run from the repository root. wasm-bindgen-test-runner must be of Cargo.lock's wasm-bindgen
# version.
set -euo pipefail
playwright=$1
shift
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
surface_check="$(git rev-parse --show-toplevel)/scripts/check-wasm-ships-no-test-surface.mjs"
found="$(node "$surface_check" "$forwarder" 2>&1)" && status=0 || status=$?
case "$status:$found" in
    1:*"holds a test surface"*) ;;
    *) echo "ERROR: $surface_check did not find the surface in $forwarder ($status): $found" >&2; exit 1 ;;
esac
executables="$stores"$'\n'"$forwarder"
# Every suite in every engine, whichever fails.
failed=0
while read -r wasm; do
    # This one is about a browser with no room left, so it is given eight megabytes in all: room
    # for the account stores (Chromium holds a megabyte for each open OPFS slot), and little more.
    case $wasm in *browser_full_store*) export QUOTA_BYTES=8000000 ;; *) unset QUOTA_BYTES ;; esac
    PLAYWRIGHT_FROM="$playwright" TEST_PORT=28771 \
        node citadel_user/tests/browser/run.mjs "$wasm" "$@" || failed=1
done <<<"$executables"
exit "$failed"
