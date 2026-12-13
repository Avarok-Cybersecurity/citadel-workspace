#!/usr/bin/env bash
# Lays out the E2E page's static root from built artifacts (docs/IN-PAGE-AGENT-EVIDENCE.md).
# Usage: assemble.sh <root> <agent-pkg dir> <client-pkg dir>
#   agent-pkg:  wasm-pack build citadel-internal-service-wasm-agent --target web
#   client-pkg: wasm-pack build citadel-internal-service-wasm-client --target web
# The transport is typescript-client's compiled dist/transport (npm run build there first).
set -euo pipefail
root=$1 agent_pkg=$2 client_pkg=$3
here=$(cd "$(dirname "$0")" && pwd)
dist="$here/../../typescript-client/dist/transport"
for need in "$agent_pkg/citadel_internal_service_wasm_agent.js" "$client_pkg/citadel_internal_service_wasm_client.js" "$dist/agent-transport.js"; do
    [ -f "$need" ] || { echo "missing $need" >&2; exit 2; }
done
rm -rf "$root/e2e"
mkdir -p "$root/e2e/worker" "$root/e2e/transport"
cp "$here/index.html" "$here/page.js" "$here/page-files.js" "$here/page-installed.js" "$root/e2e/"
cp "$here/../worker/agent-worker.js" "$root/e2e/worker/"
cp -R "$agent_pkg" "$root/e2e/worker/agent-pkg"
cp -R "$client_pkg" "$root/e2e/client-pkg"
cp "$dist"/*.js "$root/e2e/transport/"
rm -f "$root/e2e/transport/"*.test.js
echo "assembled $root/e2e"
