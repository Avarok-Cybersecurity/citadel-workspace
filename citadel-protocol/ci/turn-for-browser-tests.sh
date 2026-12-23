#!/usr/bin/env bash
# Starts a TURN server for the browser tests on this runner, and prints what the tests are built
# with to reach it, as KEY=value lines (for $GITHUB_ENV):
#
#   turn-for-browser-tests.sh <coturn directory> <state directory>
#
# For a runner whose browser gathers no ICE candidate of its own (WebKit on the hosted macOS
# runner): a relayed candidate is one it can always offer. The server listens on the runner's own
# address, not loopback, which a browser may not gather on. It stops when the job ends.
set -euo pipefail
coturn="${1:?usage: turn-for-browser-tests.sh <coturn directory> <state directory>}"
state="${2:?usage: turn-for-browser-tests.sh <coturn directory> <state directory>}"
# Test credentials for a server that lives as long as the job, reachable only on the runner.
user=citadel
password=relay-test-pass
port=3478

ip="$(ipconfig getifaddr en0 || true)"
[ -n "$ip" ] || { echo "turn-for-browser-tests: this runner has no IPv4 address on en0" >&2; exit 1; }
mkdir -p "$state"
"$coturn/bin/turnserver" -n --lt-cred-mech --fingerprint --no-tls \
  --listening-ip "$ip" --relay-ip "$ip" --listening-port "$port" \
  --user "$user:$password" --realm citadel.test \
  --pidfile "$state/turnserver.pid" --log-file "$state/turnserver.log" --simple-log \
  > "$state/turnserver.out" 2>&1 &
server=$!
for _ in $(seq 1 40); do
  kill -0 "$server" 2>/dev/null || break
  # Its TCP listener: a UDP probe that goes unanswered waits on, with no bound of its own.
  if nc -z -G 1 "$ip" "$port" 2>/dev/null; then
    echo "turn-for-browser-tests: coturn listens at $ip:$port" >&2
    echo "CITADEL_TEST_TURN_URL=turn:$ip:$port?transport=udp"
    echo "CITADEL_TEST_TURN_USER=$user"
    echo "CITADEL_TEST_TURN_PASSWORD=$password"
    exit 0
  fi
  sleep 0.5
done
echo "turn-for-browser-tests: coturn exited, or was not listening at $ip:$port within 20 s" >&2
tail -20 "$state/turnserver.out" >&2 || true
exit 1
