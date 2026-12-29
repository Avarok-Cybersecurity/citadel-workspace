import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CALENDAR_GLUE_CHECK, CI_ONLY, CODEC_CHECK, leaveToCi } from './preflight-ci-only.mjs';
import { selectChecks } from './change-tiers.mjs';
import { readsPath } from './ui-test-reads.mjs';
import { wasmChecks } from './preflight-wasm-checks.mjs';
import { parallelSafe } from './preflight-run.mjs';

const check = (cmd, args, extra = {}) => ({ name: [cmd, ...args].join(' '), cmd, args, cwd: '.', env: {}, tiers: new Set(['ui']), ...extra });
const isCiOnly = (c) => leaveToCi(c).tiers.has(CI_ONLY);

test('the slow kinds CI already runs are left to CI', () => {
  assert.ok(isCiOnly(check('cargo', ['clippy', '--workspace', '--all-targets', '--', '-D', 'warnings'])));
  assert.ok(isCiOnly(check('cargo', ['test', '--workspace'])));
  assert.ok(isCiOnly(check('cargo', ['test', '--locked', '-p', 'compute-pool-core'])));
  assert.ok(isCiOnly(check('cargo', ['nextest', 'run', '--locked'])));
  assert.ok(isCiOnly(check('npx', ['vitest', 'run'])));
  assert.ok(isCiOnly(check('npx', ['tsc', '-p', 'tsconfig.app.json', '--noEmit'])));
  assert.ok(isCiOnly(check('npm', ['run', 'check:ui-sweep'], { relevance: { browser: true } })));
});

test('the cheap and the late-failing stay in the hooks', () => {
  assert.equal(isCiOnly(check('cargo', ['fmt', '--all', '--check'])), false);
  assert.equal(isCiOnly(check('cargo', ['check', '-p', 'citadel-internal-service-wasm-client', '--target', 'wasm32-unknown-unknown'])), false);
  assert.equal(isCiOnly(check('npx', ['eslint', '.', '--max-warnings', '0'])), false);
  assert.equal(isCiOnly(check('npx', ['tsc', '--noEmit', '-p', 'tsconfig.json'])), false, 'the generated bindings typecheck is seconds');
  assert.equal(isCiOnly(check('npm', ['run', 'check:bundle'], { relevance: { browser: false } })), false);
  assert.equal(isCiOnly(CODEC_CHECK('.')), false);
});

test('a WASM staleness gate never blocks the push that gets its binary built', () => {
  for (const gate of ['check-wasm-matches-its-source', 'check-agent-wasm-matches-its-source']) {
    assert.ok(isCiOnly(check('node', [`scripts/${gate}.mjs`], { relevance: { browser: false } })), gate);
  }
  assert.equal(isCiOnly(check('node', ['scripts/check-wasm-rebuild-triggers-match-the-stamp.mjs'], { relevance: { browser: false } })), false);
});

test('marking adds a tier and keeps the rest of the check', () => {
  const c = check('npx', ['vitest', 'run'], { reads: ['contracts'] });
  const marked = leaveToCi(c);
  assert.deepEqual([...marked.tiers], ['ui', CI_ONLY]);
  assert.deepEqual(marked.reads, ['contracts']);
  assert.deepEqual([...c.tiers], ['ui'], 'the input is not mutated');
});

test('a CI-only check runs in neither hook, and in a full preflight', () => {
  const vitest = leaveToCi(check('npx', ['vitest', 'run']));
  const names = (hook) => selectChecks([vitest], hook, ['citadel-workspaces/src/a.ts'], []).map((c) => c.name);
  assert.deepEqual(names('pre-push'), []);
  assert.deepEqual(names('pre-commit'), []);
  assert.deepEqual(names('full'), ['npx vitest run']);
});

test('the codec check runs at pre-push when what the codec is built from changes, and not otherwise', () => {
  const codec = CODEC_CHECK('.');
  const at = (path) => selectChecks([codec], 'pre-push', [path], ['citadel-workspace-types']).length === 1;
  assert.equal(at('citadel-workspace-types/src/lib.rs'), true, 'bot/types-bump: the vendored codec embeds these types');
  assert.equal(at('citadel-workspace-codec/src/lib.rs'), true);
  assert.equal(at('citadel-workspace-client-ts/codec/workspace_codec.js'), true);
  assert.equal(at('citadel-workspaces/public/workspace-codec/workspace_codec_bg.wasm'), true);
  assert.equal(at('docs/README.md'), false);
  assert.equal(at('citadel-workspaces/src/App.tsx'), false);
  assert.equal(selectChecks([codec], 'pre-commit', ['citadel-workspace-codec/src/lib.rs'], []).length, 0, 'a wasm build is not a commit-time cost');
  assert.ok(codec.reads.every((r) => readsPath(codec.reads, `${r}/x`)));
  assert.equal(codec.serial, true, 'it runs cargo: under the hook lock, not in the parallel node pool');
});

test('the Calendar glue check runs at pre-push when the Calendar or the app SDK types change', () => {
  const glue = CALENDAR_GLUE_CHECK('.');
  assert.equal(isCiOnly(glue), false);
  const picked = (hook, path) => selectChecks([glue], hook, [path], []).length === 1;
  assert.ok(picked('pre-push', 'citadel-internal-service/citadel-app-sdk-types/src/capability.rs'), 'the glue compiles these types');
  assert.ok(picked('pre-push', 'apps/first-party/calendar/core/src/lib.rs'));
  assert.ok(picked('pre-push', 'citadel-workspaces/public/calendar/calendar_glue_bg.wasm'));
  assert.equal(picked('pre-push', 'citadel-workspaces/src/App.tsx'), false);
  assert.equal(picked('pre-commit', 'apps/first-party/calendar/core/src/lib.rs'), false);
  assert.equal(glue.serial, true);
});

test('a change to the protocol builds it for wasm32 before the push, not the commit', () => {
  const protocol = wasmChecks('.', 'agent').find((c) => c.name === 'protocol compiles for wasm32');
  assert.equal(isCiOnly(protocol), false);
  const picked = (hook, paths) => selectChecks([protocol], hook, paths, []).length === 1;
  assert.ok(picked('pre-push', ['citadel-protocol/citadel_proto/src/proto/link/reattach/v3/key.rs']));
  assert.equal(picked('pre-commit', ['citadel-protocol/citadel_proto/src/lib.rs']), false);
  assert.equal(picked('pre-push', ['citadel-workspaces/src/App.tsx']), false);
});

test('eslint shares the pool while it only reads; what writes, or builds, does not', () => {
  const npx = (...args) => parallelSafe({ cmd: 'npx', args });
  assert.equal(npx('--no-install', 'eslint', '.', '--max-warnings', '0'), true);
  assert.equal(npx('eslint', '--fix', '.'), false);
  assert.equal(npx('eslint', '--cache', '.'), false);
  assert.equal(npx('tsc', '-p', 'eslint'), false);
  assert.equal(parallelSafe({ cmd: 'node', args: ['x.mjs'], serial: true }), false);
});
