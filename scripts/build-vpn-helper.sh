#!/usr/bin/env bash
# The VPN's privileged helper as the Linux .deb carries it: the release build, static like the agent,
# with the same source-path remapping and the same check for the build machine's home.
#
#   scripts/build-vpn-helper.sh <target-triple>
#
# Run by scripts/build-agent-unix.sh for an agent it builds with `vpn`, and by nothing else: an agent
# and the helper it talks to are of one commit. Writes
# citadel-internal-service/target/<target-triple>/release/citadel-vpn-helper.
set -euo pipefail

target="${1:?usage: build-vpn-helper.sh <target-triple>}"
case "$target" in
  *-linux-musl) ;;
  *) echo "build-vpn-helper.sh: only the Linux packages carry a helper built here, not $target" >&2; exit 1 ;;
esac

remap="$(node scripts/remap-path-env.mjs --toolchain-dir citadel-internal-service "$target")"
export "${remap?}"
(
  cd citadel-internal-service
  rustup target add "$target"
  cargo build --release --locked --target "$target" -p citadel-vpn-helper
)
helper="citadel-internal-service/target/$target/release/citadel-vpn-helper"
case "$(file -b "$helper")" in
  *"statically linked"* | *"static-pie linked"*) ;;
  *) echo "build-vpn-helper.sh: $helper needs libraries of the machine it lands on: $(file -b "$helper")" >&2; exit 1 ;;
esac
node scripts/check-no-home-paths-shipped.mjs "$helper"
