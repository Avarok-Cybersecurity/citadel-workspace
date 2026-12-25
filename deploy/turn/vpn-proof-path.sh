#!/usr/bin/env bash
# Can the VPN proof's two relays reach each other directly, as their agents' hole punch needs?
# `vpn-proof-run.sh look` asks it first: the proof has no relayed fallback. Changes nothing.
#
# An agent's direct path is QUIC over UDP, on ports the system picks (ip_local_port_range), opened
# by both ends sending first. So each host sends to the other from one such port, both at once.
# IPv4 must pass: it is the family every punch offers. IPv6 is reported, and is not enough alone.
set -euo pipefail
cd "$(dirname "$0")"
fail() { echo "vpn-proof-path: $*" >&2; exit 1; }
SECONDS_EACH=20
# id, own IPv4, own IPv6 of the two ends; and one port of server/sysctl.conf's range for each family.
ENDS="$(node --input-type=module -e '
import { randomBytes, randomInt } from "node:crypto";
import { readFileSync } from "node:fs";
import i from "./inventory.json" with { type: "json" };
import { proofServers, readVpnProof } from "./vpn-proof-inventory.mjs";
const { exit, client } = proofServers(readVpnProof(i));
const [a, b] = [exit, client].map(({ id }) => i.servers.find((s) => s.id === id));
const [, min, max] = readFileSync("server/sysctl.conf", "utf8").match(/^net\.ipv4\.ip_local_port_range = (\d+) (\d+)$/m);
for (const family of ["ipv4", "ipv6"]) console.log(family, a.id, a[family], b.id, b[family], randomInt(Number(min), Number(max) + 1), randomBytes(12).toString("hex"));')" || fail "inventory.json names no VPN proof to check"

# shellcheck disable=SC2034 # ID is read by login.sh
end() { (ID="$1"; . ./login.sh; fresh "python3 - $2 $3 $4 $5 $SECONDS_EACH" < server/vpn-proof-path.py) 2>&1; }

result=0
while read -r family a a_ip b b_ip port token; do
  out="$(mktemp)"
  end "$a" "$a_ip" "$b_ip" "$port" "$token" > "$out" & one=$!
  b_said="$(end "$b" "$b_ip" "$a_ip" "$port" "$token")" && b_ok=1 || b_ok=0
  wait "$one" && a_ok=1 || a_ok=0
  a_said="$(cat "$out")"; rm -f "$out"
  if [ "$a_ok$b_ok" = 11 ]; then
    echo "$family: $a and $b reach each other directly on UDP"
  else
    echo "$family: BLOCKED: $a ${a_said:-said nothing}; $b ${b_said:-said nothing}"
    [ "$family" != ipv4 ] || result=1
  fi
done <<<"$ENDS"
[ "$result" = 0 ] || fail "the agents cannot form their direct path, and there is no relay to fall back on: the tunnel would not come up"
