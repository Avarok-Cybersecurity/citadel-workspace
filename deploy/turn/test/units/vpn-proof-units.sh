#!/usr/bin/env bash
# Every unit the VPN proof puts on a relay, started by systemd exactly as rendered, with the
# binaries just built (.github/workflows/vpn-proof-release.yml, before anything is published).
# For a throwaway machine only: it installs the proof's own paths and removes them again.
#
#   sudo ./vpn-proof-units.sh <rendered> <agent> <helper>     <rendered> is render.mjs's directory
#
# The helper stays up without a restart. Each agent, and its deregister, gets past its command
# line, start-up file, credential and hardening, and ends for the one reason left: the test
# inventory's workspace does not exist. An agent that stays up needs a server: that is vpn-sdk's
# test against the night's own, and the run itself.
set -euo pipefail
[ $# -eq 3 ] && [ "$(id -u)" = 0 ] || { echo "usage, as root on a throwaway machine: vpn-proof-units.sh <rendered> <agent> <helper>" >&2; exit 2; }
RENDERED="$1"
[ ! -e /etc/citadel-vpn-proof ] || { echo "this machine already holds a proof" >&2; exit 2; }
# shellcheck source=/dev/null
. "$RENDERED/turn2/vpn-proof.env"
failed=0
bad() { echo "FAILED: $*" >&2; failed=1; }
clean() {
  systemctl stop "$UNIT" "$DEREGISTER_UNIT" "$HELPER_UNIT" 2>/dev/null || true
  rm -rf "$ETC" "$STATE" "$HELPER_JOURNAL" "$BINARY" "$HELPER_BINARY" /etc/systemd/system/citadel-vpn-proof*.service
  systemctl daemon-reload
  userdel "$USER_NAME" 2>/dev/null || true
}
trap clean EXIT

useradd --system --no-create-home --home-dir /nonexistent --shell /usr/sbin/nologin "$USER_NAME"
install -m 755 "$2" "$BINARY"
install -m 755 "$3" "$HELPER_BINARY"
install -d -m 750 -o root -g "$USER_NAME" "$ETC"
(umask 077; echo "a password for no account" > "$ETC/password")
printf 'linux_user=%s\nlinux_agent_path=%s\n' "$(id -u "$USER_NAME")" "$BINARY" > "$HELPER_CALLERS"

# `<unit> says <text>` since it was started here, within 30 seconds.
says() {
  local deadline=$((SECONDS + 30))
  until grep -qF -- "$2" <<<"$(journalctl -u "$1" --since "$SINCE" --no-pager -o cat)"; do
    [ "$SECONDS" -lt "$deadline" ] || { bad "$1 ($ROLE_ID) never said: $2"; journalctl -u "$1" --since "$SINCE" --no-pager -o cat | tail -20 >&2; return 0; }
    sleep 1
  done
  echo "ok: $1 ($ROLE_ID) gets as far as its account"
}

for ROLE_ID in turn2 turn1; do
  for f in "$RENDERED/$ROLE_ID"/*.service; do install -m 644 "$f" "/etc/systemd/system/$(basename "$f")"; done
  install -m 640 -o root -g "$USER_NAME" "$RENDERED/$ROLE_ID/vpn-proof.toml" "$ETC/vpn-proof.toml"
  systemctl daemon-reload
  systemd-analyze verify "/etc/systemd/system/$UNIT.service" || bad "$UNIT ($ROLE_ID) does not verify"
  if [ "$ROLE_ID" = turn2 ]; then
    systemctl start "$HELPER_UNIT" || bad "$HELPER_UNIT did not start"
    sleep 5
    if systemctl is-active --quiet "$HELPER_UNIT" && [ "$(systemctl show -p NRestarts --value "$HELPER_UNIT")" = 0 ]; then
      echo "ok: $HELPER_UNIT stays up"
    else
      bad "$HELPER_UNIT does not stay up"
      journalctl -u "$HELPER_UNIT" --no-pager -o cat | tail -20 >&2
    fi
  fi
  SINCE="$(date '+%F %T')"
  systemctl start "$UNIT" || bad "$UNIT ($ROLE_ID) did not start"
  says "$UNIT" "Error: the VPN start-up account:"
  systemctl stop "$UNIT"
  SINCE="$(date '+%F %T')"
  systemctl start "$DEREGISTER_UNIT" 2>/dev/null && bad "$DEREGISTER_UNIT ($ROLE_ID) deregistered an account that does not exist"
  says "$DEREGISTER_UNIT" "this agent holds no account"
  rm -rf "$STATE"
done
[ "$failed" = 0 ] || exit 1
echo "every unit of the proof starts with these binaries"
