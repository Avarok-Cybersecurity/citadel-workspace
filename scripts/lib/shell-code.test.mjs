/** shellCode keeps what a shell runs, and blanks everything else without moving it. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { shellCode } from './shell-code.mjs';

const keeps = (text) => shellCode(text).includes('| head');

test('every character keeps its offset and its line', () => {
  const text = 'a "b\nc" # d\ncat <<E\nit\'s\nE\nx\n';
  const code = shellCode(text);
  assert.equal(code.length, text.length);
  assert.deepEqual([...code.matchAll(/\n/g)].map((m) => m.index), [...text.matchAll(/\n/g)].map((m) => m.index));
});

test('prose is not code', () => {
  for (const text of ["echo 'x | head'", 'echo "x | head"', 'x # y | head', "cat <<'E'\nx | head\nE\n", "bash -c 'x | head'", 'echo "${a:-x | head}"', 'echo \\"; echo "a | head"', "echo $'a\\'b | head'"]) {
    assert.equal(keeps(text), false, text);
  }
});

test('a substitution inside quotes is code, and the code after any of these is still read', () => {
  for (const text of ['a="$(x | head)"', 'a="${b:-$(x | head)}"', 'a="it\'s" ; x | head', 'a=${#b}; x | head', "cat <<-E\n\tit's\n\tE\nx | head", 'grep y <<<"$z"; x | head', 'a=$((1 << 2)); x | head']) {
    assert.equal(keeps(text), true, text);
  }
});

test('a case arm\'s ) closes nothing, inside a substitution too', () => {
  assert.equal(keeps('a=$(case $b in x) echo 1 ;; (y) echo 2 ;; esac); x | head'), true);
});

test('text that ends inside a quote is refused, not read as clean', () => {
  for (const text of ["echo 'x", 'echo "x', 'a=$(x', 'cat <<E\nx\n', 'x )']) assert.throws(() => shellCode(text), undefined, text);
});
