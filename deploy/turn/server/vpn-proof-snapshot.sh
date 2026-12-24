#!/usr/bin/env bash
# A relay's state in sections, for the VPN proof's steps 0 and 9 (README.md "VPN proof"):
# vpn-proof-snapshot.mjs compares two of them. Reads only; run as root by vpn-proof-run.sh over a
# fresh login (`sudo -n bash -s`). The output holds addresses: it stays on the operator's machine.
set -euo pipefail
export LC_ALL=C
section() { printf '### %s\n' "$1"; }

section units
systemctl list-units --all --type=service,timer,socket,path --no-legend --plain --no-pager \
  | awk '$1 !~ /^(run-|session-|user@|user-runtime-dir@)/ {print $1, $2, $3, $4}' | sort
section unit-files
systemctl list-unit-files --no-legend --no-pager | awk '{print $1, $2}' | sort
section unit-contents
find /etc/systemd/system /usr/local/lib/systemd/system -type f -exec sha256sum {} + 2>/dev/null | sort -k2
find /etc/systemd/system -type l -printf '%p -> %l\n' | sort
section firewall
nft list ruleset
section forwarding
sysctl -a 2>/dev/null \
  | grep -E '^net\.ipv4\.ip_forward = |^net\.ipv[46]\.conf\.[^.]+\.(forwarding|force_forwarding|mc_forwarding|accept_ra[a-z_]*|proxy_ndp|accept_redirects) = ' \
  | sort
section sysctl-files
sha256sum /etc/sysctl.conf /etc/sysctl.d/* 2>/dev/null | sort -k2
section listening
ss -Hlntu | awk '{print $1, $5}' | sort -u
section users
getent passwd | cut -d: -f1 | sort
section links
ip -o link show | awk -F': ' '{print $2}' | sed 's/@.*//' | sort
section routes
ip -o route show table all | sort
ip -o -6 route show table all | sort
ip rule show
ip -6 rule show
section dns
cat /etc/resolv.conf
resolvectl dns 2>/dev/null || true
section proof-paths
for path in /etc/citadel-vpn-proof /var/lib/citadel-vpn-proof /var/lib/citadel-vpn-proof-setup \
  /usr/local/lib/citadel-vpn-proof /opt/citadel-vpn-proof /usr/local/bin/citadel-vpn-proof-agent \
  /etc/systemd/system/citadel-vpn-proof.service /etc/systemd/system/citadel-vpn-proof-helper.service \
  /usr/local/bin/citadel-vpn-proof-helper /var/lib/citadel-vpn-proof-helper /run/citadel-vpn-proof-helper; do
  if [ -e "$path" ] || [ -L "$path" ]; then echo "$path is still there"; fi
done
echo "(end)"
