import { test } from 'node:test';
import assert from 'node:assert/strict';
import { quietGrepLines, runSteps, shellRunsPipefail, stepRunsPipefail } from './piped-quiet-grep.mjs';

test('every spelling of a piped quiet grep is found; the safe forms are not', () => {
  for (const bad of ['if ! logs | grep -q "x"; then', 'a | grep -Eqx y', 'a | grep -E -q y', 'a | grep --quiet y', '      | grep -Eq "z"; then', 'until a | grep -qw healthy; do']) {
    assert.equal(quietGrepLines(bad).length, 1, bad);
  }
  for (const ok of ['grep -q x <<<"$(logs)"', 'a | grep x', 'a || grep -q x file', '# a | grep -q x', 'a | grep -v q', '[ -z "$(a | grep -vx b)" ]']) {
    assert.equal(quietGrepLines(ok).length, 0, ok);
  }
});

test('pipefail is judged per script and per step, shell: bash included', () => {
  assert.equal(shellRunsPipefail('#!/usr/bin/env bash\nset -euo pipefail\n'), true);
  assert.equal(shellRunsPipefail('#!/bin/sh\nset -eu\n'), false);
  assert.equal(shellRunsPipefail('#!/bin/bash\nset -e\n'), false);
  assert.equal(shellRunsPipefail('# shellcheck shell=bash\n# callers set -o pipefail\n'), true);
  assert.equal(stepRunsPipefail('set -euo pipefail\na', undefined), true);
  assert.equal(stepRunsPipefail('a', 'bash'), true);
  assert.equal(stepRunsPipefail('a', undefined), false);
  const steps = runSteps({ defaults: { run: { shell: 'bash' } }, jobs: { j: { steps: [{ name: 's', run: 'a' }, { uses: 'x' }] } } });
  assert.deepEqual(steps, [{ where: 'j / s', run: 'a', shell: 'bash' }]);
  assert.deepEqual(runSteps({ runs: { steps: [{ run: 'b', shell: 'bash' }] } }), [{ where: 'step 1', run: 'b', shell: 'bash' }]);
});

test("the persistence step's old form is refused, its new form is not", () => {
  const old = 'set -euo pipefail\nif ! $compose logs server --since "$restart_at" 2>&1 | grep -q "already seeded; skipping"; then\n  exit 1\nfi';
  const fixed = 'set -euo pipefail\nif ! grep -q "already seeded; skipping" <<<"$($compose logs server --since "$restart_at" 2>&1)"; then\n  exit 1\nfi';
  assert.equal(stepRunsPipefail(old, undefined) && quietGrepLines(old).length, 1);
  assert.equal(quietGrepLines(fixed).length, 0);
});
