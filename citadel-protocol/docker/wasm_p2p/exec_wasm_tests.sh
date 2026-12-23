#!/usr/bin/env bash
set -e

# Wait for server to be ready on the WebSocket port
echo "Waiting for server on 127.0.0.1:25522..."
for i in $(seq 1 30); do
  if nc -z 127.0.0.1 25522 2>/dev/null; then
    echo "Server is ready!"
    break
  fi
  if [ "$i" -eq 30 ]; then
    echo "ERROR: Server not ready after 30 seconds"
    exit 1
  fi
  sleep 1
done

echo "Running WASM P2P integration tests in headless Chrome..."
cd /usr/src/app/citadel_sdk
wasm-pack test --headless --chrome --release \
  -- --locked --no-default-features --test wasm_p2p_connect

# Built with nat-lab: the warm standby opens only in the release the lab build claims.
# --nocapture: the test prints what each end's path did after the cut, pass or fail.
# The runner's own timeout (20 s by default) must outlast the test's bounds, which sum to about
# 270 s, so a stalled step fails on its own assertion rather than as an unnamed runner timeout.
echo "Running the WASM warm-standby test in headless Chrome..."
WASM_BINDGEN_TEST_TIMEOUT=300 wasm-pack test --headless --chrome --release \
  -- --locked --no-default-features --features nat-lab --test wasm_p2p_standby -- --nocapture
echo "WASM P2P integration tests passed!"
