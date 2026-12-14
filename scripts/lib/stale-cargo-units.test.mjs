// Run: node --test scripts/lib/stale-cargo-units.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cargoTargets, diskVerdict, isCargoTarget, staleUnits } from './stale-cargo-units.mjs';

const NOW = Date.parse('2026-12-13T22:20:00Z');
const minutesAgo = (m) => new Date(NOW - m * 60_000);
const TAG = 'Signature: 8a477f597d28d172789f06886806bc55\n# This file is a cache directory tag created by cargo.\n';

/** A checkout with one cargo target laid out as cargo 1.100 lays it out. `units` maps path -> age in minutes. */
function checkout(units, { tagged = true } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'stale-units-'));
  const target = join(root, 'citadel-internal-service', 'target');
  mkdirSync(target, { recursive: true });
  if (tagged) writeFileSync(join(target, 'CACHEDIR.TAG'), TAG);
  for (const [path, age] of Object.entries(units)) {
    const dir = join(target, path);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'artefact'), 'x');
    utimesSync(dir, minutesAgo(age), minutesAgo(age));
  }
  return { root, target };
}
const names = (target, units) => units.map((u) => u.slice(target.length + 1)).sort();

test('what filled the disk on 2026-12-13 is stale: old incremental state and old test-binary units', () => {
  const { root, target } = checkout({
    'debug/incremental/citadel_internal_service-1abc': 300,
    'debug/incremental/citadel_internal_service-2def': 5,
    'debug/build/intersession-layer-messaging/0a1b2c3d': 120,
    'debug/build/intersession-layer-messaging/4e5f6a7b': 2,
    'debug/build/connector/9f8e7d6c': 61,
    'wasm32-unknown-unknown/release/build/client/11223344': 90,
  });
  try {
    assert.deepEqual(names(target, staleUnits(target, { now: NOW, staleMinutes: 60 })), [
      'debug/build/connector/9f8e7d6c',
      'debug/build/intersession-layer-messaging/0a1b2c3d',
      'debug/incremental/citadel_internal_service-1abc',
      'wasm32-unknown-unknown/release/build/client/11223344',
    ]);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('what a build is using stays, and so does everything that is not a per-unit directory', () => {
  const { root, target } = checkout({
    'debug/build/agent/aaaa0000': 59,
    'debug/deps': 5000,
    'debug/.fingerprint/agent-1234': 5000,
    'debug/build/agent': 5000,
    'release': 5000,
  });
  try {
    assert.deepEqual(staleUnits(target, { now: NOW, staleMinutes: 60 }), []);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('a folder that is only named target is never touched', () => {
  const { root, target } = checkout({ 'debug/incremental/looks-like-one': 5000 }, { tagged: false });
  try {
    assert.equal(isCargoTarget(target), false);
    assert.deepEqual(staleUnits(target, { now: NOW, staleMinutes: 60 }), []);
    assert.deepEqual(cargoTargets(root, 4), []);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('targets are found in this checkout only: not in dependencies, other worktrees, or through a link', () => {
  const { root, target } = checkout({ 'debug/incremental/a-1': 5000 });
  try {
    for (const elsewhere of ['node_modules/pkg/target', 'wt/other/target', '.git/target']) {
      mkdirSync(join(root, elsewhere), { recursive: true });
      writeFileSync(join(root, elsewhere, 'CACHEDIR.TAG'), TAG);
    }
    symlinkSync(target, join(root, 'linked-target'));
    assert.deepEqual(cargoTargets(root, 4), [target]);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('the floors: enough, prune, refuse', () => {
  const floors = { pruneBelowGb: 100, refuseBelowGb: 60 };
  assert.equal(diskVerdict({ freeGb: 350, ...floors }), 'enough');
  assert.equal(diskVerdict({ freeGb: 99, ...floors }), 'prune');
  assert.equal(diskVerdict({ freeGb: 32, ...floors }), 'refuse', 'the evening\'s second dip');
  assert.equal(diskVerdict({ freeGb: 15, ...floors }), 'refuse', 'the evening\'s first dip');
});

test('the check itself deletes the stale units of a checkout it is pointed at, and only those', () => {
  const ages = { 'debug/incremental/old-1': 600, 'debug/build/ilm/old-2': 600, 'debug/build/ilm/fresh': 1, 'debug/deps': 600 };
  const { root, target } = checkout(ages);
  // Real ages: the script reads the clock.
  for (const [path, age] of Object.entries(ages)) utimesSync(join(target, path), new Date(Date.now() - age * 60_000), new Date(Date.now() - age * 60_000));
  try {
    const script = join(dirname(fileURLToPath(import.meta.url)), '..', 'check-cargo-targets-are-bounded.mjs');
    const out = execFileSync('node', [script, '--prune', root], { encoding: 'utf8' });
    assert.match(out, /pruned 2 stale unit\(s\)/);
    assert.deepEqual(['debug/incremental/old-1', 'debug/build/ilm/old-2', 'debug/build/ilm/fresh', 'debug/deps'].map((p) => existsSync(join(target, p))), [false, false, true, true]);
  } finally { rmSync(root, { recursive: true, force: true }); }
});
