import { test } from 'node:test';
import assert from 'node:assert/strict';
import { kindOf, parseNumstat, reportChange } from './export-report.mjs';

test('a path is judged by what it ships', () => {
  const kinds = {
    'citadel_sdk/src/lib.rs': 'shipped', 'citadel_sdk/Cargo.toml': 'manifest', 'Cargo.toml': 'manifest',
    'citadel_sdk/build.rs': 'shipped', 'types-ts/src/index.ts': 'shipped',
    'citadel_sdk/tests/it.rs': 'tests', 'citadel_proto/src/misc/ack_tests.rs': 'tests', 'x/src/tests/a.rs': 'tests',
    'x/benches/b.rs': 'tests', 'README.md': 'docs', 'docs/a.txt': 'docs',
    '.github/workflows/ci.yml': 'tooling', 'ci/gate.py': 'tooling', 'Cargo.lock': 'tooling', 'resources/logo.png': 'other',
  };
  for (const [path, kind] of Object.entries(kinds)) assert.equal(kindOf(path), kind, path);
});

test('numstat -z: plain, binary and renamed entries', () => {
  const text = '3\t1\tsrc/a.rs\0-\t-\tlogo.png\0' + '2\t2\t\0old/b.rs\0src/b.rs\0';
  assert.deepEqual(parseNumstat(text), [
    { path: 'src/a.rs', lines: 4 }, { path: 'logo.png', lines: 0 }, { path: 'src/b.rs', lines: 4 },
  ]);
  assert.deepEqual(parseNumstat(''), []);
  assert.throws(() => parseNumstat('garbage\0'), /numstat/);
});

const rule = { shippedLines: 10 };

test('test, docs and tooling lines never make a change substantial', () => {
  const r = reportChange([{ path: 'tests/a.rs', lines: 5000 }, { path: 'README.md', lines: 90 }, { path: 'Cargo.lock', lines: 400 }], rule);
  assert.equal(r.substantial, false);
  assert.equal(r.lines.tests, 5000);
  assert.equal(r.files, 3);
});

test('shipped lines at the threshold do, one below do not', () => {
  assert.equal(reportChange([{ path: 'src/a.rs', lines: 10 }], rule).substantial, true);
  assert.equal(reportChange([{ path: 'src/a.rs', lines: 9 }], rule).substantial, false);
});

test('any manifest change is substantial: consumers resolve different dependencies', () => {
  const r = reportChange([{ path: 'x/Cargo.toml', lines: 1 }], rule);
  assert.equal(r.substantial, true);
  assert.match(r.reasons.join(), /x\/Cargo\.toml/);
});

test('no change reports nothing', () => {
  const r = reportChange([], rule);
  assert.equal(r.files, 0);
  assert.equal(r.substantial, false);
});
