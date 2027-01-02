#!/usr/bin/env bash
# The macOS and Linux agent as it ships: the release build with this repository's source-path
# remapping (scripts/lib/remap-paths.mjs), then the shipped-artefact gate on the binary it
# produced. One script for the release legs (.github/actions/build-agent) and the PR job
# (validate.yml's unix-agents), so a PR builds exactly what the release gate will judge.
# scripts/build-agent-windows.ps1 is the Windows counterpart.
#
#   scripts/build-agent-unix.sh <target-triple> [--vpn-preview]
#
# --vpn-preview: the agent with the VPN in it, for .github/workflows/vpn-linux.yml alone, which
# publishes nothing. It leaves self-update out: a preview must not replace itself with the released
# agent, which has no VPN (scripts/check-releases-have-no-vpn.mjs holds every other caller to one
# argument).
set -euo pipefail

usage="usage: build-agent-unix.sh <target-triple> [--vpn-preview]"
target="${1:?$usage}"
case "$#:${2:-}" in 1:) preview= ;; 2:--vpn-preview) preview=yes ;; *) echo "$usage" >&2; exit 2 ;; esac

# native-dialogs: the PickFile request opens the OS file dialog (reported to the UI in the
# greeting as native_picker). Linux goes through the desktop portal (rfd's xdg-portal backend,
# no GTK needed). macOS stays off: rfd panics there ("NonWindowed environment ... thread
# different than main") and the agent's panic hook then exits the whole agent. Verified by
# sending PickFile to a macOS build.
features=vendored,self-update
case "$(uname -s)" in
  Linux) features="$features,native-dialogs" ;;
  Darwin) ;;
  *) echo "build-agent-unix.sh: unsupported host $(uname -s)" >&2; exit 1 ;;
esac

# What this file names is what ships (scripts/check-vpn-builds-agree.mjs reads it here), and the
# VPN's one switch for the Linux release: `vpn` beside native-dialogs above builds the helper too
# (below), and the .deb then carries it (.github/actions/linux-agent-packages).
# shellcheck source=lib/vpn-preview-features.sh
if [ -n "$preview" ]; then . scripts/lib/vpn-preview-features.sh; fi

# Source paths mapped: agent-v0.13.0 carried 6,318 /Users/runner/.cargo/... strings. rustc's
# flags name this directory's toolchain, whose std sources they map. Each is assigned before it
# is exported, so a failure stops the script.
remap="$(node scripts/remap-path-env.mjs --toolchain-dir . "$target")"
export "${remap?}"
for mode in --cflags --cxxflags; do
  remap="$(node scripts/remap-path-env.mjs $mode "$target")"
  export "${remap?}"
done

# One macOS version for rustc and every C compiler, the app bundle's minimum, whatever the
# builder's shell exports (scripts/lib/macos-deployment-target.mjs says what a stray one cost).
case "$target" in
  *-apple-darwin)
    deployment="$(node scripts/macos-deployment-target-env.mjs "$target")"
    export "${deployment?}"
    ;;
esac

node scripts/check-agent-has-no-test-features.mjs "$target" "$features"
cargo build --release --target "$target" -p citadel-workspace-internal-service \
  --bin citadel-workspace-internal-service --features "$features"

# Vendored OpenSSL compiles its install prefix in (ENGINESDIR, MODULESDIR): a C configure path no
# compiler flag maps, under the checkout, which is under /home/runner on Linux.
node scripts/check-no-home-paths-shipped.mjs \
  --allow-under "$PWD/target/$target/release/build/openssl-sys/" \
  "target/$target/release/citadel-workspace-internal-service"

# The VPN code is in the binary exactly when the build turned `vpn` on (docs/plans/vpn/09-build-flag.md
# §9.4): citadel_proto's VPN_MARKER is compiled in with the feature and nowhere else.
node citadel-protocol/ci/vpn-build-flag.mjs scan --native --built-with "$features" \
  "target/$target/release/citadel-workspace-internal-service"

case "$target,$features," in
  *-linux-*,vpn,*) scripts/build-vpn-helper.sh "$target" ;;
esac
