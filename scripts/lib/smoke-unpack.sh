# shellcheck shell=bash
# Sourced by scripts/smoke-agent.sh: unpacks ARCHIVE into WORK as a user would, sets BIN,
# and checks the archive carries the README and the binary its mode bit.
case "$ARCHIVE" in
  # Windows's own tar, which reads zips and is on every Windows 10 and later: GitHub's Windows image
  # dropped `unzip` (Deploy run 48693976238), and nothing a user has provides it either.
  *.zip)    "$(cygpath -S)/tar.exe" -xf "$(cygpath -w "$ARCHIVE")" -C "$(cygpath -w "$WORK")"
            BIN="$WORK/citadel-agent.exe" ;;
  *.tar.gz) tar -xzf "$ARCHIVE" -C "$WORK"; BIN="$WORK/citadel-agent" ;;
  # Mounted and copied out, as a user drags it out of the window; run from the image it would work
  # even if the copy lost its mode bit, which is the thing being checked.
  # The agent inside the app, which is what the app runs; the app itself is smoke-macos-app.sh's.
  *.dmg)    # shellcheck source=scripts/lib/disk-image-busy.sh
            . "$LIB/disk-image-busy.sh"
            disk_image_attach "$WORK/mnt" "$ARCHIVE"
            ditto "$WORK/mnt/Citadel Agent.app/Contents/MacOS/citadel-agent" "$WORK/citadel-agent"
            disk_image_detach "$WORK/mnt"; BIN="$WORK/citadel-agent" ;;
  *)        echo "::error::unknown archive type: $ARCHIVE" >&2; exit 1 ;;
esac

[ -f "$BIN" ]            || { echo "::error::archive has no $(basename "$BIN")" >&2; ls -la "$WORK" >&2; exit 1; }
# The app needs no README: it passes the flags itself. Every archive does.
[ -f "$WORK/README.md" ] || [[ "$ARCHIVE" == *.dmg ]] || { echo "::error::archive ships no README; a user gets a bare binary with a required flag and no way to know it" >&2; exit 1; }
# Windows has no executable bit; the check is meaningful only where it exists.
case "$ARCHIVE" in
  *.tar.gz|*.dmg) [ -x "$BIN" ] || { echo "::error::citadel-agent is not executable — packaging dropped the mode bit" >&2; exit 1; } ;;
esac
