#!/usr/bin/env bash
# Copies a relay's shared secret from the server into the GitHub secret
# TURN_SECRET_<ID>, through a pipe: it is never printed and never in a file here. The turn-secrets
# workflow then puts it in the Worker, and turn-check uses it to test the relays.
#
#   ./share-secret.sh <id>
set -euo pipefail
cd "$(dirname "$0")"
ID="${1:?usage: ./share-secret.sh <id>}"
ADDRESS="$(node -p 'require("./inventory.json").servers.find((s) => s.id === process.argv[1]).ipv4' "$ID")"
NAME="TURN_SECRET_$(tr '[:lower:]' '[:upper:]' <<<"$ID")"
# Checked on the way through, so a failed login cannot store an empty secret.
ssh -o BatchMode=yes "ubuntu@$ADDRESS" 'sudo -n cat /etc/turn/secret' \
  | node -e 'let s=""; process.stdin.on("data",(d)=>(s+=d)).on("end",()=>{s=s.trim(); if(!/^[0-9a-f]{64}$/.test(s)){console.error("the server gave no secret"); process.exit(1)} process.stdout.write(s)})' \
  | { IFS= read -r secret || [ -n "$secret" ] || exit 1; printf '%s' "$secret" | gh secret set "$NAME" --repo Avarok-Cybersecurity/citadel-workspace; }
