#!/bin/sh
# The agent client (citadel-internal-service/typescript-client) imports the WASM glue beside it.
# The committed, stamp-verified copy is citadel-workspace-client-ts/pkg/; this puts it in place.
# scripts/bootstrap.sh runs it for a clone, and validate.yml's fast-gates before the bundle build,
# which cannot resolve `../citadel_internal_service_wasm_client.js` without it.
#
# Usage: scripts/place-committed-wasm-glue.sh [<another directory to put it in>...]
set -eu
cd "$(git rev-parse --show-toplevel)"
for dest in citadel-internal-service/typescript-client "$@"; do
  mkdir -p "$dest"
  for f in citadel_internal_service_wasm_client.js citadel_internal_service_wasm_client.d.ts \
           citadel_internal_service_wasm_client_bg.wasm citadel_internal_service_wasm_client_bg.wasm.d.ts; do
    cp "citadel-workspace-client-ts/pkg/$f" "$dest/$f"
  done
done
