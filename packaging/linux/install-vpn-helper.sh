#!/bin/sh
# Installs the VPN helper as a system service from an AppImage's payload (the .deb's maintainer
# scripts do the same from the package). Run by the agent through pkexec, as root:
#
#   pkexec <payload>/install-vpn-helper.sh <payload-dir> <agent-executable>
#
# The AppImage's agent runs from a mount whose path changes every launch, so the callers file
# names it by the SHA3-256 of its executable instead of its path (core/callers.rs).
set -eu
[ "$(id -u)" = 0 ] || { echo "install-vpn-helper: run through pkexec" >&2; exit 1; }
payload="${1:?payload dir}"; agent="${2:?agent executable}"
[ -n "${PKEXEC_UID:-}" ] || { echo "install-vpn-helper: PKEXEC_UID missing" >&2; exit 1; }
digest="$(openssl dgst -sha3-256 -r "$agent" | cut -d' ' -f1)"
install -Dm0755 -o root -g root "$payload/citadel-vpn-helper" /usr/libexec/citadel-agent/citadel-vpn-helper
install -Dm0644 -o root -g root "$payload/citadel-vpn-helper.service" /etc/systemd/system/citadel-vpn-helper.service
install -Dm0644 -o root -g root "$payload/net.avarok.citadel-vpn-helper.policy" /usr/share/polkit-1/actions/net.avarok.citadel-vpn-helper.policy
install -d -m0755 -o root -g root /etc/citadel-vpn-helper
umask 022
{
  echo "# Written by install-vpn-helper.sh"
  echo "linux_agent_sha3_256=$digest"
  echo "linux_user=$PKEXEC_UID"
} > /etc/citadel-vpn-helper/callers.tmp
mv /etc/citadel-vpn-helper/callers.tmp /etc/citadel-vpn-helper/callers
systemctl daemon-reload
systemctl enable --now citadel-vpn-helper.service
