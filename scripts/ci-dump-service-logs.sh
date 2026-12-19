#!/usr/bin/env bash
# The backend log dumps a test job prints, in one place: the Playwright job's steps, the
# integration batches' steps, and ci-integration-batch.sh (once per failing spec, before the next
# spec takes the stack down) all call this, so the filters below cannot drift apart.
#
#   ci-dump-service-logs.sh udp            the UDP negotiation timings (printed on green runs too:
#                                          backlog #56 asks how long a SUCCESSFUL negotiation takes)
#   ci-dump-service-logs.sh test-failure   what a failing test leaves behind in the server and agent
#   ci-dump-service-logs.sh full <dir>     every service's whole log, one file each, for the failure
#                                          artifact: the filtered dumps keep a tail, and the lines
#                                          that explain a stall are often older than it
#   ci-dump-service-logs.sh reattach       every reattach and resume refusal in the server and agent
#                                          (printed on green runs too: a spec that passes on its retry
#                                          exits zero, and the restore failure it hid was a refusal)
#   ci-dump-service-logs.sh teardown       channel setup and teardown lines (INFO, so the containers'
#                                          RUST_LOG=citadel=info must stay), at most 200 per service;
#                                          the integration batch keeps them for every spec, green or red
#
# `-t` on every dump, because without it `docker compose logs` prints no origin times and every
# line carries the timestamp of the DUMP (run 33356652733: 27 "Peer connection not found" lines that
# could have been a mid-test failure or teardown noise, with no way to tell which).
#
# The filters exist because a blind tail cannot show the P2P causal chain: run 33347976897
# (file-manager) needed the one line that separates "the bytes never arrived" from "they arrived and
# were not delivered" -- `[PeerChannelCreated] Received P2P message!` -- and ratchet_manager INFO
# spam had pushed it out of all 120 lines.
set -uo pipefail

udp() {
  docker compose logs -t internal-service 2>&1 \
    | grep -E "\[UDP-NEGOTIATION\]" | tail -40 || true
}

test_failure() {
  echo "=== server: membership and refusal decisions ==="
  docker compose logs -t server 2>&1 \
    | grep -E "first workspace member|awaits initialization|promoted to Admin|Refusing" \
    | tail -40 || true
  echo "=== server (tail, ratchet noise dropped) ==="
  docker compose logs -t server 2>&1 \
    | grep -vE "ratchet_manager\.rs|endpoint_crypto_container" | tail -120
  # Vite's own output: a vite.config.ts that threw at startup (#361) showed nowhere else.
  echo "=== ui (Vite) ==="
  docker compose logs -t ui 2>&1 | tail -80
  echo "=== internal-service: P2P send/receive chain ==="
  docker compose logs -t internal-service 2>&1 \
    | grep -E "\[P2P-[A-Z-]+\]|\[Peer[A-Za-z]+\]|\[PostRegister\]|\[UDP-NEGOTIATION\]|Refusing |Auto-accepted inbound REVFS|Failed to auto-accept" \
    | tail -80 || true
  echo "=== internal-service: warnings and errors ==="
  docker compose logs -t internal-service 2>&1 \
    | grep -E "WARN|ERROR" | grep -vE "ratchet_manager\.rs" | tail -60 || true
  echo "=== internal-service (tail, ratchet noise dropped) ==="
  docker compose logs -t internal-service 2>&1 \
    | grep -vE "ratchet_manager\.rs|endpoint_crypto_container" | tail -120
  reattach
}

reattach() {
  local svc
  for svc in server internal-service; do
    echo "=== $svc: reattach and resume refusals ==="
    docker compose logs -t "$svc" 2>&1 \
      | grep -E "SchemeMismatch|TheftSuspected|ResumeTheftSuspected|UnknownEpoch|GraceExpired|refused|reattach|Resume of" \
      | tail -120 || true
  done
}

teardown() {
  local svc
  for svc in internal-service server; do
    echo "=== $svc: channel setup and teardown ==="
    docker compose logs -t "$svc" 2>&1 \
      | grep -E "read stream ended|Dual-connect|Refusing an accept|Simultaneous|Unable to proxy|SHUTDOWN TRIGGER|overwrote one in the process|PeerConnectFailure|routes end|marking virtual connection inactive|forged" \
      | tail -200 || true
  done
}

full() { # <dir>
  local dir="$1" svc
  mkdir -p "$dir"
  for svc in internal-service server ui; do
    docker compose logs -t "$svc" > "$dir/$svc.log" 2>&1 || true
  done
}

case "${1:-}" in
  udp) udp ;;
  test-failure) test_failure ;;
  reattach) reattach ;;
  teardown) teardown ;;
  full) [ $# -eq 2 ] && [ -n "$2" ] || { echo "::error::usage: ci-dump-service-logs.sh full <dir>" >&2; exit 2; }; full "$2" ;;
  *) echo "::error::usage: ci-dump-service-logs.sh udp | test-failure | reattach | teardown | full <dir>" >&2; exit 2 ;;
esac
