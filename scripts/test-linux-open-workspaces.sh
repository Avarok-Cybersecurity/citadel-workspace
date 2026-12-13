#!/usr/bin/env bash
# The Linux launcher's "Open Citadel Workspaces" action (packaging/linux/citadel-agent-launch.in,
# --open-workspaces, offered by citadel-agent.desktop.in) opens the site with the agent's link as
# its #wt= fragment and nothing else: no query, no path, no other fragment. A link the agent did
# not write in its exact `<port>.<hash>` form is never put in the URL; the site opens without one.
#
# The launcher is rendered from the real Info.plist and run with HOME in a scratch directory and an
# xdg-open on PATH that records the URL it was handed, so the real script's own logic is tested.
set -uo pipefail
cd "$(dirname "$0")/.."
LIB=scripts/lib/agent-settings.py
PLIST=apps/macos-agent/Info.plist
fails=0
ok() { echo "  ok: $1"; }
fail() { echo "  FAIL: $1"; fails=$((fails+1)); }
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

python3 "$LIB" "$PLIST" render packaging/linux/citadel-agent-launch.in > "$work/launch" || fail "the launcher did not render"
chmod +x "$work/launch"
site="$(python3 "$LIB" "$PLIST" get CitadelWorkspaceOrigin)"
data="$(python3 "$LIB" "$PLIST" get CitadelAgentDataDirectoryName)"
mkdir -p "$work/bin" "$work/home/$data/loopback-wt"
printf '#!/bin/sh\nprintf "%%s\\n" "$*" > "%s/opened"\n' "$work" > "$work/bin/xdg-open"
chmod +x "$work/bin/xdg-open"
hash="0f1e2d3c4b5a69788796a5b4c3d2e1f00f1e2d3c4b5a69788796a5b4c3d2e1f0"

opened_with() { # <link file contents, or - for no file>
  rm -f "$work/opened" "$work/home/$data/loopback-wt/link"
  [ "$1" = "-" ] || printf '%s' "$1" > "$work/home/$data/loopback-wt/link"
  HOME="$work/home" PATH="$work/bin:$PATH" "$work/launch" --open-workspaces || return 1
  cat "$work/opened"
}

[ "$(opened_with "22345.$hash"$'\n')" = "$site#wt=22345.$hash" ] \
  && ok "the site opens with the agent's link as its fragment, and nothing else" \
  || fail "the URL is not exactly $site#wt=22345.$hash: $(cat "$work/opened" 2>/dev/null)"
[ "$(opened_with -)" = "$site" ] && ok "with no link yet, the site opens without a fragment" \
  || fail "no link: opened $(cat "$work/opened" 2>/dev/null)"
for bad in "$hash" "0.$hash" "65536.$hash" "22345.${hash^^}" "22345.${hash:1}" "22345.${hash}0" \
           "22345.$hash&open=x" "22345.$hash#x" "22345.$hash?q=1" "1.2.$hash" "22345.$hash"$'\n'"evil"; do
  got="$(opened_with "$bad")"
  [ "$got" = "$site" ] \
    && ok "a malformed link never reaches the URL: ${bad//$'\n'/\\n}" \
    || fail "a malformed link reached the URL: ${bad//$'\n'/\\n} -> $got"
done

entry="$(sed 's#@Launcher@#/usr/bin/citadel-agent-launch#g' packaging/linux/citadel-agent.desktop.in)"
grep -qx 'Actions=open-workspaces;' <<<"$entry" \
  && grep -qx 'Name=Open Citadel Workspaces' <<<"$entry" \
  && grep -qx 'Exec=/usr/bin/citadel-agent-launch --open-workspaces' <<<"$entry" \
  && ok "the desktop entry offers the action, running the launcher with --open-workspaces" \
  || fail "the desktop entry does not offer Open Citadel Workspaces"

[ "$fails" -eq 0 ] || { echo "$fails failed"; exit 1; }
echo "all passed"
