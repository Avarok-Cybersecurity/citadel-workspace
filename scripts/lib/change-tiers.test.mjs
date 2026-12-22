import { test } from 'node:test';
import assert from 'node:assert/strict';
import { crateOf, gateIsRelevant, namesTopLevel, readsWholeRepo, selectChecks, tiersFor } from './change-tiers.mjs';

const CRATES = ['citadel-workspace-server-kernel', 'citadel-workspace-types', 'citadel-workspace-server-kernel/tests/common'];

test('UI-only changes are the ui tier', () => {
  assert.deepEqual([...tiersFor(['citadel-workspaces/src/App.tsx'], CRATES)], ['ui']);
});

test('the UI files the kernel builds in are also rust:root', () => {
  for (const file of ['citadel-workspaces/src/app-destinations.json', 'citadel-workspaces/src/app-route-paths.json']) {
    assert.deepEqual([...tiersFor([file], CRATES)].sort(), ['rust:root', 'ui'], file);
  }
});

test('the client package is both UI input and a parent script target', () => {
  assert.deepEqual([...tiersFor(['citadel-workspace-client-ts/src/index.ts'], CRATES)].sort(), ['parent', 'ui']);
});

test('Rust in a root crate, and the root manifests, are rust:root', () => {
  assert.deepEqual([...tiersFor(['citadel-workspace-types/src/lib.rs'], CRATES)], ['rust:root']);
  assert.deepEqual([...tiersFor(['Cargo.lock'], CRATES)], ['rust:root']);
});

test("the agent's workspace, ILM inside it included, is rust:agent", () => {
  assert.deepEqual([...tiersFor(['citadel-internal-service/src/lib.rs', 'citadel-internal-service/intersession-layer-messaging/src/lib.rs'], CRATES)], ['rust:agent']);
});

test('anything unrecognised checks more, never nothing', () => {
  assert.deepEqual([...tiersFor(['.github/workflows/validate.yml', 'tools/x/src/main.rs'], CRATES)], ['parent']);
});

test('a path belongs to the deepest crate containing it', () => {
  assert.equal(crateOf('citadel-workspace-server-kernel/tests/common/src/lib.rs', CRATES), 'citadel-workspace-server-kernel/tests/common');
  assert.equal(crateOf('citadel-workspace-server-kernel/src/lib.rs', CRATES), 'citadel-workspace-server-kernel');
  assert.equal(crateOf('docs/x.rs', CRATES), null);
});

test('a gate is relevant when its source names the top-level directory, or it is the changed file', () => {
  const gate = { script: 'scripts/check-x.mjs', source: "join(ROOT, 'citadel-workspaces', 'src')", cwdArea: null, wholeRepo: false, browser: false, inputs: [] };
  assert.equal(gateIsRelevant(gate, ['citadel-workspaces/src/a.ts']), true);
  assert.equal(gateIsRelevant(gate, ['citadel-workspace-types/src/lib.rs']), false);
  assert.equal(gateIsRelevant(gate, ['scripts/check-x.mjs']), true);
  assert.equal(gateIsRelevant({ ...gate, wholeRepo: true }, ['anything']), true);
  assert.equal(gateIsRelevant({ ...gate, source: '', cwdArea: 'citadel-workspaces' }, ['citadel-workspaces/x']), true);
});

test('a gate with declared inputs is selected by them alone: prose in its source selects nothing', () => {
  // A history comment naming docs/ and the agent once put a production build on such pushes.
  const source = "// was moved out of docs/ when citadel-internal-service grew its own copy\nexecFileSync('git', ['ls-files'])";
  const gate = { script: 'citadel-workspaces/scripts/check-bundle-budget.mjs', source, cwdArea: 'citadel-workspaces', wholeRepo: true, browser: false,
    inputs: ['citadel-workspaces', 'citadel-internal-service/typescript-client', 'package-lock.json'] };
  assert.equal(gateIsRelevant(gate, ['docs/TESTING.md']), false, 'prose names docs/');
  assert.equal(gateIsRelevant(gate, ['citadel-internal-service', 'citadel-internal-service/citadel-internal-service/src/lib.rs']), false, 'prose names the agent');
  assert.equal(gateIsRelevant(gate, ['citadel-internal-service', 'citadel-internal-service/typescript-client/src/index.ts']), true);
  assert.equal(gateIsRelevant(gate, ['package-lock.json']), true);
  assert.equal(gateIsRelevant(gate, ['package-lock.json.bak']), false, 'an input is a path, not a prefix of a name');
  assert.equal(gateIsRelevant(gate, ['citadel-workspaces/scripts/check-bundle-budget.mjs']), true);
});

test('a gate that lists every tracked file reads the whole repo', () => {
  assert.equal(readsWholeRepo("execFileSync('git', ['ls-files'])"), true);
  assert.equal(readsWholeRepo("readdirSync(join(ROOT, 'docs'))"), false);
});

test("a gate that walks the tree from '.' reads the whole repo (doc file refs did, and lost apps/ to a narrower match)", () => {
  assert.equal(readsWholeRepo("(function walk(dir) { readdirSync(join(ROOT, dir)) })('.');"), true);
  assert.equal(readsWholeRepo("readdirSync('.').filter((f) => /^docker-compose/.test(f))"), true);
  assert.equal(readsWholeRepo("join(ROOT, './x')"), false);
});

test('a top-level name counts as a whole name only, never inside a longer one', () => {
  for (const s of ["join(ROOT, 'docs')", '"docs/x.md"', '`${ROOT}/docs/x`', "'../docs/a'", 'the docs say']) assert.equal(namesTopLevel(s, 'docs'), true, s);
  for (const s of ["'./lib/docs-harness/serve.mjs'", 'citadel-docs', 'cdocs', 'docs_x']) assert.equal(namesTopLevel(s, 'docs'), false, s);
  assert.equal(namesTopLevel("'package.json'", 'package.json'), true);
  assert.equal(namesTopLevel("'xpackage.json'", 'package.json'), false);
  assert.equal(namesTopLevel("'a-b'", 'a.b'), false, 'a dot in the name is literal');
});

test('a browser gate is selected by the directories it names whole, a static gate by any mention', () => {
  const docsHarness = { script: 'citadel-workspaces/scripts/check-docs-crispness.mjs', source: "from './lib/docs-harness/serve.mjs'", cwdArea: 'citadel-workspaces', wholeRepo: false, inputs: [] };
  assert.equal(gateIsRelevant({ ...docsHarness, browser: true }, ['docs/TESTING.md']), false, 'REL-1124: a docs-only commit ran four browser gates');
  assert.equal(gateIsRelevant({ ...docsHarness, browser: true }, ['citadel-workspaces/src/a.tsx']), true, 'what it judges still selects it');
  assert.equal(gateIsRelevant({ ...docsHarness, browser: false }, ['docs/TESTING.md']), true, 'a static gate keeps the wide match');
  assert.throws(() => gateIsRelevant({ ...docsHarness }, ['docs/x']), /browser must be true or false/);
});

const c = (name, tiers, relevance) => ({ name, tiers: new Set(tiers), relevance });
const CHECKS = [
  c('env', ['env']),
  c('pointers', ['push']),
  c('staged eslint', ['pre-commit-only']),
  c('ui static', ['ui'], { script: 's', source: 'citadel-workspaces', cwdArea: 'citadel-workspaces', wholeRepo: false, browser: false, inputs: [] }),
  c('parent static', ['parent'], { script: 'p', source: 'docs', cwdArea: null, wholeRepo: false, browser: false, inputs: [] }),
  c('vitest', ['ui']),
  c('slow static', ['ui', 'not-pre-commit'], { script: 'x', source: '', cwdArea: 'citadel-workspaces', wholeRepo: false, browser: true, inputs: [] }),
  c('clippy root', ['rust:root']),
  c('production bundle', ['ui', 'not-pre-commit'], { script: null, source: '', cwdArea: 'citadel-workspaces', wholeRepo: false, browser: false, inputs: ['package.json', 'package-lock.json'] }),
  c('heavy image', []),
  c('ui vitest', ['ui', 'ci-only']),
];
const names = (hook, paths) => selectChecks(CHECKS, hook, paths, CRATES).map((x) => x.name);

test('pre-commit: env, staged-file checks and relevant static gates only', () => {
  assert.deepEqual(names('pre-commit', ['citadel-workspaces/src/a.ts']), ['env', 'staged eslint', 'ui static']);
});

test('pre-push of a UI change: the ui tier and the push checks, no Rust, nothing heavy', () => {
  assert.deepEqual(names('pre-push', ['citadel-workspaces/src/a.ts']), ['env', 'pointers', 'ui static', 'vitest', 'slow static', 'production bundle']);
});

test('pre-push of a Rust change runs that workspace and not the UI', () => {
  assert.deepEqual(names('pre-push', ['citadel-workspace-types/src/lib.rs']), ['env', 'pointers', 'clippy root']);
});

test('pre-push of a script change runs every parent gate', () => {
  assert.deepEqual(names('pre-push', ['scripts/check-new.mjs']), ['env', 'pointers', 'parent static']);
});

test('full runs everything but the staged-file variants', () => {
  assert.deepEqual(names('full', []), ['env', 'pointers', 'ui static', 'parent static', 'vitest', 'slow static', 'clippy root', 'production bundle', 'heavy image', 'ui vitest']);
});

test('the production bundle runs on a push of the UI or of the root lockfile, never on a commit or a docs push', () => {
  assert.ok(names('pre-push', ['package-lock.json']).includes('production bundle'), 'a dependency bump changes the bundle');
  assert.ok(names('pre-push', ['package.json']).includes('production bundle'));
  assert.ok(!names('pre-push', ['docs/TESTING.md']).includes('production bundle'), 'a docs push pays for no build');
  assert.ok(!names('pre-commit', ['citadel-workspaces/src/a.ts']).includes('production bundle'), 'a commit rebuilds nothing');
});

test('relevance refuses a gate that does not say what it reads beyond its area', () => {
  assert.throws(() => gateIsRelevant({ script: 's', source: '', cwdArea: null, wholeRepo: false, browser: false }, ['x']), /inputs must list/);
});
