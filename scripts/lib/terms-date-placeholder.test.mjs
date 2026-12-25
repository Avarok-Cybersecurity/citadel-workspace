/**
 * The placeholder gate refuses while the marker exists and passes once it is gone, and the marker,
 * while it exists, describes the committed documents: each states its placeholder as the effective
 * date. Runs on every change (validate.yml), unlike the gate itself, which runs in the merge queue.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { effectiveDateOf, judgeTermsDate, markerMatches } from './terms-date-placeholder.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const MARKER_PATH = join(ROOT, 'scripts/terms-date-placeholder.json');
const read = (path) => (existsSync(join(ROOT, path)) ? readFileSync(join(ROOT, path), 'utf8') : null);
const committed = existsSync(MARKER_PATH) ? JSON.parse(readFileSync(MARKER_PATH, 'utf8')) : null;

const DOCS = { 'a.md': '# T\n\n**Version 5 · Effective January 14, 2027**\n', 'b.md': '# P\n\n**Effective January 14, 2027**\n' };
const fake = (path) => DOCS[path] ?? null;
const MARKER = { placeholder: 'January 14, 2027', documents: ['a.md', 'b.md'] };

test('reads the effective date of both document shapes', () => {
  assert.equal(effectiveDateOf(DOCS['a.md']), 'January 14, 2027');
  assert.equal(effectiveDateOf(DOCS['b.md']), 'January 14, 2027');
  assert.equal(effectiveDateOf('# nothing'), null);
});

test('the gate fails while the marker exists, naming every document', () => {
  const verdict = judgeTermsDate(MARKER, fake);
  assert.equal(verdict.ok, false);
  assert.ok(verdict.lines.some((l) => l.includes('a.md')) && verdict.lines.some((l) => l.includes('b.md')));
});

test('the gate passes once the marker is removed', () => {
  assert.equal(judgeTermsDate(null, fake).ok, true);
});

test('a marker that no longer describes a document says so', () => {
  assert.deepEqual(markerMatches(MARKER, fake), []);
  assert.deepEqual(markerMatches({ ...MARKER, placeholder: 'March 1, 2027' }, fake), ['a.md states "January 14, 2027", not the placeholder', 'b.md states "January 14, 2027", not the placeholder']);
  assert.deepEqual(markerMatches({ ...MARKER, documents: ['gone.md'] }, fake), ['gone.md does not exist']);
});

test('the committed marker, if any, describes the committed documents', () => {
  assert.deepEqual(markerMatches(committed, read), []);
});
