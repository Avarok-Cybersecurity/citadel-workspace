#!/usr/bin/env bash
# The Linux launcher (packaging/linux/citadel-agent-launch.in) raises a notification when the agent
# it started has ended and the VPN goes on blocking the computer, and says nothing otherwise.
#
# The launcher is rendered from the real Info.plist and laid out as the .deb lays it out, beside an
# agent that ends at once and answers --vpn-blocks as each case wants, and a notify-send that
# records what it was handed. The agent's own answer is tested in its turn_off.rs.
set -uo pipefail
cd "$(dirname "$0")/.."
fails=0
ok() { echo "  ok: $1"; }
fail() { echo "  FAIL: $1"; fails=$((fails+1)); }
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

lay_out() { # <case> <exit status of --vpn-blocks> <with VPN support: yes or no> <exit status of pgrep>
  local root="$work/$1"
  mkdir -p "$root/usr/bin" "$root/usr/libexec/citadel-agent" "$root/tools"
  python3 scripts/lib/agent-settings.py apps/macos-agent/Info.plist render packaging/linux/citadel-agent-launch.in > "$root/usr/bin/citadel-agent-launch" || fail "the launcher did not render"
  cat > "$root/usr/bin/citadel-agent" <<AGENT
#!/bin/sh
[ "\$1" = --vpn-blocks ] || { echo ran >> "$root/ran"; exit 0; }
echo asked >> "$root/asked"; echo "two ways out"; exit $2
AGENT
  printf '#!/bin/sh\nprintf "%%s\\n" "$@" > "%s/said"\n' "$root" > "$root/tools/notify-send"
  # Whether another agent of this person runs.
  printf '#!/bin/sh\nexit %s\n' "$4" > "$root/tools/pgrep"
  [ "$3" = no ] || printf '#!/bin/sh\n' > "$root/usr/libexec/citadel-agent/citadel-vpn-helper"
  find "$root" -type f -exec chmod +x {} +
}
start() { # <case> [launcher arguments]
  local root="$work/$1"
  shift
  HOME="$root" PATH="$root/tools:$PATH" "$root/usr/bin/citadel-agent-launch" "$@"
}

lay_out blocked 0 yes 1
lay_out quiet 1 yes 1
lay_out without-support 0 no 1
lay_out version 0 yes 1
lay_out returned 0 yes 0
start blocked; start returned; start quiet; start without-support; start version --version
for _ in $(seq 60); do
  [ -f "$work/blocked/said" ] && [ -f "$work/quiet/asked" ] && break
  sleep 0.5
done
sleep 2

for each in blocked returned quiet without-support version; do
  [ -f "$work/$each/ran" ] && ok "$each: the agent was started" || fail "$each: the agent never ran"
done
grep -qx 'The VPN is blocking traffic on this computer' "$work/blocked/said" 2>/dev/null \
  && grep -qx 'two ways out' "$work/blocked/said" \
  && ok "a block nobody speaks for is said, in the agent's words" \
  || fail "a block nobody speaks for was not said"
[ -f "$work/quiet/asked" ] && [ ! -e "$work/quiet/said" ] \
  && ok "with no such block, nothing is said" || fail "quiet: not asked, or something was said"
[ ! -e "$work/without-support/asked" ] && ok "without VPN support nothing is asked" \
  || fail "without VPN support the agent was asked"
[ ! -e "$work/returned/said" ] && ok "with an agent running again, nothing is said" \
  || fail "it was said although an agent runs again"
[ ! -e "$work/version/asked" ] && ok "an agent started with options is not waited for" \
  || fail "an agent started with options was waited for"

[ "$fails" -eq 0 ] || { echo "$fails failed"; exit 1; }
echo "all passed"
