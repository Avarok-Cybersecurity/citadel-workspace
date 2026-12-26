import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cratesOutside, pathCrates } from './path-crates.mjs';

test('path crates are read once each, proc macros included, registry and git crates left out', () => {
  const tree = [
    'client v0.1.0 (/r/agent/client)', 'macros v0.1.0 (proc-macro) (/r/agent/macros)', 'serde v1.0.0',
    'derive v1.0.0 (proc-macro)', 'quinn-proto v0.11.19 (https://github.com/Org/quinn?rev=5413#5413bbaa)',
    'io v0.14.0 (/r/sdk/io)', 'io v0.14.0 (/r/sdk/io) (*)',
  ].join('\n');
  assert.deepEqual(pathCrates(tree), ['/r/agent/client', '/r/agent/macros', '/r/sdk/io']);
});

test('a crate is covered by itself, its src or a folder above it, and by nothing else', () => {
  const listed = ['agent/client/src', 'agent/client/Cargo.toml', 'sdk/io', 'ilm/'];
  assert.deepEqual(cratesOutside(['agent/client', 'sdk/io', 'ilm/core'], listed), []);
  assert.deepEqual(cratesOutside(['sdk/io_macros', 'agent/types'], listed), ['sdk/io_macros', 'agent/types']);
  assert.deepEqual(cratesOutside(['agent/client'], ['agent/client/Cargo.toml']), ['agent/client']);
});
