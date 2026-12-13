import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { allowlistEntries, entryProblems, notDetected, unusedEverywhere } from './cargo-deny-allowlist.mjs';

const WHY = 'it arrives only through a build-time macro and touches no input';

const DENY = `
[advisories]
ignore = [
    { id = "RUSTSEC-2026-0001", reason = "Reviewed 2026-12-01. ${WHY}." },
    # a comment between entries
    { id = "RUSTSEC-2026-0002", reason = "Reviewed 2026-12-01. Expires 2026-12-05. ${WHY}." },
    { id = "RUSTSEC-2026-0003", reason = "${WHY}." },
    { id = "RUSTSEC-2026-0004", reason = "Reviewed 2026-12-01." },
    { id = "RUSTSEC-2026-0005" },
]

[licenses]
exceptions = [
    # Reviewed 2026-12-01. ${WHY}.
    { allow = ["MPL-2.0"], name = "good", version = "*" },
    { allow = ["MPL-2.0"], name = "bare", version = "*" },
]
`;

test('every advisory ignored and every licence exception is read, with its reason and line', () => {
  const entries = allowlistEntries(DENY);
  assert.deepEqual(entries.map(({ kind, what }) => `${kind} ${what}`), [
    'advisory RUSTSEC-2026-0001', 'advisory RUSTSEC-2026-0002', 'advisory RUSTSEC-2026-0003',
    'advisory RUSTSEC-2026-0004', 'advisory RUSTSEC-2026-0005', 'licence good', 'licence bare',
  ]);
  assert.equal(entries[0].line, 4);
  assert.equal(entries[5].reason, `Reviewed 2026-12-01. ${WHY}.`);
  assert.equal(entries[6].reason, '');
});

test('a reviewed, reasoned, unexpired entry passes; each defect is named once', () => {
  const problems = entryProblems(allowlistEntries(DENY), '2026-12-12');
  const about = (what) => problems.filter((problem) => problem.includes(` ${what})`));
  assert.deepEqual(about('RUSTSEC-2026-0001'), []);
  assert.deepEqual(about('good'), []);
  assert.match(about('RUSTSEC-2026-0002').join(), /lapsed on 2026-12-05/);
  assert.match(about('RUSTSEC-2026-0003').join(), /Reviewed YYYY-MM-DD/);
  assert.match(about('RUSTSEC-2026-0004').join(), /why it is safe/);
  assert.equal(about('RUSTSEC-2026-0005').length, 2);
  assert.equal(about('bare').length, 2);
});

test('negative control: the same entries before their expiry and after their review pass', () => {
  const entries = allowlistEntries(DENY).filter(({ what }) => /000[12]|good/.test(what));
  assert.deepEqual(entryProblems(entries, '2026-12-03'), []);
  assert.match(entryProblems(entries, '2026-11-30').join(), /after today/);
});

test("cargo deny's not-encountered advisories are read from its JSON, and only those", () => {
  const out = [
    '{"fields":{"code":"advisory-not-detected","labels":[{"message":"no crate matched advisory criteria","span":"RUSTSEC-2026-0001"},{"message":"ignore reason","span":"x"}],"severity":"warning"},"type":"diagnostic"}',
    '{"fields":{"code":"advisory-ignored","labels":[{"message":"no crate matched advisory criteria","span":"RUSTSEC-2026-0002"}]},"type":"diagnostic"}',
    '{"fields":{"advisories":{"errors":0}},"type":"summary"}',
    '2026-12-12 INFO not json',
  ].join('\n');
  assert.deepEqual([...notDetected(out)], ['RUSTSEC-2026-0001']);
});

test('an advisory is unused only when every lock lacks it', () => {
  const ids = ['A', 'B', 'C'];
  assert.deepEqual(unusedEverywhere(ids, [new Set(['A', 'B']), new Set(['A', 'C'])]), ['A']);
  assert.deepEqual(unusedEverywhere(ids, []), []);
});

test("the repository's deny.toml passes its own rules today", () => {
  const text = readFileSync(new URL('../../deny.toml', import.meta.url), 'utf8');
  const entries = allowlistEntries(text);
  assert.ok(entries.some(({ kind }) => kind === 'advisory') && entries.some(({ kind }) => kind === 'licence'));
  assert.deepEqual(entryProblems(entries, new Date().toISOString().slice(0, 10)), []);
});
