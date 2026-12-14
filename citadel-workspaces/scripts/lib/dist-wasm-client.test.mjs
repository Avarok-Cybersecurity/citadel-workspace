// A served bundle with no WASM client is refused before a gate measures it (dist-wasm-client.mjs).
// Run: node --test scripts/lib/dist-wasm-client.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { WASM_CLIENT, assertDistServesItsWasmClient, wasmClientProblem } from './dist-wasm-client.mjs';

function bundle(clientBytes) {
  const root = mkdtempSync(join(tmpdir(), 'dist-wasm-'));
  mkdirSync(join(root, 'dist'), { recursive: true });
  writeFileSync(join(root, 'dist', 'index.html'), '<!DOCTYPE html>');
  if (clientBytes !== undefined) {
    mkdirSync(dirname(join(root, 'dist', WASM_CLIENT)), { recursive: true });
    writeFileSync(join(root, 'dist', WASM_CLIENT), clientBytes);
  }
  return root;
}

test('a bundle with its WebAssembly client is served', () => {
  const root = bundle(Buffer.from([0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00]));
  try {
    assert.equal(wasmClientProblem(join(root, 'dist')), undefined);
    assert.doesNotThrow(() => assertDistServesItsWasmClient(root));
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('a bundle built with an empty public/wasm is refused, and the refusal says how to fix it', () => {
  const root = bundle(undefined);
  try {
    assert.throws(() => assertDistServesItsWasmClient(root), /holds no WASM client[\s\S]*place-committed-wasm-glue\.sh citadel-workspaces\/public\/wasm/);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('the page the server would answer with is not taken for the client', () => {
  // What CI's page received at /wasm/…_bg.wasm: index.html, whose first bytes are "<!DO".
  const root = bundle('<!DOCTYPE html><html></html>');
  try {
    assert.match(wasmClientProblem(join(root, 'dist')), /begins 3c 21 44 4f, not 00 61 73 6d/);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('an empty or cut-off file is not a client', () => {
  for (const bytes of [Buffer.alloc(0), Buffer.from([0x00, 0x61])]) {
    const root = bundle(bytes);
    try {
      assert.match(wasmClientProblem(join(root, 'dist')), /is not a WebAssembly module/);
    } finally { rmSync(root, { recursive: true, force: true }); }
  }
});
