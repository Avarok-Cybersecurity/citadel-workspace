#!/usr/bin/env bash
# "Turn on Citadel VPN" in the Linux applications menu: the launcher that started the agent left
# where it listens and its token for this person alone, the entry runs the agent's own command, and
# notifications say how it went.
#
# The launcher is rendered from the real Info.plist and laid out as the .deb lays it out, beside a
# stand-in for the agent that records its token, and a notify-send that records what it was handed.
# The agent's side is tested in vpn_connect.rs and the_menus_vpn_switch_asks_the_running_agent.rs.
set -uo pipefail
cd "$(dirname "$0")/.."
fails=0
ok() { echo "  ok: $1"; }
fail() { echo "  FAIL: $1"; fails=$((fails+1)); }
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

lay_out() { # <case> <exit status of --connect-vpn> <with VPN support: yes or no>
  local root="$work/$1"
  mkdir -p "$root/usr/bin" "$root/usr/libexec/citadel-agent" "$root/tools" "$root/run"
  python3 scripts/lib/agent-settings.py apps/macos-agent/Info.plist render packaging/linux/citadel-agent-launch.in > "$root/usr/bin/citadel-agent-launch" || fail "the launcher did not render"
  cat > "$root/usr/bin/citadel-agent" <<AGENT
#!/bin/sh
case "\$1" in
  --connect-vpn) echo "in the agent's words"; exit $2 ;;
  --vpn-blocks) exit 1 ;;
esac
printf '%s' "\${CITADEL_NOTICE_TOKEN:-}" > "$root/token"
AGENT
  printf '#!/bin/sh\nprintf "%%s\\n" "$@" >> "%s/said"\n' "$root" > "$root/tools/notify-send"
  printf '#!/bin/sh\nexit 0\n' > "$root/tools/pgrep"
  [ "$3" = no ] || printf '#!/bin/sh\n' > "$root/usr/libexec/citadel-agent/citadel-vpn-helper"
  find "$root" -type f -exec chmod +x {} +
}
start() { # <case> [launcher arguments]
  local root="$work/$1"
  shift
  HOME="$root" XDG_RUNTIME_DIR="$root/run" PATH="$root/tools:$PATH" "$root/usr/bin/citadel-agent-launch" "$@"
}
mode() { python3 -c 'import os, sys; print(oct(os.stat(sys.argv[1]).st_mode & 0o777))' "$1"; }

lay_out on 0 yes
lay_out refused 1 yes
lay_out without-support 0 no

left="$work/on/run/citadel-agent/notices"
mkdir -p "$(dirname "$left")" && echo old > "$left" && chmod 666 "$left"
start on
first="$(cat "$work/on/token")"
bind="$(python3 -c 'import plistlib; print(plistlib.load(open("apps/macos-agent/Info.plist", "rb"))["CitadelAgentBind"])')"
grep -Eqx '[0-9a-f]{64}' <<<"$first" && [ "$(cat "$left")" = "$bind"$'\n'"$first" ] \
  && ok "the agent's address and its token are left for the switch" || fail "the switch was left: $(cat "$left")"
[ "$(mode "$left")" = 0o600 ] && ok "only this person can read them" || fail "others may read them: $(mode "$left")"
start on
[ "$(cat "$work/on/token")" != "$first" ] && ok "each start has a token of its own" || fail "a token was used again"
start without-support
[ ! -s "$work/without-support/token" ] && [ ! -e "$work/without-support/run/citadel-agent" ] \
  && ok "without VPN support there is no token" || fail "a token was made without VPN support"

start on --connect-vpn && [ "$(grep -cx -e 'Connecting' -e "in the agent's words" "$work/on/said")" -eq 2 ] \
  && ok "it says connecting, then how it went" || fail "on: $(cat "$work/on/said")"
if start refused --connect-vpn; then fail "a refused click ended well"; fi
grep -qx 'The VPN is not on' "$work/refused/said" && grep -qx "in the agent's words" "$work/refused/said" \
  && ok "a click that was not enough says why" || fail "refused: $(cat "$work/refused/said")"

grep -qx 'Exec=/usr/bin/citadel-agent-launch --connect-vpn' packaging/linux/citadel-vpn-on.desktop \
  && ok "the menu entry runs it" || fail "the menu entry runs something else"

[ "$fails" -eq 0 ] || { echo "$fails failed"; exit 1; }
echo "all passed"
