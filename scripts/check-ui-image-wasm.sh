#!/usr/bin/env bash
# The UI image serves the committed WASM packages. Run on the image a PR builds (validate.yml) and
# on the one about to be published (publish-images.yml).
#
# Usage: scripts/check-ui-image-wasm.sh <image-ref>
set -euo pipefail
IMAGE="${1:?usage: check-ui-image-wasm.sh <image-ref>}"
out="$(mktemp -d)"
ctr="$(docker create "$IMAGE")"
trap 'docker rm -f "$ctr" >/dev/null; rm -rf "$out"' EXIT
docker cp --quiet "$ctr:/usr/share/nginx/html" "$out/html"
node "$(dirname "$0")/check-shipped-wasm-is-the-committed-pkg.mjs" --expect client,agent "$out/html"
