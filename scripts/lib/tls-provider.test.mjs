import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ringProviderUses, treeFinding } from './tls-provider.mjs';

test('a lock without the crate is clean', () => {
  const stderr = 'error: package ID specification `ring` did not match any packages';
  assert.equal(treeFinding('ring', { status: 101, stdout: '', stderr }), null);
});

test('a package specification that matches nothing is a failure, not a pass', () => {
  const stderr = 'error: package ID specification `citadel-gone` did not match any packages';
  assert.match(treeFinding('ring', { status: 101, stdout: '', stderr }), /cargo tree failed/);
});

test('a lock that lists the crate with nothing compiling it is clean', () => {
  const stderr = 'warning: nothing to print.\n\nTo find dependencies that require specific target platforms, try to use option `--target all` first';
  assert.equal(treeFinding('ring', { status: 0, stdout: '', stderr }), null);
});

test('a crate something compiles is a finding naming the path to it', () => {
  const stdout = 'ring v0.17.14\n└── rustls v0.23.46\n    └── quinn-proto v0.11.19';
  const found = treeFinding('ring', { status: 0, stdout, stderr: '' });
  assert.match(found, /ring v0\.17\.14/);
  assert.match(found, /quinn-proto/);
});

test('a cargo failure is a finding, not a pass', () => {
  const found = treeFinding('ring', { status: 101, stdout: '', stderr: 'error: failed to load manifest' });
  assert.match(found, /cargo tree failed/);
});

test('only uses of ring as a provider are flagged', () => {
  const grep = [
    'a.rs:1:    Arc::new(rustls::crypto::ring::default_provider())',
    'b.rs:2:use rustls::crypto::{aws_lc_rs, ring};',
    'c.rs:3:    "ring", "riot", "ripple",',
    'd.rs:4:    let ring = Ring::new();',
  ].join('\n');
  assert.deepEqual(ringProviderUses(grep), [
    'a.rs:1:    Arc::new(rustls::crypto::ring::default_provider())',
    'b.rs:2:use rustls::crypto::{aws_lc_rs, ring};',
  ]);
});
