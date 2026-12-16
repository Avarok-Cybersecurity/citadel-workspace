import { test } from 'node:test';
import assert from 'node:assert/strict';
import { exportMessage, parseCommits, publicSubject } from './export-message.mjs';

const PARENT = 'Org/parent';
const a = 'a'.repeat(40);
const b = 'b'.repeat(40);

test('a pull request number points at the parent, not at the upstream repository', () => {
  assert.equal(publicSubject('fix(proto): no panic (#390)', PARENT), 'fix(proto): no panic (Org/parent#390)');
  assert.equal(publicSubject('fix: see Other/repo#12', PARENT), 'fix: see Other/repo#12');
});

test('a mention notifies nobody', () => {
  assert.equal(publicSubject('fix: as @someone asked, @types/node too', PARENT), 'fix: as `@someone` asked, `@types/node` too');
});

test('a subject with an internal identifier or an address is withheld whole', () => {
  // Assembled here so this file carries no identifier itself.
  for (const s of [`fix: ${'SA'}-12 bypass`, 'fix: login of jane@example.com', 'fix: path /Users/jane/x', 'fix: /home/jane/x']) {
    assert.equal(publicSubject(s, PARENT), null, s);
  }
});

test('git log records parse, and a truncated one is refused', () => {
  assert.deepEqual(parseCommits(`${a}\0one\x1e\n${b}\0two\x1e\n`), [{ sha: a, subject: 'one' }, { sha: b, subject: 'two' }]);
  assert.deepEqual(parseCommits(''), []);
  assert.throws(() => parseCommits('abc\0one\x1e'), /commit/);
});

test('the message names every parent commit, and gives a withheld subject by commit alone', () => {
  const text = exportMessage({
    parentRepo: PARENT, folder: 'sdk', from: a, to: b,
    commits: [{ sha: a, subject: 'feat: x (#1)' }, { sha: b, subject: 'fix: mail jane@example.com' }],
  });
  assert.match(text.split('\n')[0], /^Update from Org\/parent bbbbbbbbbbbb$/);
  assert.match(text, /- feat: x \(Org\/parent#1\) \(Org\/parent@aaaaaaaaaaaa\)/);
  assert.match(text, /- Org\/parent@bbbbbbbbbbbb\n/);
  assert.doesNotMatch(text, /jane/);
});

test('an export of no commits is refused', () => {
  assert.throws(() => exportMessage({ parentRepo: PARENT, folder: 'sdk', from: a, to: b, commits: [] }), /no commit/);
});
