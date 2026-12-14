import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rustCacheProblems } from './rust-cache-keys.mjs';

const RC = 'Swatinem/rust-cache@6323deb102c322ba6fcbdcafc7e3dddab59af2b6';
const MASTER = "${{ github.ref == 'refs/heads/master' }}";
const WARM = 'warm.yml';
const OMIT = Symbol('no save-if');

function job({ key = 'k', saveIf = MASTER, runsOn = 'ubuntu-24.04', env, before = [] } = {}) {
  const w = { 'shared-key': key };
  if (saveIf !== OMIT) w['save-if'] = saveIf;
  return {
    'runs-on': runsOn,
    env,
    steps: [{ uses: 'actions/checkout@v4' }, ...before, { uses: RC, with: w }, { run: 'cargo test' }],
  };
}

const pair = (reader, writer, readerEnv = {}, writerEnv = {}) => [
  ['validate.yml', { env: readerEnv, jobs: { tests: reader } }],
  [WARM, { env: writerEnv, jobs: { tests: writer } }],
];

test('a reader and a master writer with the same key inputs pass', () => {
  assert.deepEqual(rustCacheProblems(pair(job(), job(), { RUST_LOG: 'warn' }, { RUST_LOG: 'warn' }), WARM), []);
});

test('the environment may come from the workflow or the job: only the merged values count', () => {
  const reader = job();
  const writer = job({ env: { RUST_LOG: 'warn' } });
  assert.deepEqual(rustCacheProblems(pair(reader, writer, { RUST_LOG: 'warn' }, {}), WARM), []);
});

test('variables rust-cache does not hash may differ', () => {
  assert.deepEqual(rustCacheProblems(pair(job(), job(), { SKIP_WASM_BUILD: '1' }, {}), WARM), []);
});

test('a hashed variable that differs is a key nobody writes', () => {
  const problems = rustCacheProblems(pair(job(), job(), { RUST_LOG: 'warn' }, { RUST_LOG: 'trace' }), WARM);
  assert.equal(problems.length, 1);
  assert.match(problems[0], /differ in env/);
});

test('a different runner differs', () => {
  const problems = rustCacheProblems(pair(job(), job({ runsOn: 'macos-15' })), WARM);
  assert.match(problems.join('\n'), /differ in runsOn/);
});

test('an earlier step writing GITHUB_ENV in one job only differs', () => {
  const lld = { run: 'echo "CARGO_TARGET_X_LINKER=rust-lld" >> "$GITHUB_ENV"' };
  const problems = rustCacheProblems(pair(job({ before: [lld] }), job()), WARM);
  assert.match(problems.join('\n'), /differ in before/);
});

test('an earlier run step that writes no environment may differ', () => {
  assert.deepEqual(rustCacheProblems(pair(job({ before: [{ run: 'node check.mjs' }] }), job()), WARM), []);
});

test('a key read by validation and written by no warming job fails', () => {
  const problems = rustCacheProblems([['validate.yml', { jobs: { tests: job() } }]], WARM);
  assert.match(problems.join('\n'), /written by no job in warm\.yml/);
});

test('a cache without save-if saves from every ref, and fails', () => {
  const problems = rustCacheProblems(pair(job({ saveIf: OMIT }), job()), WARM);
  assert.match(problems.join('\n'), /has no save-if/);
});

test('saving from pull requests or queue runs fails', () => {
  const problems = rustCacheProblems(pair(job({ saveIf: "${{ github.event_name != 'pull_request' }}" }), job()), WARM);
  assert.match(problems.join('\n'), /saves from refs other than master/);
});

test('a read-only cache and a master-or-release-tag save pass rule 1', () => {
  const tag = "${{ github.ref == 'refs/heads/master' || startsWith(github.ref, 'refs/tags/agent-v') }}";
  assert.deepEqual(rustCacheProblems(pair(job({ saveIf: false }), job({ saveIf: tag })), WARM), []);
});
