/**
 * Which WASM packages a page is served, and whether they are the committed ones. Pure.
 *
 * Two builds of one source were in use at once: CI tested and the image published one (rustc
 * 1.92.0, from the sync container) while the live site served the committed one (rustc 1.100.0).
 * Every directory a page is tested or served from is therefore held to the committed bytes.
 */
export const PACKAGES = {
  client: { committed: 'citadel-workspace-client-ts/pkg/citadel_internal_service_wasm_client_bg.wasm', stem: 'citadel_internal_service_wasm_client_bg' },
  agent: { committed: 'citadel-workspace-client-ts/agent-pkg/citadel_internal_service_wasm_agent_bg.wasm', stem: 'citadel_internal_service_wasm_agent_bg' },
};

/** The package a served file is a copy of, or undefined. Vite inserts `-<hash>` before the extension. */
export function packageOf(fileName) {
  return Object.keys(PACKAGES).find((name) => fileName.startsWith(PACKAGES[name].stem) && fileName.endsWith('.wasm'));
}

/**
 * @param {Record<string, string>} committed package -> git blob id at HEAD, for each expected one
 * @param {{ dir: string, files: { path: string, pkg: string, blob: string }[] }[]} dirs
 * @returns {string[]} what is wrong; empty when every directory ships exactly the committed bytes
 */
export function shippedWasmFailures(committed, dirs) {
  return dirs.flatMap(({ dir, files }) => Object.entries(committed).flatMap(([pkg, blob]) => {
    const copies = files.filter((f) => f.pkg === pkg);
    if (copies.length === 0) return [`${dir} holds no copy of the ${pkg} package, so nothing was compared`];
    return copies.filter((f) => f.blob !== blob).map((f) => `${f.path} is git blob ${f.blob}; the committed ${pkg} package is ${blob}`);
  }));
}
