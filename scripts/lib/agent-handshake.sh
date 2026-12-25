#!/usr/bin/env bash
# Opens a WebSocket handshake to an agent on loopback, as a browser on <origin> would, and prints
# the HTTP status: 101 when the agent accepts the origin, 403 when its allowlist refuses it, or
# `refused: <why>` when no HTTP answer came (TLS refused, connection closed).
#
#   scripts/lib/agent-handshake.sh <port> <origin>
#
# Over TLS to local.avarok.net with the certificate verified, offering what a current browser
# offers (X25519MLKEM768): that name, its compiled-in certificate and that key exchange are what a
# hosted page dials. The TCP connection goes to 127.0.0.1. Through tools/pq-handshake, never curl:
# the agent admits post-quantum key exchange alone, and curl offers none (scripts/lib/pq-handshake.sh).
# PQ_HANDSHAKE, when set, names an already built client.
set -euo pipefail
PORT="${1:?usage: agent-handshake.sh <port> <origin>}"; ORIGIN="${2:?usage: agent-handshake.sh <port> <origin>}"
# shellcheck source=scripts/lib/pq-handshake.sh
[ -n "${PQ_HANDSHAKE:-}" ] || . "$(dirname "${BASH_SOURCE[0]}")/pq-handshake.sh"
line="$("$PQ_HANDSHAKE" status local.avarok.net "$PORT" "$ORIGIN")"
case "$line" in
  "HTTP/"*) read -r _ code _ <<<"$line"; printf '%s' "$code" ;;
  *) printf '%s' "${line:-refused: no answer}" ;;
esac
