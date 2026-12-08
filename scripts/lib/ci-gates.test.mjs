import { test } from 'node:test';
import assert from 'node:assert/strict';
import { argv, deriveGates, gateChains, nodeRequirement } from './ci-gates.mjs';
import { matrixRows, parseFlowMap, readJobs, stepRuns, workflowEnv } from './workflow-steps.mjs';

const WORKFLOW = `name: t
env:
  SKIP_WASM_BUILD: "1"
  TOKEN: \${{ secrets.X }}
jobs:
  lint:
    runs-on: ubuntu-latest
    strategy:
      matrix:
        include:
          - project: citadel-workspaces
            path: citadel-workspaces
          - project: integration-tests
            path: citadel-workspaces/integration-tests
    defaults:
      run:
        working-directory: parent
    steps:
      - uses: actions/setup-node@v4
        with:
          node-version: '20'
      - name: Static
        if: matrix.project == 'citadel-workspaces'
        run: npm run check:gates-invoked
        working-directory: parent/citadel-workspaces
      - name: Root gate, job default directory
        run: node scripts/check-file-length.mjs --strict # trailing comment
      - name: Shell logic is not a gate
        run: |
          if [ -n "x" ]; then
            npx tsc -p \${{ matrix.path }}/tsconfig.app.json
          fi
      - name: Chained
        run: node scripts/check-a.mjs && node --test scripts/lib/a.test.mjs
      - name: Diagnostics
        if: failure()
        run: node scripts/dump-logs.mjs
  polish:
    strategy:
      matrix:
        gate:
          - { name: Chat polish, run: 'npm run check:chat-polish' }
          - { name: Sweep, run: 'npm run check:ui-sweep' }
    defaults:
      run:
        working-directory: parent
    steps:
      - name: Install Chromium
        run: bash citadel-workspaces/scripts/ci/install-chromium.sh
      - name: \${{ matrix.gate.name }}
        run: \${{ matrix.gate.run }}
        env:
          POLISH_ENGINES: chromium
        working-directory: parent/citadel-workspaces
  production:
    defaults:
      run:
        working-directory: parent
    steps:
      - name: Generate the WASM glue
        run: docker compose up --build --exit-code-from sync-wasm-client sync-wasm-client
      - name: Bundle
        run: npm run build && npm run check:bundle
        working-directory: parent/citadel-workspaces
      - name: PWA
        run: npm run check:pwa
        working-directory: parent/citadel-workspaces
      - name: Root gate after the build
        run: node scripts/check-after.mjs
      - name: Images
        run: |
          docker compose -f docker-compose.production.yml build server
          node scripts/check-production-image.mjs
`;

const resolveDir = (wd) => {
  if (wd !== 'parent' && !wd.startsWith('parent/')) throw new Error(`outside: ${wd}`);
  return `/root${wd.slice('parent'.length)}`;
};
const gates = () => deriveGates({ text: WORKFLOW, source: 'ui', resolveDir, seen: new Map() });

test('flow maps keep quoted commas and strip quotes', () => {
  assert.deepEqual(parseFlowMap("{ name: A, run: 'npm run x, y' }"), { name: 'A', run: 'npm run x, y' });
});

test('matrix rows: include lists, flow-map axes, and an empty matrix', () => {
  const jobs = readJobs(WORKFLOW);
  assert.deepEqual(jobs[0].rows.map((r) => r.project), ['citadel-workspaces', 'integration-tests']);
  assert.deepEqual(jobs[1].rows.map((r) => r.gate.run), ['npm run check:chat-polish', 'npm run check:ui-sweep']);
  assert.deepEqual(matrixRows(['    steps:']), [{}]);
});

test('step conditions: matrix equality decided, failure() never, unknown kept', () => {
  assert.equal(stepRuns("matrix.project == 'a'", { project: 'a' }), true);
  assert.equal(stepRuns("matrix.project == 'a'", { project: 'b' }), false);
  assert.equal(stepRuns("matrix.project != 'a'", { project: 'b' }), true);
  assert.equal(stepRuns('failure()', {}), false);
  assert.equal(stepRuns("github.event_name == 'push'", {}), true);
});

test('workflow env keeps literals; expressions are dropped from gate env', () => {
  assert.deepEqual(workflowEnv(WORKFLOW), { SKIP_WASM_BUILD: '1', TOKEN: '${{ secrets.X }}' });
  const env = gates()[0].env;
  assert.equal(env.SKIP_WASM_BUILD, '1');
  assert.equal('TOKEN' in env, false);
});

test('every gate is derived with the directory CI gives its step', () => {
  const byCommand = new Map(gates().map((g) => [g.argv.join(' '), g]));
  assert.deepEqual([...byCommand.keys()], [
    'npm run check:gates-invoked',
    'node scripts/check-file-length.mjs --strict',
    'node scripts/check-a.mjs',
    'node --test scripts/lib/a.test.mjs',
    'npm run check:chat-polish',
    'npm run check:ui-sweep',
    'npm run build',
    'npm run check:bundle',
    'npm run check:pwa',
    'node scripts/check-after.mjs',
    'node scripts/check-production-image.mjs',
  ]);
  assert.equal(byCommand.get('npm run check:gates-invoked').cwd, '/root/citadel-workspaces');
  assert.equal(byCommand.get('node scripts/check-file-length.mjs --strict').cwd, '/root');
  assert.equal(byCommand.get('npm run check:chat-polish').env.POLISH_ENGINES, 'chromium');
  assert.equal(byCommand.get('npm run build').prerequisite, true);
});

test('the gate step runs once per matrix row it applies to, deduplicated', () => {
  const lengthGates = gates().filter((g) => g.argv[1] === 'scripts/check-file-length.mjs');
  assert.equal(lengthGates.length, 1);
  assert.deepEqual(lengthGates[0].sources, ['ui:lint', 'ui:lint']);
});

test('a step that brings Docker up or installs a browser makes its own gates heavy, not its siblings', () => {
  const heavy = new Map(gates().map((g) => [g.argv.join(' '), g.heavy]));
  assert.equal(heavy.get('node scripts/check-production-image.mjs'), true, 'its own step builds the images');
  assert.equal(heavy.get('npm run check:bundle'), false, '#352: a Docker job is not a Docker step');
  assert.equal(heavy.get('npm run build'), false);
  assert.equal(heavy.get('npm run check:pwa'), false);
  assert.equal(heavy.get('npm run check:chat-polish'), false, 'Chromium is installed by another step; a browser gate is told by its script');
  assert.equal(heavy.get('npm run check:gates-invoked'), false);
});

test('a gate reads the build when its chain or an earlier step of its job built in its directory', () => {
  const reads = new Map(gates().map((g) => [g.argv.join(' '), g.readsBuild]));
  assert.equal(reads.get('npm run check:bundle'), true, 'the build is its own chain');
  assert.equal(reads.get('npm run check:pwa'), true, 'a later step judges the same dist/');
  assert.equal(reads.get('npm run build'), false, 'the build itself reads none');
  assert.equal(reads.get('node scripts/check-after.mjs'), false, 'another directory built nothing');
  assert.equal(reads.get('npm run check:chat-polish'), false, 'another job built nothing');
});

test('a working directory outside the mapped checkout fails loudly', () => {
  const text = WORKFLOW.replace('working-directory: parent/citadel-workspaces\n      - name: Root', 'working-directory: elsewhere\n      - name: Root');
  assert.throws(() => deriveGates({ text, source: 'ui', resolveDir, seen: new Map() }), /outside: elsewhere/);
});

test('an unexpanded expression in a gate command is an error, not a skipped gate', () => {
  assert.throws(() => gateChains('npm run check:${{ matrix.missing }}'), /unexpanded/);
  assert.throws(() => gateChains('node scripts/x.mjs | tee log'), /needs a shell/);
});

test('a prerequisite only counts when a gate follows it', () => {
  assert.deepEqual(gateChains('npm run build'), []);
  assert.deepEqual(gateChains('npm run build && npm run check:bundle'), [[['npm', 'run', 'build'], ['npm', 'run', 'check:bundle']]]);
  assert.deepEqual(argv(`node scripts/x.mjs --name 'a b'`), ['node', 'scripts/x.mjs', '--name', 'a b']);
});

test('the Node requirement is the major covering the most gates, with the rest reported', () => {
  const g = (label, majors) => ({ label, nodeMajors: new Set(majors) });
  const r = nodeRequirement([g('a', [20]), g('b', [20, 22]), g('e', [20]), g('c', [22]), g('d', [])]);
  assert.equal(r.major, 20);
  assert.deepEqual(r.elsewhere, [{ label: 'c', majors: [22] }]);
  assert.throws(() => nodeRequirement([g('d', [])]), /pins a Node version/);
  assert.throws(() => nodeRequirement([g('a', [20]), g('c', [22])]), /evenly/);
});

test('a build on its own step counts: a later step in that directory reads it', () => {
  const text = `name: t
jobs:
  production-build:
    runs-on: ubuntu-latest
    defaults:
      run:
        working-directory: parent/citadel-workspaces
    steps:
      - name: Build the production bundle
        run: npm run build
      - name: PWA
        run: npm run check:pwa
      - name: Another directory
        run: node scripts/check-after.mjs
        working-directory: parent
`;
  const reads = new Map(deriveGates({ text, source: 'parent', resolveDir, seen: new Map() }).map((g) => [g.argv.join(' '), g.readsBuild]));
  assert.equal(reads.get('npm run check:pwa'), true, 'the bare build step wrote the dist/ it judges');
  assert.equal(reads.get('node scripts/check-after.mjs'), false, 'nothing was built in that directory');
});

test('a package check written inline is a gate: lint, typecheck, the root eslint binary, shell tests', () => {
  // client-ts ESLint runs as `${{ github.workspace }}/node_modules/.bin/eslint`; it was never derived,
  // so no local tier linted client-ts and #361 met it only in CI.
  const eslint = '${{ github.workspace }}/node_modules/.bin/eslint . --max-warnings 0';
  assert.deepEqual(gateChains(`mkdir -p node_modules/@eslint\nln -sf a b\n${eslint}`), [[['npx', '--no-install', 'eslint', '.', '--max-warnings', '0']]]);
  assert.deepEqual(gateChains('npm run typecheck'), [[['npm', 'run', 'typecheck']]]);
  assert.deepEqual(gateChains('npm run lint'), [[['npm', 'run', 'lint']]]);
  assert.deepEqual(gateChains('bash scripts/test-load-dotenv.sh'), [[['bash', 'scripts/test-load-dotenv.sh']]]);
  assert.deepEqual(gateChains('./scripts/check-doc-env-vars.sh'), [[['./scripts/check-doc-env-vars.sh']]]);
  assert.deepEqual(gateChains('scripts/test-macos-agent-updater.sh'), [[['scripts/test-macos-agent-updater.sh']]]);
  assert.deepEqual(gateChains('bash -n deploy.sh && bash -n scripts/verify-image-revisions.sh'),
    [[['bash', '-n', 'deploy.sh']], [['bash', '-n', 'scripts/verify-image-revisions.sh']]]);
});

test('what is not a check stays out: builds, image pulls, the stack, a suite named by the matrix', () => {
  for (const run of ['./scripts/pull-base-images.sh', './scripts/ci-stack.sh build ui x', 'npm run test:p2p', 'npm run dev',
    'scripts/place-committed-wasm-glue.sh', '${{ github.workspace }}/node_modules/.bin/eslint . | tee log']) {
    let chains;
    try { chains = gateChains(run); } catch { chains = 'refused'; }
    assert.ok(chains === 'refused' || chains.length === 0, `${run} -> ${JSON.stringify(chains)}`);
  }
});
