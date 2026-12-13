# shellcheck shell=bash
# The hosted page's loopback agent origin: what it must be, and what to say when it is not.
#
# Sourced by deploy.sh, scripts/deploy-ui.sh and scripts/provision-tenant.sh, so the three host-side
# refusals say the same thing. The container's own validator (docker/ui/16-validate-runtime-vars.sh)
# carries the same rule in sh, since the image does not ship this file; the page's shape is
# LOOPBACK_ORIGIN_SHAPE in citadel-workspaces/src/lib/websocket-service/resolve-url.ts.
#
# The agent is reached over WebTransport at https://127.0.0.1:<port> (CONTRACT: loopback
# WebTransport v1). Before that it was ws://127.0.0.1:<port>, and a host .env written then still
# says so: that value gets its own message, naming the replacement with the same port.

# The released agent's port, suggested when a malformed value names none we can keep.
LOOPBACK_ORIGIN_RELEASED_PORT=12345

# loopback_origin_problem VALUE FIX
#   Prints nothing and returns 0 when VALUE is exactly https://127.0.0.1:<port>.
#   Otherwise prints one line saying what is wrong and returns 1. FIX is the instruction to finish
#   it with, where {origin} is replaced by the origin to use, e.g.
#   'Set LOOPBACK_AGENT_ORIGIN={origin} in .env'.
loopback_origin_problem() {
  local value="$1" fix="$2" port
  if grep -Eq '^https://127\.0\.0\.1:[1-9][0-9]{0,4}$' <<<"$value"; then
    return 0
  fi
  port="$(sed -nE 's#^wss?://(127\.0\.0\.1|localhost):([1-9][0-9]{0,4})/?$#\2#p' <<<"$value")"
  if [ -n "$port" ]; then
    echo "'$value' is the old WebSocket origin; the agent is now reached over WebTransport. ${fix//\{origin\}/https://127.0.0.1:$port}."
  else
    echo "'$value' must be exactly https://127.0.0.1:<port>, with no path. ${fix//\{origin\}/https://127.0.0.1:$LOOPBACK_ORIGIN_RELEASED_PORT} (the released agent's port)."
  fi
  return 1
}
