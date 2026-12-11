/** The two shell gates, on the faults they were written for. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { earlyExitPipes } from './early-exit-pipes.mjs';
import { shellOf } from './shell-scripts.mjs';
import { syntaxError } from '../check-shell-syntax.mjs';
import { pipefailRuns, underPipefail } from '../check-pipelines-read-to-the-end.mjs';

const readers = (text) => earlyExitPipes(text).map((f) => f.reader);

// The persistence step's check as it was on #420, with a server that keeps logging after the match.
const WRITER = 'logs() { echo "already seeded; skipping"; seq 1 50000; }; set -euo pipefail;';
const PIPED = 'if ! logs 2>&1 | grep -q "already seeded; skipping"; then echo MISSING; fi';
const CAPTURED = 'if ! grep -q "already seeded; skipping" <<<"$(logs 2>&1)"; then echo MISSING; fi';
const run = (text) => spawnSync('bash', ['-c', `${WRITER} ${text}`], { encoding: 'utf8' }).stdout.trim();

test('the fault is real: the piped form calls a match missing, the captured one does not', () => {
  assert.equal(run(PIPED), 'MISSING');
  assert.equal(run(CAPTURED), '');
});

test('the gate refuses the piped form and accepts the captured one', () => {
  assert.deepEqual(readers(PIPED), ['grep -q']);
  assert.deepEqual(readers(CAPTURED), []);
});

test('every reader that stops early is refused', () => {
  for (const [text, reader] of [
    ['x | grep -Eq y', 'grep -q'], ['x | grep -E "y" -q', 'grep -q'], ['x | grep --quiet y', 'grep -q'],
    ['x | grep -m1 y', 'grep -m'], ['x | grep -E -m 1 y', 'grep -m'], ['x | head -1', 'head'],
    ['x | grep y >/dev/null 2>&1', 'grep >/dev/null'], ["x | awk '/y/ {print; exit}'", 'awk ... exit'],
    ['x \\\n  | grep -q y', 'grep -q'], ['x |\n  grep -q y', 'grep -q'], ['a="$(x | head -1)"', 'head'],
    ['x | grep -q y || true', 'grep -q'],
  ]) assert.deepEqual(readers(text), [reader], text);
});

test('what reads to the end, or is no pipeline, is accepted', () => {
  for (const text of [
    'x | grep y', 'x | grep y 2>/dev/null', 'x | grep -c y', 'x || grep -q y f', 'grep -q y f', 'x | sed -n 1,20p',
    "x | awk '{n++} END {exit !n}'", 'a=$(x | head -1 || true)', 'a=$(x | head -1 | cut -c1 || true)',
    'echo "x | head"', "timeout 9 bash -c 'x | grep -q y'", 'x | grep y && z -q',
  ]) assert.deepEqual(readers(text), [], text);
});

test('a finding names its line', () => {
  assert.equal(earlyExitPipes('a\nb \\\n  | head')[0].line, 3);
});

test('a run block counts when its shell has pipefail, set or implied', () => {
  const wf = (step, extra = '') => pipefailRuns(`${extra}jobs:\n  j:\n    steps:\n      - ${step}\n`).length;
  assert.equal(wf('run: x'), 0, 'the default shell is bash -e');
  assert.equal(wf('run: "set -euo pipefail; x"'), 1);
  assert.equal(wf('{ run: x, shell: bash }'), 1);
  assert.equal(wf('run: x', 'defaults: { run: { shell: bash } }\n'), 1);
  assert.equal(wf('{ run: "set -o pipefail; x", shell: pwsh }'), 0);
  assert.equal(pipefailRuns('runs:\n  steps:\n    - { run: x, shell: bash }\n').length, 1, 'a composite action');
});

test('a sourced library is under its caller\'s pipefail', () => {
  const lib = { path: 'scripts/lib/a.sh', text: '#!/bin/bash\nx', sourced: false };
  const caller = { path: 'b.sh', text: 'set -euo pipefail\n. "$DIR/lib/a.sh"', sourced: false };
  assert.equal(underPipefail(lib, [lib]), false);
  assert.equal(underPipefail(lib, [lib, caller]), true);
  assert.equal(underPipefail({ ...lib, sourced: true }, []), true);
});

test('an unbalanced apostrophe in a ${1:?} message does not parse; a balanced one does', () => {
  assert.match(syntaxError('bash', "x=${1:?the agent's port}\necho ok\n") ?? '', /unexpected EOF|bad substitution|syntax error/);
  assert.equal(syntaxError('bash', 'x=${1:?the agent port}\necho ok\n'), null);
});

test('a script is read by the shell its shebang names', () => {
  assert.equal(shellOf('a.sh', '#!/usr/bin/env bash\n'), 'bash');
  assert.equal(shellOf('a.sh', '#!/bin/sh\n'), 'sh');
  assert.equal(shellOf('a.in', '#!/bin/zsh -f\n'), 'zsh');
  assert.equal(shellOf('lib/a.sh', '# sourced\n'), 'bash');
  assert.equal(shellOf('a.mjs', '#!/usr/bin/env node\n'), null);
  assert.equal(shellOf('a.txt', 'x'), null);
});
