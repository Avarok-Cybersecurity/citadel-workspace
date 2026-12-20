#!/usr/bin/env bash
# Proves the Linux agent runs on distributions older than the machine that built it.
#
#   scripts/smoke-linux-portability.sh <citadel-agent binary>
#
# agent-v0.7.0 was linked against the build runner's glibc 2.38: on Ubuntu 22.04 LTS (2.35)
# and Debian 12 (2.36) it exited "GLIBC_2.38 not found", after a .deb that declared no libc
# version had installed without complaint. The agent is now a static musl binary; this checks
# that it is one, and that it starts on each image below, which is what a person installing
# it on one of those systems needs.
#
# Needs docker. The images are the oldest still-supported releases of the distributions the
# download page names, plus Alpine, which has no glibc at all.
set -euo pipefail
BIN="$(readlink -f "${1:?usage: smoke-linux-portability.sh <citadel-agent binary>}")"
[ -f "$BIN" ] || { echo "::error::no such binary: $BIN" >&2; exit 1; }

# `file` is the portable way to ask; ldd's output for a static binary differs between libcs.
case "$(file -b "$BIN")" in
  *"statically linked"*|*"static-pie linked"*) echo "ok static: $(file -b "$BIN" | cut -d, -f1-2)" ;;
  *) echo "::error::$BIN is dynamically linked; it runs only where the build machine's libc is: $(file -b "$BIN")" >&2; exit 1 ;;
esac

# Our GHCR copies of those images (.github/workflows/copy-ci-base-images.yml), by digest.
IMAGES=(
  ghcr.io/avarok-cybersecurity/ci-base/ubuntu:20.04@sha256:8feb4d8ca5354def3d8fce243717141ce31e2c428701f6682bd2fafe15388214
  ghcr.io/avarok-cybersecurity/ci-base/ubuntu:22.04@sha256:f8094bc50f643efc04935a4bc01e4050c7e117cfaefc6653c8215aa876f7762f
  ghcr.io/avarok-cybersecurity/ci-base/debian:11@sha256:6f519a81440354a85eb592c5f32109ab80605f6b892455983a6f618bf87fabe9
  ghcr.io/avarok-cybersecurity/ci-base/debian:12@sha256:b67460dbc208490b4a9bc304fbf64bdbba683ac535343686e2fe5639eeffd9e6
  ghcr.io/avarok-cybersecurity/ci-base/alpine:3.20@sha256:d9e853e87e55526f6b2917df91a2115c36dd7c696a35be12163d44e6e2a4b6bc
)
for image in "${IMAGES[@]}"; do
  # Pulled first and quietly, so what is captured below is the agent's own output, not
  # docker's pull progress (which printed as the "version" on the first CI run).
  docker pull -q --platform linux/amd64 "$image" >/dev/null
  if out="$(docker run --rm --platform linux/amd64 -v "$BIN:/citadel-agent:ro" "$image" /citadel-agent --version 2>&1)" \
      && [[ "$out" =~ ^citadel-agent\ [0-9]+\.[0-9]+\.[0-9]+$ ]]; then
    echo "ok $image: $out"
  else
    echo "::error::the agent does not start on $image: $out" >&2
    exit 1
  fi
done
