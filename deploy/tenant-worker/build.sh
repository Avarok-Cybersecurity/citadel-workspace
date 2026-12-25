#!/usr/bin/env bash
# Build both wasm crates. wasm-pack, not wrangler, owns the build (see wrangler.toml).
set -euo pipefail
cd "$(dirname "$0")"
PROFILE="${PROFILE:---release}"
# Source paths mapped (scripts/lib/remap-paths.mjs), so the wasm carries no build machine's home.
REMAP_ENV="$(node ../../scripts/remap-path-env.mjs --toolchain-dir . wasm32-unknown-unknown)"
export "$REMAP_ENV"
# `vpn`: the hosted server advertises members' VPN servers and lets VPN ride a direct path. An agent
# built with it needs a server built with it (scripts/check-vpn-builds-agree.mjs).
features=vpn
wasm-pack build server-wasm --target web "$PROFILE" --out-dir pkg --no-typescript -- --features "$features"
node ../../citadel-protocol/ci/vpn-build-flag.mjs scan --wasm --built-with "$features" server-wasm/pkg/citadel_tenant_server_wasm_bg.wasm
# One wasm instance per Durable Object, not per isolate: see make-instance-factory.mjs.
node make-instance-factory.mjs server-wasm/pkg/citadel_tenant_server_wasm.js server-wasm/pkg/instance.mjs
wasm-pack build proof-client --target nodejs "$PROFILE" --out-dir pkg --no-typescript
node ../../scripts/check-no-home-paths-shipped.mjs server-wasm/pkg/*.wasm proof-client/pkg/*.wasm
