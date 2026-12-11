#!/usr/bin/env bash
# Restarts a relay that runs but does not answer, which systemd cannot see. Run every minute by
# turn-watchdog.timer; three silent tries in a row are a failure.
set -euo pipefail
ADDRESS="$(sed -n 's/^listening-ip=//p' /etc/turn/turnserver.conf | head -1)"
for _ in 1 2 3; do
  said="$(timeout 3 /opt/coturn/current/bin/turnutils_stunclient -p 3478 "$ADDRESS" 2>&1 || true)"
  case "$said" in *'reflexive addr'*) exit 0 ;; esac
  sleep 2
done
echo "the relay did not answer three STUN requests; restarting it" >&2
systemctl restart coturn
