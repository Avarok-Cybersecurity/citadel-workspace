# shellcheck shell=bash
# The VPN helper of an installed .deb, for scripts/smoke-linux-packages.sh, which sources this and
# provides ROOT, WORK, SUDO and fail(). What is expected comes from the installed agent: one built with
# the VPN has its helper beside it, running and answering; one built without has none.
VPN_FILES=(/usr/libexec/citadel-agent/citadel-vpn-helper /lib/systemd/system/citadel-vpn-helper.service
  /usr/share/polkit-1/actions/net.avarok.citadel-vpn-helper.policy)
VPN_OFF="The VPN is off. Your traffic leaves without the VPN."

vpn_marker_is() { node "$ROOT/citadel-protocol/ci/vpn-build-flag.mjs" scan --native --expect "$1" /usr/bin/citadel-agent >/dev/null 2>&1; }
agent_has_vpn() {
  vpn_marker_is present && return
  vpn_marker_is absent || fail "whether the installed agent has the VPN could not be read"
  return 1
}

# Asks the helper as `citadel-agent --turn-vpn-off` does, which changes nothing with no VPN on.
# `helper_says <words> <command...>`: the command must say <words>, and nothing else if it is $VPN_OFF.
helper_says() {
  local words="$1" got; shift
  got="$("$@" --turn-vpn-off 2>&1)" || true
  case "$words:$got" in "$VPN_OFF:$VPN_OFF") return ;; "$VPN_OFF:"*) ;; *":"*"$words"*) return ;; esac
  fail "$* was told '$got' by the VPN helper, not '$words'"
}

vpn_helper_is_right() {
  local f
  if ! agent_has_vpn; then
    for f in "${VPN_FILES[@]}"; do [ ! -e "$f" ] || fail "the agent has no VPN, and the .deb installed $f"; done
    echo "  deb: an agent without the VPN, and no helper"
    return
  fi
  [ "$(id -u)" != 0 ] || fail "the VPN helper is tried by the person who installs the package: run this as them, with sudo"
  for f in "${VPN_FILES[@]}"; do [ -e "$f" ] || fail "the agent has the VPN, and the .deb did not install $f"; done
  systemctl is-enabled --quiet citadel-vpn-helper.service || fail "the VPN helper does not start with the computer"
  for _ in $(seq 1 20); do [ -S /run/citadel-vpn-helper/helper.sock ] && break; sleep 0.5; done
  systemctl is-active --quiet citadel-vpn-helper.service || fail "the VPN helper does not run: $($SUDO journalctl --no-pager -n 20 -u citadel-vpn-helper)"
  helper_says "$VPN_OFF" /usr/bin/citadel-agent
  helper_says "this account may not use the VPN" $SUDO -u nobody /usr/bin/citadel-agent
  install -m 0755 /usr/bin/citadel-agent "$WORK/a-copy"
  helper_says "this is not the Citadel agent that was installed" "$WORK/a-copy"
  /usr/bin/citadel-agent --turn-vpn-on >/dev/null || fail "the VPN could not be allowed on again"
  echo "  deb: the VPN helper runs, answers this person's agent, and refuses another person and a copy"
}

vpn_helper_is_gone() {
  local f
  for f in "${VPN_FILES[@]}" /run/citadel-vpn-helper /var/lib/citadel-vpn-helper /etc/citadel-vpn-helper; do [ ! -e "$f" ] || fail "removing the .deb left $f behind"; done
  ! pgrep -f '^/usr/libexec/citadel-agent/citadel-vpn-helper ' >/dev/null || fail "removing the .deb left the VPN helper running"
  ! getent group citadel-vpn-agent >/dev/null || fail "removing the .deb left the agent's group"
}
