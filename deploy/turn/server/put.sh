# shellcheck shell=bash
# Sourced by install.sh and install-wt.sh. DRY=yes reports instead of changing anything.
#
# put <file> <destination> <mode> <group>: copies when different, and says so by its status (0
# changed or would change, 1 the same). A dry run shows the difference, with secrets withheld.
# act <command...>: runs it, or in a dry run says it would.
DRY="${DRY:-no}"
put() {
  if cmp -s "$1" "$2"; then return 1; fi
  if [ "$DRY" = yes ]; then
    echo "would update $2 (mode $3, group $4)"
    { diff -u "$2" "$1" 2>/dev/null || [ -e "$2" ] || diff -u /dev/null "$1"; } \
      | sed -E 's/^([-+].*secret[^=]*=).*/\1(withheld)/I' || true
    return 0
  fi
  install -D -o root -g "$4" -m "$3" "$1" "$2"
  echo "updated $2"
}
act() {
  if [ "$DRY" = yes ]; then echo "would run: $*"; else "$@"; fi
}
