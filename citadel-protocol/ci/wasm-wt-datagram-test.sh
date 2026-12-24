#!/usr/bin/env bash
# The browser WebTransport datagram probe (citadel_sdk's wasm_wt_datagram_probe) in real engines,
# against a native wasm_test_server: the page pins the server's per-run certificate by the hash
# the server prints, which the test reads at build time, so no browser flag is needed.
#
# Usage: ci/wasm-wt-datagram-test.sh <package.json whose node_modules hold Playwright> <engine>...
# Run from the repository root. wasm-bindgen-test-runner must be of Cargo.lock's wasm-bindgen
# version.
set -euo pipefail
playwright=$1
shift
[ "$#" -gt 0 ] || { echo "name at least one engine" >&2; exit 2; }
cargo build --locked --example wasm_test_server --features localhost-testing --release 2>&1

out="$(mktemp)"
artifacts="$(mktemp)"
./target/release/examples/wasm_test_server >"$out" &
server=$!
cleanup() { kill "$server" 2>/dev/null || true; rm -f "$out" "$artifacts"; }
trap cleanup EXIT

for _ in $(seq 1 50); do
  grep -q wt_cert_sha256_hex "$out" && break
  kill -0 "$server" 2>/dev/null || { echo "ERROR: the server failed to start" >&2; exit 1; }
  sleep 0.2
done
hash="$(sed -n 's/.*"wt_cert_sha256_hex": "\([0-9a-f]*\)".*/\1/p' "$out")"
[ "${#hash}" -eq 64 ] || { echo "ERROR: the server printed no certificate hash" >&2; exit 1; }

CITADEL_WT_CERT_SHA256_HEX="$hash" cargo test --locked -p citadel_sdk \
    --target wasm32-unknown-unknown --no-default-features --features localhost-testing \
    --test wasm_wt_datagram_probe \
    --no-run --message-format=json >"$artifacts"
wasm="$(python3 ci/wasm-test-executables.py "$artifacts" wasm_wt_datagram_probe)"
PLAYWRIGHT_FROM="$playwright" TEST_PORT=28772 node citadel_user/tests/browser/run.mjs "$wasm" "$@"
