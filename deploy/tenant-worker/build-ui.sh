#!/usr/bin/env bash
# Builds the UI's production bundle into ui-dist/, the directory wrangler.toml's [assets] serves.
# ui-dist/ is build output: gitignored, never committed, rebuilt by every deploy (deploy.sh).
#
# Builds citadel-workspaces/ (the UI) as the checked-out commit has it, with the
# agent's typescript-client beside it. Needs Node >= 22.
#
# The steps are the production Docker image's (docker/ui/Dockerfile, build stage), which also
# builds in the repo's npm workspace: the root lockfile, the two client packages built before the
# UI that imports them, then `vite build`.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"
UI="$ROOT/citadel-workspaces"
TS_CLIENT="$ROOT/citadel-internal-service/typescript-client"
WS_CLIENT="$ROOT/citadel-workspace-client-ts"
OUT="$HERE/ui-dist"

fail() { echo "build-ui: $*" >&2; exit 1; }

for pkg in "$UI" "$TS_CLIENT" "$WS_CLIENT"; do
  [ -f "$pkg/package.json" ] || fail "$pkg is missing from this checkout"
done

# The browser's WASM client: the tracked, source-stamped build in citadel-workspace-client-ts/pkg,
# the binary CI tests against (WASM_PKG_SOURCE=committed). sync-wasm-clients.sh rebuilds it from source;
# this copies it to the two places the build reads it from, as that script does -- the
# typescript-client imports the JS glue, and the page fetches /wasm/*_bg.wasm at runtime.
WASM_PKG="$WS_CLIENT/pkg"
WASM_FILES=(
  citadel_internal_service_wasm_client.js
  citadel_internal_service_wasm_client.d.ts
  citadel_internal_service_wasm_client_bg.wasm
  citadel_internal_service_wasm_client_bg.wasm.d.ts
)
for f in "${WASM_FILES[@]}"; do [ -s "$WASM_PKG/$f" ] || fail "$WASM_PKG/$f is missing"; done
mkdir -p "$UI/public/wasm"
for f in "${WASM_FILES[@]}"; do cp "$WASM_PKG/$f" "$TS_CLIENT/$f"; cp "$WASM_PKG/$f" "$UI/public/wasm/$f"; done

(cd "$ROOT" && npm ci --no-audit --no-fund)
(cd "$TS_CLIENT" && npm run build)
(cd "$WS_CLIENT" && npm run build)
(cd "$UI" && NODE_ENV=production npm run build)

# The page must ship its meta tags EMPTY: the Worker fills them in (control/ui.mjs pageMeta), and a
# tag that is missing, or already set, would silently not say what this deployment is -- a tenant
# domain baked into the bundle would be production's on staging.
for name in citadel-loopback-agent citadel-loopback-bridge citadel-default-server citadel-control-plane citadel-tenant-domain citadel-turnstile-site-key citadel-deployment citadel-billing citadel-staging-proof-salt; do
  grep -q "name=\"$name\" content=\"\"" "$UI/dist/index.html" || fail "dist/index.html has no empty <meta name=\"$name\">"
done
# The pq-oauth consent pop-up asks its own host whether sign-in needs a human check (control-plane tag),
# and its in-page agent takes its tenant suffix from citadel-tenant-domain.
for name in citadel-control-plane citadel-pairing-origin citadel-tenant-domain; do
  grep -q "name=\"$name\" content=\"\"" "$UI/dist/oauth-consent.html" || fail "dist/oauth-consent.html has no empty <meta name=\"$name\">"
done
[ -s "$UI/dist/wasm/citadel_internal_service_wasm_client_bg.wasm" ] || fail "dist/ has no WASM client"
# This release's kill switch reaches /version.json, so pages on an older build reload.
node "$HERE/assert-version-manifest.mjs" "$UI" || fail "dist/version.json does not carry this release's minimum build"

rm -rf "$OUT"
cp -R "$UI/dist" "$OUT"
# What is about to be uploaded is what CI tested.
node "$ROOT/scripts/check-shipped-wasm-is-the-committed-pkg.mjs" --expect client,agent "$OUT" || fail "ui-dist/ does not ship the committed WASM"
echo "build-ui: $(find "$OUT" -type f | wc -l | tr -d ' ') files in $OUT (commit $(git -C "$UI" rev-parse --short HEAD))"
