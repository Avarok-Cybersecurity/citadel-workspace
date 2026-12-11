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
echo "kernel $(uname -r): every unit runs, the firewall is loaded, SSH takes keys only, the relay answers"
