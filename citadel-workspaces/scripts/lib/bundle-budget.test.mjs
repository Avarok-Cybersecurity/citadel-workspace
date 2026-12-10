// The landing budget: what one entry adds, what two add together, and what is refused.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { BASELINE, bundleBudget } from './bundle-budget.mjs';

const REASON = 'The sign-in fields on the landing page need this class, so it cannot load later.';
const baseline = { name: BASELINE, text: `---\nmeasured: 362.10\n---\n${REASON}\n` };
const entry = (slug, before, after, reason = REASON) => ({ name: `2026-12-10-${slug}.md`, text: `---\nbefore: ${before}\nafter: ${after}\n---\n${reason}\n` });
const budget = (...entries) => bundleBudget([baseline, ...entries]).budgetKb;

test('with no entries the budget is the baseline and the drift: the 362.2 the constant held', () => {
  assert.equal(budget(), 362.2);
});

test('two raises measured from the same master add up, in either order, with the drift counted once', () => {
  const a = entry('avatars', '362.10', '362.23');
  const b = entry('events', '362.10', '362.42');
  assert.equal(budget(a), 362.33);
  assert.equal(budget(b), 362.52);
  assert.equal(budget(a, b), 362.65);
  assert.equal(budget(b, a), 362.65);
});

test('an entry that shrinks the path lowers the budget by as much', () => {
  assert.equal(budget(entry('subpaths', '362.10', '358.50')), 358.6);
});

test('many small entries add up exactly', () => {
  assert.equal(budget(...Array.from({ length: 30 }, (_, i) => entry(`n${i}`, '362.10', '362.11'))), 362.5);
});

test('an entry without a reason is refused, and so is a token one', () => {
  assert.throws(() => budget(entry('x', '362.10', '362.30', '')), /2026-12-10-x\.md: gives no reason/);
  assert.throws(() => budget(entry('x', '362.10', '362.30', 'it grew')), /gives no reason/);
});

test('an entry without both sizes, or with one the check did not print, is refused', () => {
  const raw = (text) => () => budget({ name: '2026-12-10-x.md', text: `${text}${REASON}` });
  assert.throws(raw('---\nafter: 362.30\n---\n'), /has no "before"/);
  assert.throws(raw('---\nbefore: 362.10\n---\n'), /has no "after"/);
  assert.throws(raw('---\nbefore: 362.1\nafter: 362.30\n---\n'), /two decimals/);
  assert.throws(raw('---\nbefore: 362.10\nafter: 362.30\nafter: 400.00\n---\n'), /repeated "after"/);
  assert.throws(raw('---\nbefore: 362.10\nafter: 362.30\nbudget: 400.00\n---\n'), /unexpected/);
  assert.throws(raw(''), /expected a "---" block/);
  assert.throws(raw('---\nbefore: 362.10\nafter: 362.10\n---\n'), /changes nothing/);
});

test('a misnamed file is refused, never skipped, and a missing baseline is an error', () => {
  for (const name of ['avatars.md', '2026-12-10.md', '2026-12-10-x.txt', '2026-12-10-X.md']) {
    assert.throws(() => budget({ ...entry('x', '362.10', '362.30'), name }), /an entry is named/, name);
  }
  assert.throws(() => bundleBudget([entry('x', '362.10', '362.30')]), /baseline\.md is missing/);
});

test('the committed entries are all readable', () => {
  const dir = fileURLToPath(new URL('../../bundle-budget/', import.meta.url));
  const files = readdirSync(dir).map((name) => ({ name, text: readFileSync(dir + name, 'utf8') }));
  assert.equal(bundleBudget(files).entries.length, files.length - 1);
});
