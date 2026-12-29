#!/usr/bin/env bash
# The menu-bar app's updater (apps/macos-agent/AppUpdater.swift, UpdateSteps.swift): its sequence
# against scripted steps, the bundle swap on scratch directories and, given a signed and
# notarised Citadel Agent.app, the real verification on a scratch disk image of a copy of it.
#
#   scripts/test-macos-agent-updater.sh [<Citadel Agent.app> <its version>]
#
# It also covers who holds the agent's port, with copies of the test program on free ports.
# The app given is only read (ditto copies it); nothing is installed, launched or swapped.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
SRC="$ROOT/apps/macos-agent"
out="$(mktemp -d)"
trap 'rm -rf "$out"' EXIT
swiftc -swift-version 5 -framework AppKit -framework Security -framework SwiftUI -framework ServiceManagement \
  "$SRC/AppUpdater.swift" "$SRC/UpdateSteps.swift" "$SRC/AgentProcess.swift" "$SRC/AgentProcesses.swift" "$SRC/PortHolder.swift" "$SRC/StartFresh.swift" "$SRC/Support.swift" \
  "$SRC/SessionDot.swift" "$SRC/tests/SessionDotTests.swift" \
  "$SRC/AgentLink.swift" "$SRC/tests/AgentLinkTests.swift" \
  "$SRC/NoticeClient.swift" "$SRC/tests/NoticeTests.swift" \
  "$SRC/NetworkRate.swift" "$SRC/NetworkMeter.swift" "$SRC/NetworkRows.swift" "$SRC/tests/NetworkTests.swift" \
  "$SRC/VpnRow.swift" "$SRC/VpnCell.swift" "$SRC/tests/VpnTests.swift" \
  "$SRC/Panel.swift" "$SRC/PanelView.swift" "$SRC/UpdateRow.swift" "$SRC/NotificationsOffRow.swift" "$SRC/SessionBadge.swift" "$SRC/LoginItem.swift" \
  "$SRC/tests/FakeProgram.swift" "$SRC/tests/PortHolderTests.swift" "$SRC/tests/NoticeAccessTests.swift" "$SRC/tests/AgentStartTests.swift" \
  "$SRC/tests/StartFreshTests.swift" "$SRC/tests/BusyRetryTests.swift" "$SRC/tests/main.swift" -o "$out/test-updater"
"$out/test-updater" "$@"
