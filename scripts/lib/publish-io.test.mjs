import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import { crateContents, indexPath, parseIndex, sameContents, verifiedArchive } from './publish-io.mjs';

const base = mkdtempSync(join(tmpdir(), 'publish-io-'));
after(() => rmSync(base, { recursive: true, force: true }));
let n = 0;
/** A .crate holding `files`, as bytes. */
function crate(files) {
  const dir = join(base, String((n += 1)));
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, 'x-1.0.0', file)), { recursive: true });
    writeFileSync(join(dir, 'x-1.0.0', file), text);
  }
  execFileSync('tar', ['-czf', join(dir, 'x.crate'), '-C', dir, 'x-1.0.0']);
  return readFileSync(join(dir, 'x.crate'));
}

test('the sparse index path follows the length of the name', () => {
  assert.deepEqual(['a', 'ab', 'abc', 'Citadel_sdk'].map(indexPath), ['1/a', '2/ab', '3/a/abc', 'ci/ta/citadel_sdk']);
});

test('yanked versions count as published: crates.io never takes a version twice', () => {
  const index = parseIndex('{"vers":"1.0.0","cksum":"aa","yanked":true}\n{"vers":"1.1.0","cksum":"bb","yanked":false}\n');
  assert.deepEqual([...index], [['1.0.0', 'aa'], ['1.1.0', 'bb']]);
});

test('only the lockfile and the recorded commit may differ between equal crates', () => {
  const one = crateContents(crate({ 'src/lib.rs': 'a', 'Cargo.lock': '1', '.cargo_vcs_info.json': '1' }));
  assert.equal(sameContents(one, crateContents(crate({ 'src/lib.rs': 'a', 'Cargo.lock': '2' }))), true);
  assert.equal(sameContents(one, crateContents(crate({ 'src/lib.rs': 'b' }))), false);
  assert.equal(sameContents(one, crateContents(crate({ 'src/lib.rs': 'a', 'src/new.rs': '' }))), false);
});

test('a download that is not the indexed crate is refused', () => {
  const bytes = Buffer.from('crate');
  const sum = createHash('sha256').update(bytes).digest('hex');
  assert.equal(verifiedArchive(bytes, sum, 'x'), bytes);
  assert.throws(() => verifiedArchive(bytes, '00', 'x'), /checksum/);
});

test('no export or publish code can push or upload: neither command is ever an argument', () => {
  const scripts = join(dirname(fileURLToPath(import.meta.url)), '..');
  const files = ['monorepo-export.mjs', ...readdirSync(join(scripts, 'lib')).filter((f) => /^(monorepo|export|publish-(plan|io))/.test(f) && !f.endsWith('.test.mjs')).map((f) => `lib/${f}`)];
  assert.ok(files.length >= 7, files.join());
  for (const file of files) assert.doesNotMatch(readFileSync(join(scripts, file), 'utf8'), /\[\s*'(push|publish|login|owner|yank)'/, file);
});
