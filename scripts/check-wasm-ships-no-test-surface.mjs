#!/usr/bin/env node
// No shipped WASM binary may hold a test surface.
//
// A test surface (citadel_proto's forwarder_probe, which drives a browser's volunteer forwarder
// from outside) compiles only under `localhost-testing` on wasm. Should a shipped build ever
// enable that feature, the surface would be in every user's page and nothing else would notice:
// the binary still works. citadel-protocol/ci/wasm-test-surface.mjs says how a surface is found.
//
// Usage: check-wasm-ships-no-test-surface.mjs [binary...]   (default: both committed packages)
import { check } from '../citadel-protocol/ci/wasm-test-surface.mjs';
import { PACKAGES } from './lib/shipped-wasm.mjs';

const given = process.argv.slice(2);
const binaries = given.length > 0 ? given : Object.values(PACKAGES).map((p) => p.committed);
check(binaries, 'wasm');
console.log(`check-wasm-ships-no-test-surface: ${binaries.join(', ')} hold no test surface.`);
