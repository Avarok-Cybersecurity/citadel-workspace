#!/usr/bin/env bash
# The lab's relays, run in the internet namespace: STUN and TURN on 3478, and TURN on TCP 443 at an
# address of its own. Stops both when it is stopped. Usage (root): turn.sh
set -euo pipefail
cd "$(dirname "$0")"
# shellcheck source=plan.env
. ./plan.env
common=(-n --lt-cred-mech --fingerprint --no-tls --no-dtls --no-cli --simple-log --log-file stdout
    --user "$TURN_USER:$TURN_PASSWORD" --realm "$TURN_REALM")
turnserver "${common[@]}" --listening-ip "$STUN_1" --listening-ip "$STUN_2" --listening-ip "$STUN_3" \
    --relay-ip "$STUN_1" --listening-port "$STUN_PORT" --pidfile /tmp/cl-turn-1.pid &
first=$!
turnserver "${common[@]}" --listening-ip "$TURN_443" --relay-ip "$TURN_443" --listening-port 443 \
    --no-udp --pidfile /tmp/cl-turn-2.pid &
second=$!
listening() { [[ "$(ss -Hlnt "sport = :$1")" == *"$2:$1"* ]]; }
for _ in $(seq 1 50); do
    if listening "$STUN_PORT" "$STUN_3" && listening 443 "$TURN_443"; then echo 'relays ready'; break; fi
    sleep 0.2
done
trap 'kill "$first" "$second"' TERM INT
wait
