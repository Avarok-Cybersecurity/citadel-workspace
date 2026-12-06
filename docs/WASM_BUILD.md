# WASM Client Build Process

This document describes the automated WASM client build process for the Citadel Workspace project.

## Overview

The `citadel-workspace-internal-service` crate includes a `build.rs` script that automatically:

1. Builds the WASM client from `citadel-internal-service-wasm-client`
2. Copies the built files to the appropriate locations in the workspace
3. Generates and copies TypeScript type definitions

## Automatic Building

The build script rebuilds the WASM client only when asked, because it overwrites
tracked files (`citadel-workspace-client-ts/pkg`, the committed CI binary). A plain
`cargo check`, `cargo build` or `cargo test` leaves them alone:

```bash
cd citadel-workspace/citadel-workspace-internal-service
CITADEL_BUILD_WASM=1 cargo build
```

## Build Configuration

### Environment Variables

- `CITADEL_BUILD_WASM=1`: Required for the build script to build and copy anything
- `SKIP_WASM_BUILD`: Skips WASM building even when `CITADEL_BUILD_WASM=1` is set
- `FORCE_WASM_BUILD`: Set this to force WASM building in release mode
- `PROFILE`: Automatically set by Cargo (debug/release)

### Examples

```bash
# Normal build (touches no tracked file)
cargo build

# Rebuild WASM in debug mode and copy it out
CITADEL_BUILD_WASM=1 cargo build

# Rebuild WASM in release mode
CITADEL_BUILD_WASM=1 FORCE_WASM_BUILD=1 cargo build --release
```

## Prerequisites

- `wasm-pack` must be installed:
  ```bash
  curl https://rustwasm.github.io/wasm-pack/installer/init.sh -sSf | sh
  ```

- Both repositories must be checked out side by side:
  ```
  parent-directory/
  ├── citadel-workspace/
  └── citadel-internal-service/
  ```

## Output Locations

The built WASM files are copied to:

1. `citadel-workspace/citadel-workspaces/public/wasm/` - For the web UI
2. `citadel-workspace/citadel-workspace-client-ts/pkg/` - For the TypeScript client

TypeScript type definitions are copied to:
- `citadel-workspace/citadel-workspace-client-ts/src/types/`

## Troubleshooting

### WASM build fails

1. Ensure `wasm-pack` is installed
2. Check that both repositories are at the same level
3. Verify you have the latest Rust toolchain

### Types not updating

1. Ensure `generate_types.sh` exists in citadel-internal-service
2. Check that the script has execute permissions
3. Verify `ts-rs` is properly configured in the Rust crates

### Build skipped unexpectedly

Check that `CITADEL_BUILD_WASM=1` is set, that `SKIP_WASM_BUILD` is not, and that a release build also sets `FORCE_WASM_BUILD`.