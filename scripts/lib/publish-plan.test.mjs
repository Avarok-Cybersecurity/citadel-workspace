import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cratesOf, patchedReach, planPublish } from './publish-plan.mjs';

const dep = (name, over = {}) => ({ name, kind: null, hasVersion: true, ...over });
const crate = (name, deps = [], over = {}) => ({ name, version: '1.0.0', publishable: true, deps, ...over });
const facts = (over = {}) => ({ published: new Map(), differs: new Set(), ...over });

test('dependencies publish first, ties alphabetically', () => {
  const plan = planPublish([crate('sdk', [dep('net'), dep('io')]), crate('net', [dep('io')]), crate('io'), crate('aaa')], facts());
  assert.deepEqual(plan.publish, ['aaa', 'io', 'net', 'sdk']);
  assert.deepEqual(plan.blockers, []);
});

test('a versioned dev-dependency orders too; one without a version is dropped by cargo and does not', () => {
  assert.deepEqual(planPublish([crate('a', [dep('z', { kind: 'dev' })]), crate('z')], facts()).publish, ['z', 'a']);
  assert.deepEqual(planPublish([crate('a', [dep('a', { kind: 'dev', hasVersion: false })])], facts()).publish, ['a']);
});

test('a cycle is a blocker that names its crates', () => {
  const plan = planPublish([crate('a', [dep('b')]), crate('b', [dep('a', { kind: 'dev' })]), crate('c')], facts());
  assert.deepEqual(plan.publish, ['c']);
  assert.match(plan.blockers.join(), /cycle.*a.*b/);
});

test('an unchanged published crate is skipped', () => {
  const plan = planPublish([crate('a')], facts({ published: new Map([['a', new Set(['1.0.0'])]]) }));
  assert.deepEqual([plan.publish, plan.bump], [[], []]);
});

test('a published version whose contents changed needs a bump, and so does every crate above it', () => {
  const published = new Map(['io', 'net', 'sdk', 'other'].map((n) => [n, new Set(['1.0.0'])]));
  const plan = planPublish([crate('sdk', [dep('net')]), crate('net', [dep('io')]), crate('io'), crate('other')], facts({ published, differs: new Set(['io']) }));
  assert.deepEqual(plan.bump.map((b) => b.name), ['io', 'net', 'sdk']);
  assert.match(plan.bump[1].reason, /io/);
  assert.deepEqual(plan.publish, []);
});

test('a new crate above one that must move waits for it: today it would build against the old one', () => {
  const plan = planPublish([crate('top', [dep('mid')]), crate('mid', [dep('types')]), crate('types'), crate('free')],
    facts({ published: new Map([['types', new Set(['1.0.0'])]]), differs: new Set(['types']) }));
  assert.deepEqual(plan.publish, ['free']);
  assert.deepEqual(plan.waits, [{ name: 'mid', on: ['types'] }, { name: 'top', on: ['mid'] }]);
});

test('a dev-dependency that bumps does not force a bump of its user', () => {
  const published = new Map([['a', new Set(['1.0.0'])], ['log', new Set(['1.0.0'])]]);
  const plan = planPublish([crate('a', [dep('log', { kind: 'dev' })]), crate('log')], facts({ published, differs: new Set(['log']) }));
  assert.deepEqual(plan.bump.map((b) => b.name), ['log']);
});

test('dependencies crates.io cannot resolve are blockers', () => {
  const noVersion = planPublish([crate('a', [dep('b', { hasVersion: false })]), crate('b')], facts());
  assert.match(noVersion.blockers.join(), /a -> b.*version/);
  const notPublished = planPublish([crate('a', [dep('b')]), crate('b', [], { publishable: false })], facts());
  assert.match(notPublished.blockers.join(), /a -> b.*publish = false/);
  const git = planPublish([crate('a', [dep('g', { git: 'https://x/g', hasVersion: false })])], facts());
  assert.match(git.blockers.join(), /a -> g.*git/);
});

test('a name crates.io does not know is reported as new', () => {
  assert.deepEqual(planPublish([crate('a')], facts({ published: new Map([['a', new Set()]]) })).isNew, ['a']);
});

const pkg = (name, over = {}) => ({ id: name, name, version: '1.0.0', source: null, publish: null, dependencies: [], ...over });
const node = (id, ...deps) => ({ id, deps: deps.map((pkgId) => ({ pkg: pkgId, dep_kinds: [{ kind: null }] })) });

test('cargo metadata becomes crates: members only, with local and git dependencies', () => {
  const metadata = { workspace_members: ['a', 'x'], packages: [
    pkg('a', { dependencies: [
      { name: 'b', kind: null, req: '^1', path: '/b', source: null }, { name: 'self', kind: 'dev', req: '*', path: '/a', source: null },
      { name: 'serde', kind: null, req: '^1', source: 'registry+x' }, { name: 'g', kind: 'build', req: '*', source: 'git+https://x/g' }] }),
    pkg('x', { publish: [] }), pkg('serde', { source: 'registry+x' })] };
  const [a, x] = cratesOf(metadata);
  assert.deepEqual(a.deps, [{ name: 'b', kind: null, hasVersion: true }, { name: 'self', kind: 'dev', hasVersion: false }, { name: 'g', kind: 'build', hasVersion: false, git: 'git+https://x/g' }]);
  assert.equal(x.publishable, false);
});

test('a patched crate names every published crate that loses the patch', () => {
  const metadata = {
    workspace_members: ['sdk', 'wire', 'log', 'demo'],
    packages: [pkg('sdk'), pkg('wire'), pkg('log'), pkg('demo', { publish: [] }), pkg('quinn', { source: 'registry+x' }), pkg('quinn-proto', { source: 'git+https://x/quinn?rev=1#1' })],
    resolve: { nodes: [node('sdk', 'wire'), node('wire', 'quinn'), node('quinn', 'quinn-proto'), node('quinn-proto'), node('log'), node('demo', 'sdk')] },
  };
  assert.deepEqual(patchedReach(metadata), [{ crate: 'quinn-proto', version: '1.0.0', source: 'git+https://x/quinn?rev=1#1', reaches: ['sdk', 'wire'] }]);
});

test('a patched crate reached only through a dev-dependency reaches no user', () => {
  const metadata = {
    workspace_members: ['a'], packages: [pkg('a'), pkg('q', { source: 'git+x' })],
    resolve: { nodes: [{ id: 'a', deps: [{ pkg: 'q', dep_kinds: [{ kind: 'dev' }] }] }, node('q')] },
  };
  assert.deepEqual(patchedReach(metadata)[0].reaches, []);
});
