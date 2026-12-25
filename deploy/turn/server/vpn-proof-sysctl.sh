#!/usr/bin/env bash
# The forwarding and router-advertisement switches the VPN proof may change (docs/plans/vpn/07
# §7.5, 18), recorded before anything changes and put back exactly. Run by install-vpn-proof.sh.
#
#   vpn-proof-sysctl.sh <proc-sys> <uplink> show
#   vpn-proof-sysctl.sh <proc-sys> <uplink> record <file>     once: a record that exists is kept
#   vpn-proof-sysctl.sh <proc-sys> <uplink> decide            how IPv6 forwarding can be had:
#       per-device  the kernel has force_forwarding: the exit sets it on its two devices itself
#       already     the host-wide switch is on: nothing changes, no guard
#       host-wide   set-up turns the host-wide switch on, with accept_ra 2 on the uplink and the guard
#       no-ipv6     the host has no IPv6
#   vpn-proof-sysctl.sh <proc-sys> <uplink> set <key> <value>
#   vpn-proof-sysctl.sh <proc-sys> <uplink> restore <file>    every recorded value back, then checked
#
# <proc-sys> is /proc/sys on a host. DRY=yes (put.sh's) says what it would write and writes nothing.
set -euo pipefail
[ $# -ge 3 ] || { echo "usage: vpn-proof-sysctl.sh <proc-sys> <uplink> show|record|decide|set|restore ..." >&2; exit 2; }
ROOT="$1"
UPLINK="$2"
CMD="$3"
shift 3
DRY="${DRY:?DRY is yes or no}"
[[ "$UPLINK" =~ ^[a-z0-9]{1,15}$ ]] || { echo "vpn-proof-sysctl: not a device name: $UPLINK" >&2; exit 2; }
[ -d "$ROOT/net" ] || { echo "vpn-proof-sysctl: $ROOT has no net/" >&2; exit 2; }

# Every switch either family forwards by, and every interface's router-advertisement setting:
# the host-wide IPv6 switch changes what accept_ra 1 means on all of them.
keys() {
  (
    cd "$ROOT"
    for k in net/ipv4/ip_forward net/ipv4/conf/*/forwarding net/ipv6/conf/*/forwarding net/ipv6/conf/*/accept_ra net/ipv6/conf/*/force_forwarding; do
      if [ -f "$k" ]; then echo "$k"; fi
    done
  ) | LC_ALL=C sort
}
value() { tr -d '[:space:]' < "$ROOT/$1"; }
show() { keys | while read -r k; do echo "$k $(value "$k")"; done; }

write() {
  local key="$1" new="$2" old
  [[ "$key" =~ ^net/ipv[46]/[a-z0-9_/.-]+$ ]] && [[ "$key" != *..* ]] || { echo "vpn-proof-sysctl: not a switch: $key" >&2; exit 2; }
  [[ "$new" =~ ^[0-9]+$ ]] || { echo "vpn-proof-sysctl: not a value: $new" >&2; exit 2; }
  old="$(value "$key")"
  [ "$old" != "$new" ] || return 0
  if [ "$DRY" = yes ]; then echo "would set $key: $old -> $new"; return 0; fi
  printf '%s\n' "$new" > "$ROOT/$key"
  echo "set $key: $old -> $new"
}

# The host-wide switches first: writing one rewrites every interface's, which come after.
rank() {
  case "$1" in
    net/ipv4/ip_forward | net/ipv4/conf/all/forwarding | net/ipv6/conf/all/forwarding) echo 0 ;;
    */accept_ra) echo 2 ;;
    *) echo 1 ;;
  esac
}

case "$CMD" in
  show) show ;;
  record)
    file="${1:?record <file>}"
    if [ -s "$file" ]; then echo "kept the record made when the proof was first installed ($file)"; exit 0; fi
    if [ "$DRY" = yes ]; then echo "would record, in $file:"; show | sed 's/^/  /'; exit 0; fi
    (umask 077; show > "$file.new")
    mv "$file.new" "$file"
    echo "recorded, in $file:"
    sed 's/^/  /' "$file"
    ;;
  decide)
    if [ ! -f "$ROOT/net/ipv6/conf/all/forwarding" ]; then echo no-ipv6
    elif [ -f "$ROOT/net/ipv6/conf/$UPLINK/force_forwarding" ]; then echo per-device
    elif [ "$(value net/ipv6/conf/all/forwarding)" = 1 ]; then echo already
    else echo host-wide
    fi
    ;;
  set) write "${1:?set <key> <value>}" "${2:?set <key> <value>}" ;;
  restore)
    file="${1:?restore <file>}"
    [ -s "$file" ] || { echo "vpn-proof-sysctl: no record at $file: nothing can be restored exactly" >&2; exit 1; }
    while read -r k v; do echo "$(rank "$k") $k $v"; done < "$file" | LC_ALL=C sort -s -k1,1n | while read -r _ k v; do
      # An interface the proof made (its device) is gone with it, and was never recorded.
      if [ -f "$ROOT/$k" ]; then write "$k" "$v"; fi
    done
    [ "$DRY" = yes ] && exit 0
    wrong=0
    while read -r k v; do
      if [ -f "$ROOT/$k" ] && [ "$(value "$k")" != "$v" ]; then echo "not restored: $k is $(value "$k"), recorded $v" >&2; wrong=1; fi
    done < "$file"
    [ "$wrong" = 0 ] || exit 1
    echo "every recorded switch reads its recorded value"
    ;;
  *) echo "vpn-proof-sysctl: show, record, decide, set or restore, not $CMD" >&2; exit 2 ;;
esac
