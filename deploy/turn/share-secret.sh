#!/usr/bin/env bash
# Copies a relay's shared secret from the server into the GitHub secret
# TURN_SECRET_<ID>, through a pipe: it is never printed and never in a file here. The turn-secrets
# workflow then puts it in the Worker, and turn-check uses it to test the relays.
#
#   ./share-secret.sh <id>          coturn's secret: TURN_SECRET_<ID>
#   ./share-secret.sh <id> --edge   the WebTransport edge's: WT_EDGE_SECRET_<ID>, which vouches for
#                                   the client addresses it forwards and signs its heartbeat
set -euo pipefail
cd "$(dirname "$0")"
ID="${1:?usage: ./share-secret.sh <id> [--edge]}"
case "${2:-}" in
  "") FILE=/etc/turn/secret PREFIX=TURN_SECRET_ ;;
  --edge) FILE=/etc/wt-edge/secret PREFIX=WT_EDGE_SECRET_ ;;
  *) echo "usage: ./share-secret.sh <id> [--edge]" >&2; exit 2 ;;
esac
ADDRESS="$(node -p 'require("./inventory.json").servers.find((s) => s.id === process.argv[1]).ipv4' "$ID")"
NAME="$PREFIX$(tr '[:lower:]' '[:upper:]' <<<"$ID")"
# Checked on the way through, so a failed login cannot store an empty secret.
ssh -o BatchMode=yes "ubuntu@$ADDRESS" "sudo -n cat $FILE" \
  | node -e 'let s=""; process.stdin.on("data",(d)=>(s+=d)).on("end",()=>{s=s.trim(); if(!/^[0-9a-f]{64}$/.test(s)){console.error("the server gave no secret"); process.exit(1)} process.stdout.write(s)})' \
  | { IFS= read -r secret || [ -n "$secret" ] || exit 1; printf '%s' "$secret" | gh secret set "$NAME" --repo Avarok-Cybersecurity/citadel-workspace; }
