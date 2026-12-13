#!/usr/bin/env bash
# Every refusal of LOOPBACK_AGENT_ORIGIN names the fix, in every validator that makes one.
#
# The agent moved from ws://127.0.0.1:<port> to WebTransport at https://127.0.0.1:<port>. A host
# .env written before that still says ws://, and each validator refuses it -- which is right, and
# useless if the message only says the value is wrong. So each one must say the line to set,
# with the port the operator already chose. Asserted here on the real scripts:
#
#   scripts/lib/loopback-origin.sh   (deploy.sh, deploy-ui.sh, provision-tenant.sh source it)
#   scripts/deploy-ui.sh             (run with a docker stand-in that is never reached)
#   scripts/provision-tenant.sh      (--dry-run)
#   docker/ui/16-validate-runtime-vars.sh   (the UI image's start-up check, in sh)
#   deploy/tenant-worker/control/http.mjs   (the tenant Worker's config read)
set -uo pipefail
cd "$(dirname "$0")/.."

fails=0
expect() { # <what> <output> <must contain>
  if grep -qF -- "$3" <<<"$2"; then echo "  ok: $1"
  else echo "  FAIL: $1"; echo "    expected to contain: $3"; echo "    got: $2"; fails=$((fails+1)); fi
}

OLD='ws://127.0.0.1:22345'
OLD_SAYS="is the old WebSocket origin; the agent is now reached over WebTransport."

# shellcheck source=lib/loopback-origin.sh
. scripts/lib/loopback-origin.sh
out=$(loopback_origin_problem "$OLD" 'Set LOOPBACK_AGENT_ORIGIN={origin} in .env')
expect "helper: the old ws origin names the replacement with its port" "$out" "$OLD_SAYS Set LOOPBACK_AGENT_ORIGIN=https://127.0.0.1:22345 in .env."
out=$(loopback_origin_problem 'https://127.0.0.1:22345/x' 'Set LOOPBACK_AGENT_ORIGIN={origin} in .env')
expect "helper: a malformed value names the line to set" "$out" "Set LOOPBACK_AGENT_ORIGIN=https://127.0.0.1:12345 in .env"
if loopback_origin_problem 'https://127.0.0.1:22345' 'x' >/dev/null; then echo "  ok: helper accepts the WebTransport origin"
else echo "  FAIL: helper refused https://127.0.0.1:22345"; fails=$((fails+1)); fi

fake=$(mktemp -d); trap 'rm -rf "$fake"' EXIT
printf '#!/bin/sh\necho REACHED-DOCKER\nexit 1\n' > "$fake/docker"; chmod +x "$fake/docker"
out=$(env PATH="$fake:$PATH" UI_PORT=12402 LOOPBACK_AGENT_ORIGIN="$OLD" bash scripts/deploy-ui.sh sha-0123456789ab 2>&1)
expect "deploy-ui.sh names the fix" "$out" "$OLD_SAYS Set LOOPBACK_AGENT_ORIGIN=https://127.0.0.1:22345"

out=$(bash scripts/provision-tenant.sh --tenant a --topology full --loopback-origin "$OLD" --ingress nginx --domain w.example --dry-run 2>&1)
expect "provision-tenant.sh names the fix" "$out" "$OLD_SAYS Pass --loopback-origin https://127.0.0.1:22345."

out=$(env AGENT_UPSTREAM=127.0.0.1:12345 WS_PROXY_ENABLED=0 LISTEN_ADDR=0.0.0.0 LOOPBACK_AGENT_ORIGIN="$OLD" sh docker/ui/16-validate-runtime-vars.sh 2>&1)
expect "the UI image's validator names the fix" "$out" "$OLD_SAYS Set LOOPBACK_AGENT_ORIGIN=https://127.0.0.1:22345"
out=$(env AGENT_UPSTREAM=127.0.0.1:12345 WS_PROXY_ENABLED=0 LISTEN_ADDR=0.0.0.0 LOOPBACK_AGENT_ORIGIN='https://localhost:22345' sh docker/ui/16-validate-runtime-vars.sh 2>&1)
expect "the UI image's validator names the line for a malformed value" "$out" "Set LOOPBACK_AGENT_ORIGIN=https://127.0.0.1:12345"

out=$(node --input-type=module -e "
  const { loopbackOriginProblem } = await import('./deploy/tenant-worker/control/http.mjs');
  console.log(loopbackOriginProblem('$OLD'));" 2>&1)
expect "the tenant Worker names the fix" "$out" "$OLD_SAYS Set LOOPBACK_AGENT_ORIGIN = \"https://127.0.0.1:22345\" in wrangler.toml [vars]."

if [ "$fails" -ne 0 ]; then echo "FAIL: $fails assertion(s)"; exit 1; fi
echo "loopback origin: every validator names the fix, with the operator's own port."
