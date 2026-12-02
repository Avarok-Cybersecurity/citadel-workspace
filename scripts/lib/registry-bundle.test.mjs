import { strict as assert } from 'node:assert';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { gunzipSync } from 'node:zlib';
import { bundleNames, bundleProblem, REGISTRY_APPS } from './registry-bundle.mjs';
import { gzipTar } from './ustar.mjs';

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

const tarball = (files) => gzipTar(files);
const listed = (gz) => {
  const dir = mkdtempSync(join(tmpdir(), 'ustar-'));
  writeFileSync(join(dir, 'b.tar.gz'), gz);
  const r = spawnSync('tar', ['-tzf', join(dir, 'b.tar.gz')], { encoding: 'utf8' });
  const read = (name) => spawnSync('tar', ['-xOzf', join(dir, 'b.tar.gz'), name]).stdout;
  return { status: r.status, names: r.stdout.split('\n').filter(Boolean), read };
};
const FILES = [
  { name: 'manifest.json', data: Buffer.from('{"id":"x"}') },
  { name: 'files/module.wasm', data: Buffer.alloc(700, 7) },
  { name: 'app.mldsa.sig', data: Buffer.from('sig') },
];

test('the archive is plain ustar, sorted, with its directories, that any tar reads back', () => {
  const out = listed(tarball(FILES));
  assert.equal(out.status, 0);
  assert.deepEqual(out.names, ['app.mldsa.sig', 'files/', 'files/module.wasm', 'manifest.json']);
  for (const f of FILES) assert.deepEqual(out.read(f.name), f.data, f.name);
});

test('the archive is the same bytes whatever the order, owner, time or platform', () => {
  const a = tarball(FILES);
  assert.deepEqual(tarball([...FILES].reverse()), a);
  assert.deepEqual([a[4], a[5], a[6], a[7], a[9]], [0, 0, 0, 0, 3], 'gzip header: no time, OS unix');
  const tar = gunzipSync(a);
  for (let at = 0; tar[at] !== 0; at += 512 * (1 + Math.ceil(Number.parseInt(tar.toString('ascii', at + 124, at + 135), 8) / 512))) {
    for (const [from, to] of [[108, 115], [116, 123], [136, 147]]) assert.match(tar.toString('ascii', at + from, at + to), /^0+$/);
  }
});

test('a name a ustar header cannot hold is refused, not truncated', () => {
  assert.throws(() => tarball([{ name: `files/${'a'.repeat(100)}`, data: Buffer.alloc(1) }]), /ustar/);
});

test("a child's stdout never reaches ours, which carries only the bundle's JSON", () => {
  const lib = join(import.meta.dirname, 'registry-bundle.mjs');
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', `import { run } from ${JSON.stringify(lib)}; run('sh', ['-c', 'echo signed by someone']);`], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, '');
  assert.match(r.stderr, /signed by someone/);
});
