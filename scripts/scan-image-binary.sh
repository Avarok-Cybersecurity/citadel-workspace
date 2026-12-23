#!/usr/bin/env bash
# Usage: scan-image-binary.sh <image> <path-in-image>
# Copies one executable out of an image and runs the release scan on it
# (citadel-protocol/ci/wasm-test-surface.mjs --native): a test-only build (localhost-testing,
# or the NAT lab's nat-lab) leaves a marker, and an image that ships one fails here. Shared by
# the PR gate (validate.yml) and the release gate (publish-images.yml), so they read the same.
set -euo pipefail
image="${1:?image}"
path="${2:?path in the image}"
scratch="$(mktemp -d)"
name="scan-$$"
trap 'docker rm "$name" > /dev/null 2>&1 || true; rm -rf "${scratch:?}"' EXIT
docker create --name "$name" "$image" > /dev/null
docker cp "$name:$path" "$scratch/binary"
node "$(dirname "$0")/../citadel-protocol/ci/wasm-test-surface.mjs" --native "$scratch/binary"
echo "$image: $path holds no test surface"
