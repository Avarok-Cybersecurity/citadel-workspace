/**
 * A tier may skip a gate on a pass found by what the gate read (read-trace.mjs), then build. The push
 * that follows looks the pass up again, over the new dist/. "ports and profiles" was refused there
 * right after its tier had passed: its pass named dist/, which the gate never reads. So a gate is
 * keyed on dist/ only if it reads it, and one that does read it runs again after the build.
 * Real git repositories in a temp directory: no mocks.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterBuild } from './preflight-build-first.mjs';
import { planStamps, recordPasses } from './preflight-stamp-io.mjs';
import { ENV, fixture, put } from './preflight-stamp-fixture.mjs';
import { WORLD_IGNORED_INPUTS } from './preflight-world-io.mjs';
import { dependenciesOf } from './read-trace-spawn.mjs';

/** Another environment as far as the whole-tree key goes, and the same one to a gate that compiles nothing: only a traced pass is found. */
const ELSEWHERE = { ...ENV, CARGO_INCREMENTAL: '0' };
const gate = (f) => ({ name: 'a gate', cmd: 'node', args: ['gate.mjs'], cwd: f.root, env: {}, tiers: new Set(['parent']) });
const plan = (f, check, env) => planStamps({ root: f.root, checks: [check], tier: 'pre-push', env, dir: join(f.base, 'stamps'), now: Date.now() });
const runs = (f, check) => plan(f, check, ELSEWHERE).plan[0].decision.run;
/** As vite writes one: a new index.html, and assets named after their content. */
function build(f) {
  put(join(f.root, 'citadel-workspaces', 'dist', 'index.html'), '<html>another build</html>');
  put(join(f.root, 'citadel-workspaces', 'dist', 'assets', 'index-C3jwEr5I.js'), 'export {};\n');
}

function passed(f, check, reads) {
  const { world, plan: [{ key }] } = plan(f, check, ENV);
  recordPasses({ root: f.root, env: ENV, dir: join(f.base, 'stamps'), world, hook: 'pre-push', now: Date.now(), passes: [{ key, name: check.name, ms: 1, check, reads }] });
}
const readsOfCommand = (f, [file, ...args]) => dependenciesOf({ root: f.root, file, args, cwd: f.root, traced: true, isNode: () => false })
  .map((d) => JSON.stringify([d.kind, d.specs ?? (d.kind === 'tree' ? '' : d.path)]));

for (const command of ['portolan check --root ROOT', 'git ls-files', 'git grep -n x']) {
  test(`a pass of a gate that runs '${command}' outlives a build, and not a change to a source`, () => {
    const f = fixture();
    try {
      const check = gate(f);
      passed(f, check, readsOfCommand(f, command.replace('ROOT', f.root).split(' ')));
      assert.equal(runs(f, check), false, 'the pass is found by what the gate read');
      build(f);
      assert.equal(runs(f, check), false, 'the gate never reads dist/');
      put(join(f.root, 'citadel-workspaces', 'new.ts'), 'export {};\n');
      assert.equal(runs(f, check), true, 'negative control: a new source file is one of its inputs');
    } finally { f.done(); }
  });
}

test('a gate skipped before the build runs after it when it read the dist/ the build replaced', () => {
  const f = fixture();
  try {
    const check = gate(f);
    passed(f, check, ['["content","citadel-workspaces/dist/index.html"]']);
    assert.equal(runs(f, check), false);
    build(f);
    const waiting = { name: 'already to run' };
    const replanned = plan(f, check, ELSEWHERE).plan;
    assert.deepEqual(afterBuild({ rest: [waiting], replanned }), [waiting, check]);
    assert.deepEqual(afterBuild({ rest: [waiting, check], replanned }), [waiting, check], 'once, when it was to run anyway');
  } finally { f.done(); }
});

test('negative control: a gate whose pass still holds after the build is not run again', () => {
  const f = fixture();
  try {
    const check = gate(f);
    passed(f, check, ['["content","package.json"]']);
    build(f);
    assert.deepEqual(afterBuild({ rest: [], replanned: plan(f, check, ELSEWHERE).plan }), []);
  } finally { f.done(); }
});

test('portolan is told to leave out every build output a key can hold', () => {
  const toml = readFileSync(join(import.meta.dirname, '..', '..', 'portolan.toml'), 'utf8');
  const excluded = [.../^exclude = \[([^\]]*)\]/m.exec(toml)[1].matchAll(/"\*\*\/([^"*]+)"/g)].map((m) => m[1]);
  assert.deepEqual(WORLD_IGNORED_INPUTS.filter((path) => !excluded.some((e) => `/${path}`.endsWith(`/${e}`))), []);
});
