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
// Usage: wasm-test-surface.mjs [--native] <binary>...   exits 1 if any holds a surface
//   --native: executables (the agent, the server) rather than WASM modules; a NAT-lab build
//   (`nat-lab`) holds its marker in its version code.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const MARKER = 'citadel-test-surface:';

/** Leading bytes of the formats each kind of binary may have: WASM, or an executable (ELF,
 * Mach-O 64-bit either byte order, PE). */
export const MAGIC = {
  wasm: [[0x00, 0x61, 0x73, 0x6d]],
  native: [[0x7f, 0x45, 0x4c, 0x46], [0xcf, 0xfa, 0xed, 0xfe], [0xfe, 0xed, 0xfa, 0xcf], [0x4d, 0x5a]],
};

/** What is wrong with each binary: not of `kind` ('wasm' or 'native'), or a surface it holds. */
export function surfaceFailures(binaries, kind) {
  return binaries.flatMap((binary) => {
    const bytes = readFileSync(binary);
    const known = MAGIC[kind].some((m) => m.every((b, i) => bytes[i] === b));
    if (bytes.length < 8 || !known) return [`${binary} is not a ${kind} binary`];
    const at = bytes.indexOf(MARKER);
    if (at < 0) return [];
    const found = /^[\w:-]+/.exec(bytes.subarray(at, at + 80).toString('latin1'))[0];
    return [`${binary} holds a test surface ("${found}"): a test-only build (localhost-testing or nat-lab) was shipped`];
  });
}

/** Exits with each failure printed if any of `binaries` fails; returns when none does. */
export function check(binaries, kind) {
  if (binaries.length === 0) {
    console.error('name at least one binary');
    process.exit(2);
  }
  const failures = surfaceFailures(binaries, kind);
  failures.forEach((f) => console.error(`FAIL: ${f}`));
  if (failures.length > 0) process.exit(1);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const native = process.argv[2] === '--native';
  const binaries = process.argv.slice(native ? 3 : 2);
  check(binaries, native ? 'native' : 'wasm');
  console.log(`wasm-test-surface: ${binaries.length} binaries, no test surface.`);
}
