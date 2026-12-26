import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { combinations, covers, expanded, runs, testsIn } from './feature-combinations.mjs';

const SOURCE = `#[cfg(all(test, feature = "a", feature = "b", not(target_family = "wasm")))]
mod tests {
    #[tokio::test(flavor = "multi_thread")]
    async fn first() { if x { y } }
    // why
    #[test]
    #[ignore = "needs a server"]
    fn second() {}
    fn helper() {}
}
#[cfg(all(test, feature = "a", feature = "b"))]
#[path = "x.rs"]
mod elsewhere;
#[cfg(all(test, feature = "a", not(feature = "b")))]
mod one_feature {
    #[test]
    fn third() {}
}
`;

test('a combination is two features required together, and governs its own module only', () => {
  const [here, elsewhere, ...rest] = combinations(SOURCE);
  assert.deepEqual([here.features, elsewhere.module, rest], [['a', 'b'], 'elsewhere', []]);
  assert.deepEqual(testsIn(here.body), [{ name: 'first', ignored: false }, { name: 'second', ignored: true }]);
  assert.deepEqual(combinations('#![cfg(all(target_family = "wasm", feature = "a", feature = "b"))]'), []);
});

const first = { name: 'first', ignored: false, crate: 'sdk', dir: 'p/sdk', workspace: 'p', target: 'it', features: ['a', 'b'] };
const table = { default: ['a'], c: ['b'] };
const does = (script, dir = 'p', t = first, given = []) => runs(script, ['sdk']).some((r) => covers({ ...r, dir: r.elsewhere ?? dir }, t, table, given));

test('a command runs it only with every feature on, for its crate, and not choosing others', () => {
  for (const script of ['cargo test -p sdk --features b', 'cargo nextest run --package sdk --features="b$VENDORED"', 'cargo test -p sdk --features c --test it',
    'cargo test {packages} --features b', 'cargo test \\\n  --features b', 'x=(cargo test -p sdk --features b)\n"${x[@]}" -- --exact first']) assert.ok(does(script), script);
  for (const script of ['cargo test -p sdk', 'cargo test -p sdk --no-default-features --features b', 'cargo test -p other --features b', 'cargo test -p sdk --features b --no-run',
    'cargo test -p sdk --features b --lib', 'cargo test -p sdk --features b --test other', "cargo nextest run -p sdk --features b -E 'test(other)'",
    'cargo test -p sdk --features b -- other', '# cargo test -p sdk --features b', 'cargo test --manifest-path q/Cargo.toml --features b']) assert.ok(!does(script), script);
});

test('a whole workspace is its own only, and has what its other crates turn on', () => {
  assert.ok(does('cargo test', 'p', first, ['b']));
  assert.ok(!does('cargo test', '', first, ['b']));
  assert.ok(!does('cargo test', 'p/sdk', first, ['b']));
  assert.ok(!does('cargo test -p sdk', 'p', first, ['b']));
});

test('an ignored test runs only where ignored ones are asked for', () => {
  const second = { ...first, name: 'second', ignored: true };
  assert.ok(!does('cargo test -p sdk --features b', 'p', second));
  assert.ok(does('cargo test -p sdk --features b -- --ignored --exact second', 'p', second));
});

test('a matrix step counts once for each entry', () => {
  assert.deepEqual(expanded('--features ${{ matrix.f }}', [{ f: 'a' }, { f: 'b' }]), ['--features a', '--features b']);
});

test('the check fails without the step that has both features, and passes with it', () => {
  const root = mkdtempSync(join(tmpdir(), 'combo-'));
  const put = (path, text) => { mkdirSync(dirname(join(root, path)), { recursive: true }); writeFileSync(join(root, path), text); };
  put('citadel-protocol/Cargo.toml', '[workspace]\nmembers = ["sdk"]\n');
  put('citadel-protocol/sdk/Cargo.toml', '[package]\nname = "sdk"\n[features]\na = []\nb = []\n');
  put('citadel-protocol/sdk/tests/it/x.rs', SOURCE.replace(/#\[ignore[^\n]*\n/, '').replace(/#\[path[^\n]*\n/, ''));
  put('citadel-protocol/sdk/tests/it/x/elsewhere.rs', '#[test]\nfn fourth() {}\n');
  put('citadel-protocol/sdk/tests/key.rs', '#[cfg(all(test, feature = "a", feature = "b"))]\nmod t {\n#[ignore = "a key"]\n#[test]\nfn a_real_key_enrols_signs_in_and_cannot_be_enrolled_twice() {}\n}\n');
  put('citadel-internal-service/Cargo.toml', '[workspace]\n');
  const check = (...commands) => {
    put('.github/workflows/w.yml', `jobs:\n  t:\n    runs-on: x\n    steps:\n${commands.map((c) => `      - run: ${c}\n`).join('')}`);
    return spawnSync(process.execPath, [fileURLToPath(new URL('../check-feature-combinations-are-run.mjs', import.meta.url)), root], { encoding: 'utf8' });
  };
  const alone = check('cargo test -p sdk --features a', 'cargo test -p sdk --features b');
  const together = check('cargo test -p sdk --features a', 'cargo test -p sdk --features a,b');
  const nothing = check('true');
  rmSync(root, { recursive: true });
  assert.equal(alone.status, 1, alone.stdout + alone.stderr);
  for (const name of ['first', 'second', 'fourth']) assert.match(alone.stdout, new RegExp(`${name} runs in no CI step`));
  assert.equal(together.status, 0, together.stdout + together.stderr);
  assert.equal(nothing.status, 1);
});
