import assert from 'node:assert/strict';
import test from 'node:test';
import { rootTestFindings } from './vpn-root-tests-run.mjs';

const ignored = '#[test]\n#[ignore]\nfn child() {}\n';
const tests = [{ name: 'linux_a', text: ignored }, { name: 'macos_b', text: ignored }];
const both = { file: 'v.yml', text: '            tests: linux_a\n            tests: macos_b\n', systems: ['linux', 'macos'] };

test('files that every workflow names are run', () => {
  const lane = { file: 'l.yml', text: '          TESTS: linux_a\n', systems: ['linux'] };
  assert.deepEqual(rootTestFindings(tests, [both, lane]), []);
});

test('a file no list names, and a longer name beside it, are found', () => {
  const more = [...tests, { name: 'linux_a_more', text: ignored }];
  assert.deepEqual(rootTestFindings(more, [both]), ['v.yml does not run linux_a_more']);
});

test('a test the runner would not list is found', () => {
  const plain = [{ name: 'linux_a', text: `${ignored}#[test]\nfn runs_as_anyone() {}\n` }, tests[1]];
  assert.equal(rootTestFindings(plain, [both]).length, 1);
});

test('a workflow without a list says so', () => {
  assert.ok(rootTestFindings([], [{ ...both, text: '' }]).length > 0);
});
