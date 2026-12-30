#!/usr/bin/env bash
# Lays out one build for the call lab: the E2E page with the call's own script beside it, and the
# native server and agent. Two builds of different commits make a call between two versions.
# Usage: assemble.sh <build dir> <agent-pkg dir> <client-pkg dir> <dir of the example binaries>
#   (../assemble.sh says where the packages come from)
set -euo pipefail
build=$1 agent_pkg=$2 client_pkg=$3 examples=$4
here=$(cd "$(dirname "$0")" && pwd)
mkdir -p "$build/root" "$build/bin"
"$here/../assemble.sh" "$build/root" "$agent_pkg" "$client_pkg"
cp "$here/call-page.js" "$build/root/e2e/"
"$here/../../../../node_modules/.bin/esbuild" "$here/picture-ladder.entry.mjs" --bundle --format=esm --log-level=warning \
    --outfile="$build/root/e2e/picture-ladder.js"
cp "$examples/e2e_server" "$examples/e2e_agent" "$build/bin/"
