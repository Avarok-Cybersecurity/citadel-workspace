import { strict as assert } from 'node:assert';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { bundleNames, bundleProblem, REGISTRY_APPS } from './registry-bundle.mjs';

const ROOT = join(import.meta.dirname, '..', '..');

test('every registry app has its committed module and its own manifest', () => {
  for (const [app, module] of Object.entries(REGISTRY_APPS)) {
    assert.ok(existsSync(join(ROOT, module)), module);
    assert.ok(existsSync(join(ROOT, 'apps/first-party', app, 'manifest.json')), app);
  }
});

test('the bundle is named and tagged by id and version', () => {
  assert.deepEqual(bundleNames({ id: 'net.avarok.compute-pool', version: '0.1.0' }), {
    file: 'net.avarok.compute-pool-0.1.0.tar.gz',
    tag: 'registry/net.avarok.compute-pool-v0.1.0',
  });
});

test('only a format 1 release with its module is bundled', () => {
  assert.equal(bundleProblem('a', { format: 1 }, true), null);
  assert.match(bundleProblem('a', { format: 2 }, true), /format 2/);
  assert.match(bundleProblem('a', { format: 1 }, false), /module\.wasm/);
});
