/** What a command a gate starts depends on: known only for commands whose reads their arguments name. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dependenciesOf } from './read-trace-spawn.mjs';
import { dependencies, specMatcher } from './read-trace-deps.mjs';

const of = (line, extra = {}) => {
  const [file, ...args] = Array.isArray(line) ? line : line.split(' ');
  return dependenciesOf({ root: '/w', file, args, cwd: '/w', traced: true, isNode: (f) => f === 'node' || f === 'tsc', ...extra });
};
const kinds = (line, extra) => of(line, extra).map((d) => d.kind).filter((k) => k !== 'which');

test('commands whose reads are not known key the gate on the whole tree', () => {
  for (const line of ['cat a', 'git diff HEAD', 'git log', 'git show HEAD:a', 'git ls-files -s', 'git ls-files -m', 'git ls-files -o', 'git ls-files --others src', 'git ls-files :!docs', 'git ls-files ../x', 'git grep x HEAD', 'git grep --cached x',
    'git rev-parse HEAD', 'git --git-dir=/w/.git log', 'cargo build', 'cargo +1.99.0 test', 'cargo check', 'cargo run', 'rustc a.rs', 'find . -newer a', 'find src -exec cat {} ;', 'bash scripts/x.sh', 'python3 x.py',
    'portolan render --root /w', 'portolan check']) assert.deepEqual(kinds(line), ['world'], line);
  for (const body of ['cat a | wc', 'echo $(cat a)', 'cat < a', 'A=1 node x.mjs', 'node a.mjs & node b.mjs', 'node a.mjs; cat b', 'node `cat a`']) assert.deepEqual(kinds(['sh', '-c', body]), ['world'], body);
  assert.deepEqual(kinds('node x.mjs', { traced: false }), ['world']);
  assert.deepEqual(kinds(['git', 'clone', '/w', 'copy'], { cwd: '/elsewhere' }), ['world'], 'a clone of this checkout, from outside it');
});

test('commands whose reads are known depend on those', () => {
  assert.deepEqual(kinds('node x.mjs'), []);
  assert.deepEqual(kinds(['sh', '-c', 'tsc -p tsconfig.json && node "x.mjs"']), []);
  assert.deepEqual(of('git ls-files -z -- src *.rs')[0], { kind: 'names', specs: ['src', '*.rs'] });
  assert.deepEqual(kinds('git ls-files -c -o --exclude-standard'), ['names']);
  assert.deepEqual(of('git ls-files src', { cwd: '/w/ui' })[0], { kind: 'names', specs: ['ui/src'] });
  assert.deepEqual(of('git -C ui grep -n x')[0], { kind: 'matching', specs: ['ui'] });
  assert.deepEqual(kinds('git commit -m x', { cwd: '/elsewhere' }), []);
  assert.deepEqual(kinds('cargo tree --locked -i ring'), ['cargo']);
  assert.deepEqual(of('find src -name *.rs'), [{ kind: 'tree-listing', path: '/w/src' }]);
  assert.deepEqual(of('portolan check --root /w'), [{ kind: 'matching', specs: [''] }]);
  assert.deepEqual(of('portolan check --root /scratch'), []);
});

test("a pathspec matches as git's does: a directory, or a glob whose star crosses directories", () => {
  const matches = (spec, path) => specMatcher([spec])(path);
  assert.ok(matches('*.rs', 'a/b/c.rs') && matches('src', 'src/a') && matches('src', 'src') && matches('', 'x') && matches('*/Cargo.lock', 'a/b/Cargo.lock'));
  assert.ok(!matches('*.rs', 'a.rst') && !matches('src', 'srcs/a') && !matches('a.rs', 'axrs'));
});

test('no trace at all, or one cut short, is no knowledge of what was read', () => {
  assert.ok(dependencies([]).anything);
  assert.ok(dependencies(['["start"]\n["content","a"]\n']).anything);
  assert.ok(dependencies(['["start"]\n["content",".git/HEAD"]\n["end"]\n']).anything);
  assert.ok(dependencies(['["start"]\n["something new","a"]\n["end"]\n']).anything);
  assert.deepEqual(dependencies(['["start"]\n["content","a"]\n["content","node_modules/x/y.js"]\n["end"]\n']), { reads: ['["content","a"]', '["near",["package.json","*/package.json"]]'] });
});
