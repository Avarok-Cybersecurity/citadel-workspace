# shellcheck shell=bash
# hdiutil, run again when macOS answers "Resource busy", and only then.
#
# On GitHub's macOS runners `hdiutil create`, `attach` and `detach` now and then fail with
# "Resource busy" while diskarbitrationd or XProtect still holds the device: Deploy for 679e46f1
# (2026-12-07) lost its Citadel-Agent.dmg leg to `hdiutil: create failed - Resource busy`. That
# named transient is retried, up to DISK_IMAGE_ATTEMPTS runs with doubling pauses (2+4+8+16 s at
# most); any other failure is returned at once, unchanged, because retrying it would only hide it.
# apps/macos-agent/UpdateSteps.swift applies the same rule to the updater's own hdiutil calls.
#
# Sourced by the scripts that build and check the disk image. Usage:
#   retry_while_busy <command...>      any command whose failure can be hdiutil's (dmgbuild)
#   hdiutil_retrying_busy <args...>    hdiutil <args...>
#   disk_image_attach <mountpoint> <image>
#   disk_image_detach <mountpoint>

readonly DISK_IMAGE_ATTEMPTS=5
readonly DISK_IMAGE_PAUSE_SECONDS=2
readonly DISK_IMAGE_BUSY='Resource busy'

retry_while_busy() { # <command...>
  local attempt=1 status out pause
  while :; do
    status=0
    out=$("$@" 2>&1) || status=$?
    [ -z "$out" ] || printf '%s\n' "$out"
    [ "$status" -ne 0 ] || return 0
    case "$out" in
    *"$DISK_IMAGE_BUSY"*) ;;
    *) return "$status" ;;
    esac
    if [ "$attempt" -ge "$DISK_IMAGE_ATTEMPTS" ]; then
      echo "::error::still busy after $DISK_IMAGE_ATTEMPTS attempts: $*" >&2
      return "$status"
    fi
    pause=$((DISK_IMAGE_PAUSE_SECONDS << (attempt - 1)))
    echo "$1: $DISK_IMAGE_BUSY (attempt $attempt/$DISK_IMAGE_ATTEMPTS); again in ${pause}s" >&2
    sleep "$pause"
    attempt=$((attempt + 1))
  done
}

hdiutil_retrying_busy() { retry_while_busy hdiutil "$@"; }

disk_image_detach_stale() { # <mountpoint> : forces off an image a run before us left mounted there
  if hdiutil info | awk -F'\t' -v m="$1" '$NF == m { found = 1 } END { exit !found }'; then
    hdiutil_retrying_busy detach -force "$1"
  fi
}

disk_image_attach() { # <mountpoint> <image> : read-only, out of Finder's sight
  disk_image_detach_stale "$1"
  hdiutil_retrying_busy attach -quiet -nobrowse -readonly -mountpoint "$1" "$2"
}

disk_image_detach() { hdiutil_retrying_busy detach -quiet "$1"; }
