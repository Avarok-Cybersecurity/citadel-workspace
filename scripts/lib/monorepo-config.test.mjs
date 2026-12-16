import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { folderNamed, parseConfig, withBase } from './monorepo-config.mjs';

const sha = (c) => c.repeat(40);
const good = () => ({
  exports: { parentRepo: 'Org/parent', substantial: { shippedLines: 300 } },
  folded: [
    { path: 'sdk', repo: 'Org/Sdk', commit: sha('b'), tree: sha('c'), license: null, export: { branch: 'master', parent: sha('a') } },
    { path: 'ui', repo: 'Org/Ui', commit: sha('d'), tree: sha('e'), license: null },
  ],
});

test('only folders with an export are exported', () => {
  const config = parseConfig(JSON.stringify(good()));
  assert.deepEqual(config.folders, [{ folder: 'sdk', repo: 'Org/Sdk', branch: 'master', base: { parent: sha('a'), upstream: sha('b'), tree: sha('c') } }]);
  assert.throws(() => folderNamed(config, 'ui'), /'ui'.*sdk/);
});

test('a null parent is the fold itself; a missing one is refused', () => {
  const config = good();
  config.folded[0].export.parent = null;
  assert.equal(parseConfig(JSON.stringify(config)).folders[0].base.parent, null);
  delete config.folded[0].export.parent;
  assert.throws(() => parseConfig(JSON.stringify(config)), /branch and parent/);
});

test('a folder beside an exported one, sharing its name as a prefix, is not inside it', () => {
  const config = good();
  config.folded.push({ ...config.folded[0], path: 'sdk-extras', repo: 'Org/Extras' });
  assert.deepEqual(parseConfig(JSON.stringify(config)).folders.map((f) => f.folder), ['sdk', 'sdk-extras']);
});

test('the committed file parses, and exports something', () => {
  assert.ok(parseConfig(readFileSync(new URL('../folded-sources.json', import.meta.url), 'utf8')).folders.length > 0);
});

test('a new base replaces the old one and nothing else', () => {
  const before = JSON.stringify(good());
  const after = withBase(before, 'sdk', { parent: sha('1'), upstream: sha('2'), tree: sha('3') });
  const want = good();
  Object.assign(want.folded[0], { commit: sha('2'), tree: sha('3') });
  want.folded[0].export.parent = sha('1');
  assert.deepEqual(JSON.parse(after), want);
});

const broken = {
  'no parent repository': (c) => { delete c.exports.parentRepo; },
  'no threshold': (c) => { delete c.exports.substantial; },
  'a threshold that is not a positive whole number': (c) => { c.exports.substantial.shippedLines = 0; },
  'a short parent commit': (c) => { c.folded[0].export.parent = 'abc123'; },
  'no upstream commit': (c) => { delete c.folded[0].commit; },
  'no tree': (c) => { delete c.folded[0].tree; },
  'no branch': (c) => { delete c.folded[0].export.branch; },
  'a folder that leaves the repository': (c) => { c.folded[0].path = '../sdk'; },
  'a misspelt key': (c) => { c.folded[0].export.brnach = 'main'; },
  'one folder twice': (c) => { c.folded.push(c.folded[0]); },
  'an exported folder inside another': (c) => { c.folded.push({ ...c.folded[0], path: 'sdk/messaging', repo: 'Org/Messaging' }); },
};
for (const [name, damage] of Object.entries(broken)) {
  test(`refused: ${name}`, () => {
    const config = good();
    damage(config);
    assert.throws(() => parseConfig(JSON.stringify(config)), /folded-sources\.json/);
  });
}
