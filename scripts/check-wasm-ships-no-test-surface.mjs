#!/usr/bin/env node
// No shipped WASM binary may hold a test surface.
//
// A test surface (citadel_proto's forwarder_probe, which drives a browser's volunteer forwarder
// from outside) compiles only under `localhost-testing` on wasm. Should a shipped build ever
// enable that feature, the surface would be in every user's page and nothing else would notice:
// the binary still works.
//
// Function names cannot show it: the shipped binaries carry no name section
// (check-wasm-ships-without-names). So each surface holds a string that names it, beginning
// MARKER, in code it runs; a build that compiled the surface holds the string in its data.
// ci/browser-store-test.sh runs this against the forwarder test it builds and requires it to
// fail, so the string is proven to reach a binary.
//
// Usage: check-wasm-ships-no-test-surface.mjs [binary...]   (default: both committed packages)
import { readFileSync } from 'node:fs';
import { PACKAGES } from './lib/shipped-wasm.mjs';

export const MARKER = 'citadel-test-surface:';

const binaries = process.argv.length > 2 ? process.argv.slice(2) : Object.values(PACKAGES).map((p) => p.committed);
const failures = binaries.flatMap((binary) => {
  const bytes = readFileSync(binary);
  if (bytes.length < 8 || bytes.readUInt32BE(0) !== 0x0061736d) return [`${binary} is not a WASM module`];
  const at = bytes.indexOf(MARKER);
  if (at < 0) return [];
  const found = /^[\w:-]+/.exec(bytes.subarray(at, at + 80).toString('latin1'))[0];
  return [`${binary} holds a test surface ("${found}"): a localhost-testing build was shipped`];
});
if (failures.length > 0) {
  failures.forEach((f) => console.error(`FAIL: ${f}`));
  process.exit(1);
}
console.log(`check-wasm-ships-no-test-surface: ${binaries.length} binaries, no test surface.`);
