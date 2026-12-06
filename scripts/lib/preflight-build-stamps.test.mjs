/**
 * A tier that builds dist/ records its passes, and the push hook then finds every one stamped.
 *
 * The production build writes a new dist/ every time (vite.config.ts stamps __BUILD_SEQ__ from the
 * clock), and dist/ is an input of every key (preflight-world-io.mjs). Keyed that way, a tier that
 * built could never record a pass ("the tree changed while the gates ran") and its push was always
 * refused. So only a gate that reads dist/ is keyed on it, and what runs after the build is keyed
 * on the dist/ it made. Real git repositories in a temp directory: no mocks.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { planStamps, recordPasses } from './preflight-stamp-io.mjs';
import { ENV, fixture, put } from './preflight-stamp-fixture.mjs';

function gates(root) {
  const ui = join(root, 'citadel-workspaces');
  return {
    build: { name: 'run build', cmd: 'npm', args: ['run', 'build'], cwd: ui, env: {}, tiers: new Set(['ui']), buildsDist: true },
    reader: { name: 'run check:a11y', cmd: 'npm', args: ['run', 'check:a11y'], cwd: ui, env: {}, tiers: new Set(['ui']), script: 'citadel-workspaces/scripts/check-a11y.mjs' },
    judge: { name: 'run check:bundle', cmd: 'npm', args: ['run', 'check:bundle'], cwd: ui, env: {}, tiers: new Set(['ui']), readsBuild: true },
    other: { name: 'run check:static', cmd: 'npm', args: ['run', 'check:static'], cwd: ui, env: {}, tiers: new Set(['ui']), script: 'citadel-workspaces/scripts/check-static.mjs' },
  };
}

const plan = (f, checks) => planStamps({ root: f.root, checks, tier: 'pre-push', env: ENV, dir: join(f.base, 'stamps'), now: Date.now() });
const keyOf = (stamps, check) => stamps.plan.find((p) => p.check === check).key;
const build = (f, seq) => put(join(f.root, 'citadel-workspaces', 'dist', 'index.html'), `<html>build ${seq}</html>`);

test('a tier that builds records its passes, and the push then finds them all stamped', () => {
  const f = fixture();
  try {
    const { build: b, reader } = gates(f.root);
    const before = plan(f, [b, reader]);
    build(f, 1);
    const after = plan(f, [reader]);
    const note = recordPasses({ root: f.root, env: ENV, dir: join(f.base, 'stamps'), world: after.world, hook: 'pre-push', now: Date.now(),
      passes: [{ key: keyOf(before, b), name: b.name, ms: 1 }, { key: keyOf(after, reader), name: reader.name, ms: 1 }] });
    assert.match(note, /2 pass\(es\) stamped/);
    const atPush = plan(f, [b, reader]);
    assert.deepEqual(atPush.plan.map((p) => p.decision.run), [false, false]);
  } finally { f.done(); }
});

test('the build is not keyed on the dist/ it writes', () => {
  const f = fixture();
  try {
    const { build: b } = gates(f.root);
    const key = keyOf(plan(f, [b]), b);
    build(f, 2);
    assert.equal(keyOf(plan(f, [b]), b), key);
  } finally { f.done(); }
});

test('negative control: the build is still keyed on the source it builds', () => {
  const f = fixture();
  try {
    const { build: b } = gates(f.root);
    const key = keyOf(plan(f, [b]), b);
    put(join(f.root, 'citadel-workspaces', 'vite.config.ts'), 'export default { base: "/x/" };\n');
    assert.notEqual(keyOf(plan(f, [b]), b), key);
  } finally { f.done(); }
});

test('negative control: a gate that reads dist/ is still keyed on it', () => {
  const f = fixture();
  try {
    const { reader } = gates(f.root);
    const key = keyOf(plan(f, [reader]), reader);
    build(f, 3);
    assert.notEqual(keyOf(plan(f, [reader]), reader), key);
  } finally { f.done(); }
});

test('a gate that does not read dist/ keeps its stamp across a build', () => {
  const f = fixture();
  try {
    const { other } = gates(f.root);
    const key = keyOf(plan(f, [other]), other);
    build(f, 4);
    assert.equal(keyOf(plan(f, [other]), other), key);
  } finally { f.done(); }
});

test('negative control: a gate that judges the built bundle is keyed on it', () => {
  const f = fixture();
  try {
    const { judge } = gates(f.root);
    const key = keyOf(plan(f, [judge]), judge);
    build(f, 5);
    assert.notEqual(keyOf(plan(f, [judge]), judge), key);
  } finally { f.done(); }
});
