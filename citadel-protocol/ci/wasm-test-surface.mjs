#!/usr/bin/env node
// Whether WASM binaries hold a test surface: a module compiled only under `localhost-testing`
// (citadel_proto's forwarder_probe). Each surface holds a string beginning MARKER in code it runs,
// so a build that compiled it holds the string in its data. Function names cannot show it: the
// shipped binaries carry no name section.
//
// Here, beside the surfaces, so it is reachable where CI checks this folder out as the root.
// The parent's scripts/check-wasm-ships-no-test-surface.mjs runs it on the shipped packages;
// ci/browser-store-test.sh requires it to fail on the forwarder test, so it is never blind.
//
// Usage: wasm-test-surface.mjs <binary>...   exits 1 if any holds a surface
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const MARKER = 'citadel-test-surface:';

/** What is wrong with each binary: not a WASM module, or a surface it holds. */
export function surfaceFailures(binaries) {
  return binaries.flatMap((binary) => {
    const bytes = readFileSync(binary);
    if (bytes.length < 8 || bytes.readUInt32BE(0) !== 0x0061736d) return [`${binary} is not a WASM module`];
    const at = bytes.indexOf(MARKER);
    if (at < 0) return [];
    const found = /^[\w:-]+/.exec(bytes.subarray(at, at + 80).toString('latin1'))[0];
    return [`${binary} holds a test surface ("${found}"): a localhost-testing build was shipped`];
  });
}

/** Exits with each failure printed if any of `binaries` fails; returns when none does. */
export function check(binaries) {
  if (binaries.length === 0) {
    console.error('name at least one binary');
    process.exit(2);
  }
  const failures = surfaceFailures(binaries);
  failures.forEach((f) => console.error(`FAIL: ${f}`));
  if (failures.length > 0) process.exit(1);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const binaries = process.argv.slice(2);
  check(binaries);
  console.log(`wasm-test-surface: ${binaries.length} binaries, no test surface.`);
}
