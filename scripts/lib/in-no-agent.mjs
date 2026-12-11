/**
 * What no agent reads of the inputs agent-release-state.mjs lists, as git pathspecs: named one by
 * one, so that anything new in citadel-internal-service counts. A page-only change there used to
 * ask for a release of an agent with nothing new in it.
 *
 * The installed agent, its Docker image and the in-page agent's WASM read one thing of
 * typescript-client: src/types, hashed into every binary (citadel-internal-service-types
 * build_types_hash.rs). Cargo's own records of what those builds read (its .d files and the build
 * scripts' rerun-if-changed) name nothing else of it, and nothing of the E2E's page. Of the
 * messaging layer's tests/ folder they name nothing either: only its own test binaries read it.
 */
export const IN_NO_AGENT = [
  ":(exclude,glob)citadel-internal-service/typescript-client/src/*.ts", // not its folders
  ":(exclude)citadel-internal-service/typescript-client/src/transport",
  ":(exclude)citadel-internal-service/citadel-internal-service-wasm-agent/e2e",
  ":(exclude)citadel-internal-service/intersession-layer-messaging/tests",
];
