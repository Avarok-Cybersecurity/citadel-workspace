/**
 * The wasm32 compile checks preflight runs. Pure.
 *
 *  - `rust wasm target compiles`: a cfg slip in ILM built on native, passed 71 tests and clippy,
 *    and could not build for wasm32 at all. `cargo check` on the wasm CLIENT crate, not ILM
 *    (uuid's randomness feature comes from the client), and a check, not a wasm-pack build.
 *  - `protocol compiles for wasm32`: citadel_proto denies `variant_size_differences`, and a slice
 *    reference is 8 bytes on wasm32 but 16 on native, so an enum that compiled natively did not
 *    compile for the page (reattach v3's `Carried`, 2026-12-18). The agent's client crate does not
 *    build the protocol, no hook did, and CI builds it for wasm32 only on a pull request, so a
 *    branch pushed for another lane to fold carried it unseen. Selected by any change under
 *    citadel-protocol/ (`reads`).
 */
import { join } from 'node:path';

const WASM = 'wasm32-unknown-unknown';

/** @param {string} root the repository @param {string} agent the agent's cargo workspace */
export function wasmChecks(root, agent) {
  return [
    {
      name: 'rust wasm target compiles',
      cmd: 'cargo',
      args: ['check', '-p', 'citadel-internal-service-wasm-client', '--target', WASM],
      cwd: agent,
      env: {},
      tiers: new Set(['rust:agent']),
    },
    {
      name: 'protocol compiles for wasm32',
      cmd: 'cargo',
      args: ['check', '--locked', '-p', 'citadel_proto', '-p', 'citadel_sdk', '--target', WASM],
      cwd: join(root, 'citadel-protocol'),
      env: {},
      tiers: new Set(['not-pre-commit']),
      reads: ['citadel-protocol'],
    },
  ];
}
