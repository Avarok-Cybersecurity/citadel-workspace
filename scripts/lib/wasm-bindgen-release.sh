# shellcheck shell=bash
# The wasm-bindgen CLI from its GitHub release and nowhere else. Sourced by install-wasm-toolchain.sh.
#
# Left to wasm-pack, a failed download falls back to `cargo install wasm-bindgen-cli`, whose
# binaries record wasm-bindgen without the release's commit (`0.2.108`, not `0.2.108 (a788f58f9)`):
# a pkg twelve bytes different from the same source, and a red wasm-rebuild-diff (merge_group run
# 48584099943). The version is the one the agent's Cargo.lock resolves (crate and CLI must agree);
# the tarball must hash to scripts/wasm-toolchain.env's WASM_BINDGEN_RELEASE_SHA256; and
# regenerate-committed-pkg.sh builds with --mode no-install, so wasm-pack uses this CLI or stops.

# fetch_wasm_bindgen_release <repo root> <scratch dir>: prints the verified CLI's path, or fails naming why.
fetch_wasm_bindgen_release() {
    local root="${1:?fetch_wasm_bindgen_release needs the repository root}"
    local scratch="${2:?fetch_wasm_bindgen_release needs a scratch directory}"
    local version dir tar
    # shellcheck source=scripts/wasm-toolchain.env
    source "$root/scripts/wasm-toolchain.env"
    : "${WASM_BINDGEN_RELEASE_SHA256:?scripts/wasm-toolchain.env pins no WASM_BINDGEN_RELEASE_SHA256}"
    version="$(node --input-type=module -e '
      const { readFileSync } = await import("node:fs");
      const { lockedVersion } = await import(process.argv[1]);
      console.log(lockedVersion(readFileSync(process.argv[2], "utf8"), "wasm-bindgen"));
    ' "$root/scripts/lib/wasm-producers.mjs" "$root/citadel-internal-service/Cargo.lock" 2>&1)" \
        || { echo "::error::cannot read wasm-bindgen's version from citadel-internal-service/Cargo.lock: $version" >&2; return 1; }
    dir="wasm-bindgen-${version}-x86_64-unknown-linux-musl"
    tar="$scratch/$dir.tar.gz"
    # Bounded: five tries over transient errors, two minutes each. This fetches an artifact; it
    # is not a verdict being rerun.
    curl -sSfL --retry 5 --retry-all-errors --max-time 120 -o "$tar" \
        "https://github.com/wasm-bindgen/wasm-bindgen/releases/download/${version}/${dir}.tar.gz" \
        || { echo "::error::could not download the wasm-bindgen ${version} release; refusing to build one (a cargo-installed CLI writes different bytes)" >&2; return 1; }
    echo "${WASM_BINDGEN_RELEASE_SHA256}  ${tar}" | shasum -a 256 --check --quiet \
        || { echo "::error::the wasm-bindgen ${version} release does not hash to WASM_BINDGEN_RELEASE_SHA256 (scripts/wasm-toolchain.env); a Cargo.lock move to another wasm-bindgen must update the pin" >&2; return 1; }
    tar xzf "$tar" -C "$scratch" || return 1
    printf '%s\n' "$scratch/$dir/wasm-bindgen"
}
