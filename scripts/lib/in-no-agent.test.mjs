/**
 * Which changes move the agent's version, asked of real git in a throwaway repository, as
 * agent-release-state.mjs asks it: a page-only change does not, and everything else still does.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, posix } from 'node:path';
import { IN_NO_AGENT, namedTestEntries } from './in-no-agent.mjs';
import { ROOT } from './remap-paths.mjs';
import { adoptScratchEnv, scratchGit } from './scratch-git.mjs';
import { listedPaths } from './source-trees.mjs';

adoptScratchEnv(process.env);
const SCRATCH = realpathSync(mkdtempSync(join(tmpdir(), 'in-no-agent-')));
process.on('exit', () => rmSync(SCRATCH, { recursive: true, force: true }));
const { git } = scratchGit(SCRATCH);
git(SCRATCH, 'init', '-q', '-b', 'master');
const gitDir = execFileSync('git', ['rev-parse', '--absolute-git-dir'], { cwd: ROOT, encoding: 'utf8' }).trim();

function commit(path, text) {
  mkdirSync(dirname(join(SCRATCH, path)), { recursive: true });
  writeFileSync(join(SCRATCH, path), text);
  git(SCRATCH, 'add', path);
  git(SCRATCH, 'commit', '-q', '-m', path);
}

// The script's own list, read from its source: running it asks GitHub.
const script = readFileSync(join(ROOT, 'scripts/agent-release-state.mjs'), 'utf8');
// It names the SDK crates through the list the WASM stamp reads; that list is read from this checkout.
const AGENT_INPUTS = new Function('listedPaths', 'posix', `return ${/export const AGENT_INPUTS = (\[[\s\S]*?\n\]);/.exec(script)[1]}`)(
  (file) => listedPaths(join(ROOT, file)), posix);

const HERE = 'citadel-internal-service';
const CLIENT = `${HERE}/typescript-client`;
/** Whether a new file at `path`, and then an edit of it, is a change to the agent. */
function isAgentChange(path) {
  commit('README.md', `before ${path}`);
  const seen = ['added', 'edited'].map((text) => {
    commit(path, text);
    return git(SCRATCH, 'diff', '--name-only', 'HEAD~1', 'HEAD', '--', ...AGENT_INPUTS, ...IN_NO_AGENT) === path;
  });
  assert.equal(seen[0], seen[1], `${path}: added and edited are judged alike`);
  return seen[0];
}

test('the gate asks with the exclusions', () => {
  assert.match(script, /"--", \.\.\.AGENT_INPUTS, \.\.\.IN_NO_AGENT\]/);
});

test('what an agent is built from moves its version', () => {
  for (const path of [
    `${CLIENT}/src/types/SessionInformation.ts`,
    `${HERE}/citadel-internal-service/src/kernel/mod.rs`,
    `${HERE}/intersession-layer-messaging/src/lib.rs`,
    `${HERE}/intersession-layer-messaging/src/tests/mod.rs`,
    `${HERE}/intersession-layer-messaging/Cargo.toml`,
    `${HERE}/intersession-layer-messaging/build.rs`,
    `${HERE}/citadel-internal-service-wasm-agent/src/lib.rs`,
    `${HERE}/citadel-internal-service-wasm-agent/worker/agent-worker.js`,
    `${HERE}/citadel-internal-service-wasm-agent/Cargo.toml`,
    `${HERE}/Cargo.toml`,
    `${HERE}/Cargo.lock`,
    'Cargo.toml',
    'citadel-protocol/Cargo.toml',
    'citadel-protocol/citadel_proto/src/lib.rs',
    'citadel-protocol/citadel_user/src/backend/mod.rs',
    'citadel-workspace-internal-service/src/main.rs',
    'citadel-workspace-internal-service/src/apps_authority.rs',
    'citadel-workspace-internal-service/src/apps_authority_tests.rs',
    // Root crates the native agent compiles (check-wasm-source-lists-are-complete holds the list to cargo).
    'citadel-workspace-types/src/lib.rs',
    'citadel-support-signature/src/lib.rs',
    'packaging/windows/agent.wxs',
  ]) assert.ok(isAgentChange(path), path);
});

test('the rest of citadel-internal-service does too, whatever is added to it', () => {
  for (const path of [
    `${CLIENT}/package.json`,
    `${CLIENT}/package-lock.json`,
    `${CLIENT}/tsconfig.json`,
    `${CLIENT}/src/a-new-folder/file.ts`,
    `${CLIENT}/a-new-folder/file.ts`,
    `${HERE}/a-new-crate/src/lib.rs`,
    `${HERE}/citadel-internal-service/e2e/file.rs`,
    `${HERE}/a-new-crate/src/transport/mod.rs`,
    `${HERE}/a-new-crate/tests/file.rs`,
    `${HERE}/citadel-internal-service/tests/common/src/lib.rs`,
    `${HERE}/citadel-internal-service/tests/common/Cargo.toml`,
    `${HERE}/citadel-internal-service/tests/fixtures/updater/latest.json`,
    `${HERE}/citadel-internal-service/tests/a-new-folder/file.rs`,
    `${HERE}/intersession-layer-messaging/a-new-folder/file.rs`,
    `${HERE}/ci/check-docker-copies-every-member.mjs`,
    `${HERE}/ci/a-new-file.sh`,
  ]) assert.ok(isAgentChange(path), path);
});

test('the page-only client sources, the E2E page and the integration tests do not', () => {
  for (const path of [
    `${CLIENT}/src/index.ts`,
    `${CLIENT}/src/transport/worker-agent.ts`,
    `${CLIENT}/src/transport/worker-agent.test.ts`,
    `${HERE}/citadel-internal-service-wasm-agent/e2e/page.js`,
    `${HERE}/intersession-layer-messaging/tests/piggybacked_acks.rs`,
    `${HERE}/intersession-layer-messaging/tests/support/mod.rs`,
    `${HERE}/citadel-internal-service/tests/file.rs`,
    `${HERE}/citadel-internal-service/tests/wt_upgrade_support/each_once.rs`,
    `${HERE}/ci/Dockerfile.websocket-server`,
    `${HERE}/ci/docker-compose.test.yml`,
    'citadel-workspace-internal-service/src/apps_authority_session_tests.rs',
    'citadel-workspaces/src/App.tsx',
    'citadel-docs/crates/cdoc-model/src/lib.rs',
  ]) assert.ok(!isAgentChange(path), path);
});

test('the one thing the builds read of the client is where they read it', () => {
  const hash = readFileSync(join(ROOT, HERE, 'citadel-internal-service-types/build_types_hash.rs'), 'utf8');
  assert.equal(/const BINDINGS: &str = "([^"]+)"/.exec(hash)?.[1], '../typescript-client/src/types');
  assert.deepEqual(IN_NO_AGENT.filter((spec) => spec.includes('src/types')), []);
});

test('the test module named in the agent\'s src/ is compiled for tests alone', () => {
  const src = join(ROOT, 'citadel-workspace-internal-service/src');
  const takes = git(SCRATCH, `--git-dir=${gitDir}`, 'grep', '-l', 'apps_authority_\\(session_\\)*tests', 'HEAD', '--', '*.rs').split('\n');
  assert.deepEqual(takes.map((line) => posix.basename(line)), ['apps_authority.rs', 'apps_authority_tests.rs']);
  assert.match(readFileSync(join(src, 'apps_authority.rs'), 'utf8'), /#\[cfg\(test\)\]\r?\n#\[path = "apps_authority_tests\.rs"\]\r?\nmod /);
});

test('no source takes a file out of the excluded tests', () => {
  const ILM_TESTS = `${HERE}/intersession-layer-messaging/tests/`;
  const AGENT_TESTS = `${HERE}/citadel-internal-service/tests/`;
  const excluded = (file) => file.startsWith(ILM_TESTS)
    || (file.startsWith(AGENT_TESTS) && /^[^/]+\.rs$|^[^/]+_support\//.test(file.slice(AGENT_TESTS.length)));
  const takes = git(SCRATCH, `--git-dir=${gitDir}`, 'grep', '-E', String.raw`(include(_str|_bytes)?!\(|#\[path *= *)"[^"]+"`, 'HEAD', '--', '*.rs')
    .split('\n')
    .map((line) => /^HEAD:([^:]+):.*(?:include\w*!\(|path *= *)"([^"]+)"/.exec(line))
    .map(([, from, path]) => ({ from, file: join(dirname(from), path) }));
  assert.ok(takes.some((t) => t.file.includes('/tests/fixtures/')), 'the search finds the updater\'s fixtures');
  assert.deepEqual(takes.filter((t) => excluded(t.file) && !excluded(t.from)), []);
});

test('a tests/ entry that code outside it names is found whatever ends the lines of the checkout', () => {
  const crate = `${HERE}/a-crate-of-its-own`;
  const source = ['//! a fixture', 'const F: &[u8] = include_bytes!("../tests/fixtures/one.bin");', ''];
  for (const end of ['\n', '\r\n']) {
    // As the checkout has it: git's own copy ends its lines one way.
    commit(`${crate}/src/lib.rs`, source.join(end));
    commit(`${crate}/tests/fixtures/one.bin`, `one, ${JSON.stringify(end)}`);
    assert.deepEqual(namedTestEntries(SCRATCH, [crate]), new Map([[crate, new Set(['fixtures'])]]), JSON.stringify(end));
  }
});
