import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { BATCH_SUITE, batchSpecs, compareInventories, executedCommands } from './ci-commands.mjs';
import { readJobs } from './workflow-steps.mjs';

const ROOT = join(import.meta.dirname, '..', '..');
const WORKFLOW = readFileSync(join(ROOT, '.github/workflows/validate.yml'), 'utf8');
const BATCH_SCRIPT = join(ROOT, 'scripts/ci-integration-batch.sh');

const batches = () => {
  const job = readJobs(WORKFLOW).find((j) => j.id === 'integration-tests');
  assert.ok(job, 'validate.yml has an integration-tests job');
  return job.rows.map((row) => row.tests.split(/\s+/));
};

test('the inventory expands a batch exactly as the batch script says it runs it', () => {
  const rows = batches();
  assert.ok(rows.length >= 2, `found ${rows.length} batch(es); the matrix changed shape`);
  for (const specs of rows) {
    const printed = execFileSync('bash', [BATCH_SCRIPT, '--dry-run', ...specs], { encoding: 'utf8' })
      .trim().split('\n').map((line) => line.split('\t'));
    const inventory = executedCommands(WORKFLOW)
      .filter((c) => c.job === 'integration-tests' && specs.includes(c.command.replace(/^npm run /, '')));
    assert.deepEqual(printed.map(([wd, cmd]) => `${wd} ${cmd}`), specs.map((s) => `${BATCH_SUITE} npm run ${s}`));
    assert.deepEqual(new Set(inventory.map((c) => `${c.wd} ${c.command}`)), new Set(printed.map(([wd, cmd]) => `${wd} ${cmd}`)));
  }
});

test('every batched spec is an integration-tests npm script, in exactly one batch', () => {
  const scripts = JSON.parse(readFileSync(join(ROOT, BATCH_SUITE, 'package.json'), 'utf8')).scripts;
  const all = batches().flat();
  assert.ok(all.length >= 40, `only ${all.length} specs are batched; the reader is not seeing the matrix`);
  assert.deepEqual(all.filter((s) => typeof scripts[s] !== 'string'), [], 'batched, but no such script');
  assert.deepEqual(all.filter((s, i) => all.indexOf(s) !== i), [], 'in more than one batch');
});

test('the batch script refuses a batch that would run nothing or the same spec twice', () => {
  const run = (args) => {
    try {
      execFileSync('bash', [BATCH_SCRIPT, ...args], { stdio: 'pipe' });
      return 0;
    } catch (error) {
      return error.status;
    }
  };
  assert.equal(run(['--dry-run']), 2);
  assert.equal(run(['--dry-run', 'test:crud', 'test:crud']), 2);
  assert.equal(run(['--dry-run', 'not-a-spec']), 2);
  assert.equal(run(['test:crud']), 2, 'budgets and an output directory are required, not defaulted');
});

const jobs = (body) => `name: x\non: pull_request\njobs:\n${body}`;
const matrixGates = jobs(`  gates:
    runs-on: ubuntu-24.04
    strategy:
      matrix:
        gate:
          - { name: A, run: 'npm run check:a' }
          - { name: B, run: 'npm run check:b' }
    steps:
      - uses: actions/checkout@v4
      - name: \${{ matrix.gate.name }}
        run: \${{ matrix.gate.run }}
        working-directory: ui
  specs:
    runs-on: ubuntu-24.04
    strategy:
      matrix:
        test: [test:one, test:two]
    steps:
      - run: npm run \${{ matrix.test }}
        working-directory: ${BATCH_SUITE}
  pw:
    runs-on: ubuntu-24.04
    strategy:
      matrix:
        shard: [1, 2, 3]
    steps:
      - run: npx playwright test --shard=\${{ matrix.shard }}/3 --global-timeout=1000
`);
const steppedGates = (gates, specs, shards) => jobs(`  gates:
    runs-on: ubuntu-24.04
    steps:
      - uses: actions/checkout@v4
${gates.map((g) => `      - name: ${g}\n        if: \${{ !cancelled() }}\n        run: npm run check:${g}\n        working-directory: ui\n`).join('')}  specs:
    runs-on: ubuntu-24.04
    strategy:
      matrix:
        include:
          - batch: 1
            tests: ${specs.join(' ')}
    steps:
      - run: ./scripts/ci-integration-batch.sh --test-minutes 25 --start-minutes 35 --out o \${{ matrix.tests }}
  pw:
    runs-on: ubuntu-24.04
    strategy:
      matrix:
        shard: [${shards.join(', ')}]
    steps:
      - run: npx playwright test --shard=\${{ matrix.shard }}/2 --global-timeout=2000
`);

test('matrix rows folded into steps, specs into a batch and three shards into two lose nothing', () => {
  const result = compareInventories(executedCommands(matrixGates), executedCommands(steppedGates(['a', 'b'], ['test:one', 'test:two'], [1, 2])));
  assert.deepEqual(result.checksMissing, []);
});

test('a gate, a spec or a shard left out of the consolidation is reported missing', () => {
  const before = executedCommands(matrixGates);
  const missing = (after) => compareInventories(before, executedCommands(after)).checksMissing.map((c) => c.command);
  assert.deepEqual(missing(steppedGates(['a'], ['test:one', 'test:two'], [1, 2])), ['npm run check:b']);
  assert.deepEqual(missing(steppedGates(['a', 'b'], ['test:one'], [1, 2])), ['npm run test:two']);
  assert.equal(missing(steppedGates(['a', 'b'], ['test:one', 'test:two'], [1])).length, 1, 'half the shards is not the suite');
  const elsewhere = steppedGates(['a', 'b'], ['test:one', 'test:two'], [1, 2]).replace(/working-directory: ui/g, 'working-directory: other');
  assert.equal(missing(elsewhere).length, 2, 'the same command in another directory is another check');
});

test('batchSpecs reads only the batch runner', () => {
  assert.deepEqual(batchSpecs('./scripts/ci-integration-batch.sh --test-minutes 25 --out "$X" test:a test:b:c'), ['test:a', 'test:b:c']);
  assert.equal(batchSpecs('npm run test:a'), null);
});

test('a called workflow\'s commands count, in its own working directory, and one lost from it is missing', () => {
  const caller = 'on: push\njobs:\n  suite:\n    uses: ./.github/workflows/suite.yml\n';
  const suite = (...commands) => `on:\n  workflow_call:\ndefaults:\n  run:\n    working-directory: agent\njobs:\n  tests:\n    runs-on: ubuntu-24.04\n    steps:\n${commands.map((c) => `      - run: ${c}\n`).join('')}`;
  const full = executedCommands(caller, () => suite('cargo test', 'cargo test -p vfs'));
  assert.deepEqual(full.map((c) => [c.job, c.wd, c.command]), [['suite / tests', 'agent', 'cargo test'], ['suite / tests', 'agent', 'cargo test -p vfs']]);
  const short = executedCommands(caller, () => suite('cargo test'));
  assert.deepEqual(compareInventories(full, short).checksMissing.map((c) => c.command), ['cargo test -p vfs']);
});
