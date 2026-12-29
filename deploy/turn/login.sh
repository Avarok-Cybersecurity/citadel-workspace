# shellcheck shell=bash
# Sourced by setup.sh and vpn-proof-run.sh, from this directory, with ID set and fail() defined:
# the key-only login to inventory.json's server $ID.
ADDRESS="$(node -p 'const s = require("./inventory.json").servers.find((s) => s.id === process.argv[1]); if (!s) throw new Error("no such server"); s.ipv4' "$ID")" \
  || fail "no server $ID in inventory.json"
LOGIN="ubuntu@$ADDRESS"
KEYS_ONLY=(-o BatchMode=yes -o PreferredAuthentications=publickey -o ConnectTimeout=15 -o StrictHostKeyChecking=accept-new)
# A connection of its own, never one already open: the proof that someone new can still get in.
fresh() { ssh "${KEYS_ONLY[@]}" -o ControlMaster=no -o ControlPath=none "$LOGIN" "$@"; }
