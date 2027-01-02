// The full-tunnel test (citadel-workspace-internal-service/tests/netns) decides "Validation passed":
// every run verdict.mjs knows has one job, which nothing can skip or forgive, and a change to
// anything its programs are built from owes it (path-owned-suites.mjs).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, normalize } from 'node:path';
import { test } from 'node:test';
import { CASES } from '../../citadel-workspace-internal-service/tests/netns/verdict.mjs';
import { suitesNotNeeded } from './path-owned-suites.mjs';
import { ROOT } from './remap-paths.mjs';

const read = (path) => readFileSync(join(ROOT, path), 'utf8');
const WORKFLOW = read('.github/workflows/vpn-full-tunnel.yml');
const owes = (path) => !suitesNotNeeded([path]).includes('vpn-full-tunnel');

/** The `mode`s of the matrix, and the script that makes each. */
const legs = (workflow) => [...workflow.matchAll(/^ {10}- mode: (\S+)\n(?: {12}.*\n)*? {12}script: (\S+)$/gm)].map(([, mode, script]) => ({ mode, script }));

/** Why a red case could leave the suite green; empty when none could. */
function waysAround(workflow) {
  const ways = [];
  const modes = legs(workflow).map((leg) => leg.mode);
  for (const mode of Object.keys(CASES)) if (modes.filter((m) => m === mode).length !== 1) ways.push(`${mode} has ${modes.filter((m) => m === mode).length} jobs`);
  for (const mode of modes) if (!Object.hasOwn(CASES, mode)) ways.push(`${mode} is no run of verdict.mjs`);
  if (/continue-on-error|\|\| true/.test(workflow)) ways.push('a failure can be ignored');
  if (/^ {4}if:/m.test(workflow)) ways.push('a job has a condition');
  if (!/^ {10}node "\$NETNS\/verdict\.mjs" "\$MODE"/m.test(workflow)) ways.push('no verdict is asked for');
  return ways;
}

test('each run has one job, and none is forgiven', () => {
  assert.deepEqual(waysAround(WORKFLOW), []);
  for (const { mode, script } of legs(WORKFLOW)) assert.ok(read(`citadel-workspace-internal-service/tests/netns/${script}`).includes(mode), `${script} does not know ${mode}`);
});

test('NEGATIVE: each way around it is seen', () => {
  const changed = (from, to) => {
    assert.ok(WORKFLOW.includes(from), from);
    return waysAround(WORKFLOW.replace(from, to));
  };
  assert.deepEqual(changed('- mode: lent\n', '- mode: full\n'), ['full has 2 jobs', 'lent has 0 jobs']);
  assert.deepEqual(changed('- mode: lent\n', '- mode: other\n'), ['lent has 0 jobs', 'other is no run of verdict.mjs']);
  assert.deepEqual(changed('    strategy:\n', '    continue-on-error: true\n    strategy:\n'), ['a failure can be ignored']);
  assert.deepEqual(changed('    strategy:\n', '    if: false\n    strategy:\n'), ['a job has a condition']);
  assert.deepEqual(changed('node "$NETNS/verdict.mjs"', 'echo'), ['no verdict is asked for']);
});

/** Every folder of this repository the crate in `start` is built from, tests aside. */
function builtFrom(start, root, found = new Set()) {
  if (found.has(start)) return found;
  found.add(start);
  for (const section of read(`${start}/Cargo.toml`).split(/^(?=\[)/m).filter((s) => /^\[(?:target\..*\.)?(?:build-)?dependencies/.test(s))) {
    for (const [, name, rest] of section.matchAll(/^([\w-]+)((?:\.| *=).*)$/gm)) {
      const path = /path = "([^"]+)"/.exec(rest)?.[1];
      const inherited = /workspace *= *true/.test(rest) ? root.get(name) : undefined;
      if (path !== undefined) builtFrom(normalize(`${start}/${path}`), root, found);
      else if (inherited !== undefined) builtFrom(inherited, root, found);
    }
  }
  return found;
}
/** The workspace's own `name = { path = ... }` lines. */
const workspacePaths = (dir) => new Map([...read(join(dir, 'Cargo.toml')).matchAll(/^([\w-]+) *= *\{[^\n]*path = "([^"]+)"/gm)].map(([, name, path]) => [name, normalize(join(dir, path))]));

test('a change to anything its three programs are built from, or to how it runs, owes it', () => {
  const root = new Map(['citadel-protocol', 'citadel-internal-service', '.'].flatMap((dir) => [...workspacePaths(dir)]));
  const built = ['citadel-workspace-internal-service', 'citadel-workspace-server-kernel', 'citadel-internal-service/citadel-vpn-helper'].reduce((found, crate) => builtFrom(crate, root, found), new Set());
  for (const crate of ['citadel-protocol/citadel_proto', 'citadel-internal-service/citadel-vpn-helper-client', 'citadel-workspace-types']) assert.ok(built.has(crate), `${crate} was not followed`);
  assert.deepEqual([...built].filter((crate) => !owes(`${crate}/src/lib.rs`)), []);
  for (const path of ['Cargo.lock', 'Cargo.toml', 'rust-toolchain.toml', '.github/workflows/vpn-full-tunnel.yml', '.github/actions/pinned-caddy/action.yml', 'docker/workspace-server/kernel.toml', 'deploy/turn/probe/turn-client.mjs']) assert.ok(owes(path), path);
  for (const path of ['citadel-workspaces/src/App.tsx', 'docs/GATES.md', 'deploy/tenant-worker/src/lib.rs']) assert.equal(owes(path), false, path);
});
