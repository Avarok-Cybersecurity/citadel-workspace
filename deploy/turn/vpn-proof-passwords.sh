#!/usr/bin/env bash
# The VPN proof's two staging account passwords, made once on this machine and never printed.
#
#   ./vpn-proof-passwords.sh <dir>
#
# For each proof server <id> (inventory.json), <dir>/vpnproof-<id>.password: 24 random bytes as
# hex, mode 0600, in a directory only its owner can enter. An existing file is kept, never
# replaced: the account was registered with it. The run reads each into its environment:
#
#   export VPN_PROOF_PASSWORD_TURN1="$(cat <dir>/vpnproof-turn1.password)"
set -euo pipefail
fail() { echo "vpn-proof-passwords: $*" >&2; exit 1; }
[ $# = 1 ] || fail "usage: vpn-proof-passwords.sh <dir>"
DIR="$1"
cd "$(dirname "$0")"
[ -d "$DIR" ] || fail "$DIR is not a directory"
# GNU first: its `-f` asks about the file system, and prints that before it fails.
mode() { stat -c %a "$1" 2>/dev/null || stat -f %Lp "$1"; }
[ "$(mode "$DIR")" = 700 ] || fail "$DIR is mode $(mode "$DIR"), not 700"

ids="$(node --input-type=module -e '
import i from "./inventory.json" with { type: "json" };
import { proofServers, readVpnProof } from "./vpn-proof-inventory.mjs";
const { exit, client } = proofServers(readVpnProof(i));
console.log(exit.id, client.id);')" || fail "inventory.json names no VPN proof"

for id in $ids; do
  file="$DIR/vpnproof-$id.password"
  if [ -e "$file" ]; then
    [ "$(mode "$file")" = 600 ] || fail "$file is mode $(mode "$file"), not 600"
    [ -s "$file" ] || fail "$file is empty"
    echo "vpnproof-$id: kept"
    continue
  fi
  tmp="$(umask 077; mktemp "$DIR/.vpnproof-$id.XXXXXX")"
  openssl rand -hex 24 > "$tmp" || { rm -f "$tmp"; fail "openssl could not make a password"; }
  mv "$tmp" "$file"
  echo "vpnproof-$id: made"
done
