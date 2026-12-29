#!/usr/bin/env bash
# A browser on a hosted workspace's edge route signs in at once, then chats and streams
# (citadel_sdk's wasm_wt_edge_fallback), in real engines.
#
# The edge is this commit's deploy/wt-edge, post-quantum only, on loopback with a 10-day ECDSA
# certificate the page pins by hash; the server is the SDK's wasm_test_server. Nothing deployed is
# touched. Each engine runs alone, and the edge's log must then show what that engine did, two
# clients each:
#   chromium         refused for want of a shared key-exchange group (its WebTransport offers no
#                    post-quantum group), so its sessions went over the WebSocket: a fast "pass"
#                    from an edge never reached (a closed port, a wrong hash) fails here;
#   webkit, firefox  admitted (they offer the hybrid) and relayed to the workspace's WebSocket.
# An engine not named here is refused by this script, never given either expectation.
#
# Usage: scripts/test-wt-edge-browser-fallback.sh <package.json whose node_modules hold Playwright> <engine>...
# Run from the repository root. wasm-bindgen-test-runner must be of Cargo.lock's wasm-bindgen
# version.
set -euo pipefail
playwright=$1
shift
[ "$#" -gt 0 ] || { echo "name at least one engine" >&2; exit 2; }
for engine in "$@"; do
  case "$engine" in
    chromium | webkit | firefox) ;;
    *) echo "no expectation for engine $engine: name chromium, webkit or firefox" >&2; exit 2 ;;
  esac
done
root="$PWD"
edge_port=25534

cargo build --locked --manifest-path deploy/wt-edge/Cargo.toml --bin citadel-wt-edge 2>&1
(cd citadel-protocol && cargo build --locked --example wasm_test_server --features localhost-testing --release 2>&1)

work="$(mktemp -d)"
cleanup() {
  local status=$?
  if [ "$status" -ne 0 ]; then tail -n 60 "$work/edge.log" "$work/server.log" >&2 || true; fi
  for pid in ${server:-} ${edge:-}; do kill "$pid" 2>/dev/null || true; done
  rm -rf "$work"
}
trap cleanup EXIT

# WebTransport's serverCertificateHashes takes ECDSA certificates valid for at most 14 days.
openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -nodes -days 10 \
  -subj "/CN=127.0.0.1" -addext "subjectAltName=IP:127.0.0.1" \
  -keyout "$work/key.pem" -out "$work/cert.pem" 2>/dev/null
hash="$(openssl x509 -in "$work/cert.pem" -outform der | openssl dgst -sha256 -hex | sed 's/.*= *//')"
[ "${#hash}" -eq 64 ] || { echo "ERROR: no certificate hash" >&2; exit 1; }
openssl rand -hex 32 >"$work/secret"

citadel-protocol/target/release/examples/wasm_test_server >"$work/server.log" 2>&1 &
server=$!
for _ in $(seq 1 50); do
  grep -q wt_cert_sha256_hex "$work/server.log" && break
  kill -0 "$server" 2>/dev/null || { echo "ERROR: the server failed to start" >&2; cat "$work/server.log" >&2; exit 1; }
  sleep 0.2
done
grep -q wt_cert_sha256_hex "$work/server.log" || { echo "ERROR: the server never came up" >&2; exit 1; }

RUST_LOG="info,citadel_wt_edge::edge=debug" \
EDGE_LISTEN="127.0.0.1:$edge_port" EDGE_STATUS_LISTEN="127.0.0.1:0" EDGE_HOST="127.0.0.1" EDGE_ID="edgetest" \
EDGE_UPSTREAM_TEMPLATE="ws://127.0.0.1:25522/{org}" EDGE_SECRET_FILE="$work/secret" \
EDGE_TLS_CERT_FILE="$work/cert.pem" EDGE_TLS_KEY_FILE="$work/key.pem" \
EDGE_PROBE_MAX_SECS=30 EDGE_MAX_PAIR_SESSIONS=4 EDGE_PAIR_WAIT_SECS=30 EDGE_PAIR_IDLE_SECS=120 \
EDGE_PAIR_MAX_LIFETIME_SECS=3600 EDGE_DATAGRAM_SEND_BUFFER_BYTES=65536 EDGE_MAX_SESSIONS=8 \
EDGE_MAX_SESSIONS_PER_IP=8 EDGE_BYTES_PER_SECOND=100000000 EDGE_BURST_BYTES=100000000 \
EDGE_IDLE_TIMEOUT_SECS=30 EDGE_UPSTREAM_CONNECT_TIMEOUT_SECS=5 EDGE_UPSTREAM_PING_SECS=10 \
  deploy/wt-edge/target/debug/citadel-wt-edge >"$work/edge.log" 2>&1 &
edge=$!
for _ in $(seq 1 50); do
  grep -q "relaying WebTransport on udp" "$work/edge.log" && break
  kill -0 "$edge" 2>/dev/null || { echo "ERROR: the edge failed to start" >&2; cat "$work/edge.log" >&2; exit 1; }
  sleep 0.2
done
grep -q "relaying WebTransport on udp" "$work/edge.log" || { echo "ERROR: the edge never came up" >&2; exit 1; }

cd citadel-protocol
CITADEL_WT_EDGE_URL="https://127.0.0.1:$edge_port/t/acme" CITADEL_WT_EDGE_CERT_SHA256_HEX="$hash" \
  cargo test --locked -p citadel_sdk --target wasm32-unknown-unknown --no-default-features \
    --features localhost-testing --test wasm_wt_edge_fallback \
    --no-run --message-format=json >"$work/artifacts.json"
wasm="$(python3 ci/wasm-test-executables.py "$work/artifacts.json" wasm_wt_edge_fallback)"
cd "$root"

# Lines of the edge's log matching $1, waited for until there are at least $2 (a session's end is
# logged as the edge sees it close, just after the page's test returns).
seen() {
  local count
  for _ in $(seq 1 50); do
    count="$(grep -cE "$1" "$work/edge.log" || true)"
    [ "$count" -ge "$2" ] && break
    sleep 0.2
  done
  echo "$count"
}
refused="peer is incompatible: NoKxGroupsInCommon"
relayed="session ended: Ok\((ClientClosed|UpstreamClosed)\)"
for engine in "$@"; do
  before_refused="$(seen "$refused" 0)"
  before_relayed="$(seen "$relayed" 0)"
  (cd citadel-protocol && PLAYWRIGHT_FROM="$playwright" TEST_PORT=28773 node citadel_user/tests/browser/run.mjs "$wasm" "$engine")
  case "$engine" in
    chromium) want="$refused" other="$relayed" before="$before_refused" before_other="$before_relayed" ;;
    *) want="$relayed" other="$refused" before="$before_relayed" before_other="$before_refused" ;;
  esac
  got=$(( $(seen "$want" $((before + 2))) - before ))
  stray=$(( $(seen "$other" 0) - before_other ))
  if [ "$got" -ne 2 ] || [ "$stray" -ne 0 ]; then
    echo "ERROR: $engine: the edge's log shows $got of 2 sessions as /$want/ and $stray as /$other/" >&2
    tail -40 "$work/edge.log" >&2
    exit 1
  fi
  echo "$engine: both clients' sessions matched /$want/ at the edge, and both signed in, chatted and streamed"
done
