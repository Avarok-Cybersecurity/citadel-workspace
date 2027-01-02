#!/usr/bin/env bash
# Packages a built Linux agent as a .deb and an AppImage, the two one-click installs.
#
#   APPIMAGETOOL=/path/appimagetool APPIMAGE_RUNTIME=/path/runtime-<arch> \
#     scripts/package-linux-agent.sh <citadel-agent binary> <version> <out-dir>
#
# Writes <out-dir>/citadel-agent_<version>_<deb-arch>.deb and <out-dir>/Citadel-Agent-<arch>.AppImage.
#
# Both carry the agent unchanged at usr/bin/citadel-agent and, beside it, citadel-agent-launch:
# the wrapper that supplies the flags (packaging/linux/citadel-agent-launch.in, rendered from
# apps/macos-agent/Info.plist). The .deb adds a menu entry and a login entry
# (/etc/xdg/autostart) that both run the wrapper; the AppImage's AppRun IS the wrapper.
#
# The architecture comes from the binary, not an argument, so a name cannot claim another.
# APPIMAGETOOL and APPIMAGE_RUNTIME have no defaults: appimagetool otherwise downloads a runtime
# of its choosing at build time, which would put an unpinned binary inside every AppImage.
set -euo pipefail

usage="usage: package-linux-agent.sh <citadel-agent> <version> <out-dir>"
BIN="${1:?$usage}"; VERSION="${2:?$usage}"; OUT="${3:?$usage}"
: "${APPIMAGETOOL:?APPIMAGETOOL must name the pinned appimagetool}"
: "${APPIMAGE_RUNTIME:?APPIMAGE_RUNTIME must name the pinned AppImage type2 runtime}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
# VPN support (docs/plans/vpn/06-client-os.md §6.2): VPN_HELPER names the built citadel-vpn-helper
# (scripts/build-vpn-helper.sh), which an agent built with `vpn` has beside it. Unset or empty, the
# packages carry no VPN code, and an agent that has some is refused below.
VPN_HELPER="${VPN_HELPER:-}"
[ -z "$VPN_HELPER" ] || [ -f "$VPN_HELPER" ] || { echo "package-linux-agent: no VPN helper at $VPN_HELPER" >&2; exit 1; }
SETTINGS="$ROOT/apps/macos-agent/Info.plist"
# The brand kit's dark app icon, the guidelines' default. Linux has no tray here: the agent has no
# panel indicator on Linux, so the kit's tray-color-* cuts have nothing to go into yet.
ICON="$ROOT/assets/brand/dark/icon-512.png"

[[ "$VERSION" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || { echo "package-linux-agent: version must be MAJOR.MINOR.PATCH, got '$VERSION'" >&2; exit 1; }
[ -f "$BIN" ] || { echo "package-linux-agent: no binary at $BIN" >&2; exit 1; }
# The helper and an agent that uses it, or neither: either alone is a VPN that cannot run.
node "$ROOT/citadel-protocol/ci/vpn-build-flag.mjs" scan --native --built-with "${VPN_HELPER:+vpn}" "$BIN"
case "$(file -b "$BIN")" in
  *ELF*x86-64*)  DEB_ARCH=amd64; AI_ARCH=x86_64 ;;
  *ELF*aarch64*) DEB_ARCH=arm64; AI_ARCH=aarch64 ;;
  *) echo "package-linux-agent: $BIN is not a Linux x86-64 or aarch64 executable: $(file -b "$BIN")" >&2; exit 1 ;;
esac
case "$DEB_ARCH ${VPN_HELPER:+$(file -b "$VPN_HELPER")}" in
  "$DEB_ARCH " | amd64*ELF*x86-64* | arm64*ELF*aarch64*) ;;
  *) echo "package-linux-agent: $VPN_HELPER is not a helper for $DEB_ARCH: $(file -b "$VPN_HELPER")" >&2; exit 1 ;;
esac

work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
mkdir -p "$OUT"
DEB="$OUT/citadel-agent_${VERSION}_${DEB_ARCH}.deb"
APPIMAGE="$OUT/Citadel-Agent-${AI_ARCH}.AppImage"

python3 "$ROOT/scripts/lib/agent-settings.py" "$SETTINGS" render \
  "$ROOT/packaging/linux/citadel-agent-launch.in" > "$work/citadel-agent-launch"
sh -n "$work/citadel-agent-launch"

# The entry (packaging/linux/citadel-agent.desktop.in) also offers "Open Citadel Workspaces".
desktop_entry() { # <launcher path>
  sed "s#@Launcher@#$1#g" "$ROOT/packaging/linux/citadel-agent.desktop.in"
}

# The payload both formats share.
stage() { # <root> <VPN helper, or empty>
  install -Dm0755 "$BIN" "$1/usr/bin/citadel-agent"
  install -Dm0755 "$work/citadel-agent-launch" "$1/usr/bin/citadel-agent-launch"
  install -Dm0644 "$ICON" "$1/usr/share/icons/hicolor/512x512/apps/citadel-agent.png"
  install -Dm0644 "$ROOT/docs/AGENT_README.md" "$1/usr/share/doc/citadel-agent/README.md"
  if [ -n "$2" ]; then
    install -Dm0755 "$2" "$1/usr/libexec/citadel-agent/citadel-vpn-helper"
    install -Dm0644 "$ROOT/packaging/linux/net.avarok.citadel-vpn-helper.policy" \
      "$1/usr/share/polkit-1/actions/net.avarok.citadel-vpn-helper.policy"
  fi
}

# --- .deb -------------------------------------------------------------------------------------
deb="$work/deb"
stage "$deb" "$VPN_HELPER"
desktop_entry /usr/bin/citadel-agent-launch > "$work/citadel-agent.desktop"
install -Dm0644 "$work/citadel-agent.desktop" "$deb/usr/share/applications/citadel-agent.desktop"
# Every user's login session starts it, as the Mac app's login item does for its user.
install -Dm0644 "$work/citadel-agent.desktop" "$deb/etc/xdg/autostart/citadel-agent.desktop"
mkdir -p "$deb/DEBIAN"
# /etc/xdg/autostart is a conffile: dpkg keeps an administrator's edit (or removal) of it.
echo /etc/xdg/autostart/citadel-agent.desktop > "$deb/DEBIAN/conffiles"
# No Depends: the agent is a static musl binary (smoke-linux-portability.sh checks it is),
# and a libc dependency would only let apt install it where it could not run.
cat > "$deb/DEBIAN/control" <<EOF
Package: citadel-agent
Version: $VERSION
Architecture: $DEB_ARCH
Maintainer: Thomas Braun <thomas@avarok.net>
Section: net
Priority: optional
Homepage: https://github.com/Avarok-Cybersecurity/citadel-workspace
Installed-Size: $(du -sk "$deb/usr" | cut -f1)
${VPN_HELPER:+Recommends: libnotify-bin, iproute2, nftables, pkexec | policykit-1
}Description: The local agent Citadel Workspaces connects to
 Runs on your own machine and holds your Citadel protocol connections. The
 browser talks to it over a WebSocket on 127.0.0.1; it starts when you log in.
EOF
if [ -n "$VPN_HELPER" ]; then
  # In the apps menu: on, through the running agent; and off, for a person without internet, whose
  # agent may not answer.
  for entry in citadel-vpn-on citadel-vpn-off; do
    install -Dm0644 "$ROOT/packaging/linux/$entry.desktop" "$deb/usr/share/applications/$entry.desktop"
  done
  install -Dm0644 "$ROOT/packaging/linux/citadel-vpn-helper.service" "$deb/lib/systemd/system/citadel-vpn-helper.service"
  # The helper answers only a process that had the agent's own group when it connected, which only
  # this file, set-group-id to it, gives. The group is made here, so the bit is set here too; until
  # then the helper refuses the agent. It must never have a member: the helper checks.
  # The callers file is the helper's to change (authorize-user adds users), so it is created here,
  # once, and never shipped as a conffile.
  cat > "$deb/DEBIAN/postinst" <<'POSTINST'
#!/bin/sh
set -e
group=citadel-vpn-agent
getent group "$group" >/dev/null || groupadd --system "$group"
chown "root:$group" /usr/bin/citadel-agent
chmod 2755 /usr/bin/citadel-agent
if [ ! -e /etc/citadel-vpn-helper/callers ]; then
  install -d -m0755 /etc/citadel-vpn-helper
  printf '%s\n' '# Written by the citadel-agent package' 'linux_agent_path=/usr/bin/citadel-agent' "linux_agent_group=$group" > /etc/citadel-vpn-helper/callers
  chmod 0644 /etc/citadel-vpn-helper/callers
fi
# The person who installs it, an administrator, may use the VPN at once: sudo, pkexec and the
# software centre each say who asked. Anyone else is asked once (the helper's authorize-user).
for who in "${SUDO_UID:-}" "${PKEXEC_UID:-}" "${PACKAGEKIT_CALLER_UID:-}"; do
  if [ "${who:-0}" -ge 1000 ]; then
    PKEXEC_UID="$who" /usr/libexec/citadel-agent/citadel-vpn-helper authorize-user --uid "$who"
  fi
done
if [ -d /run/systemd/system ]; then
  systemctl daemon-reload
  systemctl enable --now citadel-vpn-helper.service
fi
POSTINST
  cat > "$deb/DEBIAN/prerm" <<'PRERM'
#!/bin/sh
set -e
if [ -d /run/systemd/system ] && [ "$1" = remove ]; then
  helper=/usr/libexec/citadel-agent/citadel-vpn-helper
  state=/var/lib/citadel-vpn-helper
  # The running service turns the VPN off first: it tells the agent, which then leaves it off.
  if systemctl is-active --quiet citadel-vpn-helper.service; then
    "$helper" stop --journal-dir "$state" || true
  fi
  systemctl disable --now citadel-vpn-helper.service
  # After this nothing on the computer could undo a VPN's changes. If they cannot be undone the
  # package stays, and dpkg runs postinst, which starts the service again.
  if ! "$helper" put-back --journal-dir "$state"; then
    echo "The VPN could not be turned off, so Citadel was not removed. Restart this computer, then remove it again." >&2
    exit 1
  fi
fi
PRERM
  cat > "$deb/DEBIAN/postrm" <<'POSTRM'
#!/bin/sh
set -e
if [ -d /run/systemd/system ]; then systemctl daemon-reload; fi
if [ "$1" = purge ]; then
  rm -rf /etc/citadel-vpn-helper /var/lib/citadel-vpn-helper
  if getent group citadel-vpn-agent >/dev/null; then groupdel citadel-vpn-agent; fi
fi
POSTRM
  chmod 0755 "$deb/DEBIAN/postinst" "$deb/DEBIAN/prerm" "$deb/DEBIAN/postrm"
fi
dpkg-deb --root-owner-group -Zxz --build "$deb" "$DEB" >/dev/null
echo "built: $DEB"

# --- AppImage ---------------------------------------------------------------------------------
appdir="$work/Citadel-Agent.AppDir"
stage "$appdir" ""
# AppRun is the wrapper, by symlink: it resolves its own path and finds the agent beside it.
ln -s usr/bin/citadel-agent-launch "$appdir/AppRun"
# No VPN helper: it answers only the agent the .deb installs. An AppImage's agent says so.
desktop_entry citadel-agent-launch > "$appdir/citadel-agent.desktop"
cp "$ICON" "$appdir/citadel-agent.png"
ARCH="$AI_ARCH" "$APPIMAGETOOL" --no-appstream --runtime-file "$APPIMAGE_RUNTIME" \
  "$appdir" "$APPIMAGE" >"$work/appimagetool.log" 2>&1 \
  || { cat "$work/appimagetool.log" >&2; exit 1; }
chmod 0755 "$APPIMAGE"
echo "built: $APPIMAGE"
