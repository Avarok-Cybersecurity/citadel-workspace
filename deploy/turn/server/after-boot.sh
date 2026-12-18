#!/usr/bin/env bash
# Whether a relay server is whole after a boot: run by `setup.sh <id> reboot`, changes nothing.
set -euo pipefail
systemctl is-system-running --wait || true
failed="$(systemctl --failed --no-legend --plain)"
[ -z "$failed" ] || { echo "failed units: $failed" >&2; exit 1; }
for unit in coturn nftables chrony ssh turn-watchdog.timer turn-usage.timer apt-daily-upgrade.timer; do
  systemctl is-active --quiet "$unit" || { echo "$unit is not running" >&2; exit 1; }
done
rules="$(nft --guid list table inet turn)"
for rule in 'policy drop' 'skuid "turnserver" jump relay'; do
  grep -qF "$rule" <<<"$rules" || { echo "the firewall lacks: $rule" >&2; exit 1; }
done
ssh="$(sshd -T)"
for line in 'passwordauthentication no' 'permitrootlogin no'; do
  grep -qix "$line" <<<"$ssh" || { echo "sshd does not say: $line" >&2; exit 1; }
done
/usr/local/sbin/turn-watchdog
if [ -e /etc/systemd/system/wt-edge.service ]; then
  for unit in wt-edge wt-status.timer wt-cert.timer; do
    systemctl is-active --quiet "$unit" || { echo "$unit is not running" >&2; exit 1; }
  done
  grep -qF 'udp dport 443 accept' <<<"$rules" || { echo "the firewall does not open UDP 443 to the edge" >&2; exit 1; }
  curl -fsS --max-time 5 "http://$(sed -n 's/^EDGE_STATUS_LISTEN=//p' /etc/wt-edge/edge.env)/healthz" >/dev/null \
    || { echo "the WebTransport edge does not answer on its status port" >&2; exit 1; }
  echo "the WebTransport edge answers"
fi
echo "kernel $(uname -r): every unit runs, the firewall is loaded, SSH takes keys only, the relay answers"
