#!/usr/bin/env node
/**
 * Every checkout in validate.yml, and in the suites it calls, is followed at once by the no-nested-repos action.
 *
 * A persistent runner kept a folded submodule's pointer file and module directory, and every
 * gate there that lists files with git judged a dead snapshot and passed (see
 * check-folded-dirs-are-not-nested-repos.mjs). The cleanup only protects the jobs that run it, and a new
 * job copied from one that predates it would not, on exactly the runners where it matters. So a
 * checkout step must be followed by `uses: ./.github/actions/no-nested-repos` as its next step.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const WORKFLOWS = ['validate', 'agent', 'ilm', 'citadel-protocol', 'citadel-protocol-coverage', 'citadel-docs', 'citadel-docs-bench'].map((name) => `.github/workflows/${name}.yml`);
const CLEANUP = './.github/actions/no-nested-repos';

const problems = [];
let checkouts = 0;
for (const workflow of WORKFLOWS) readFileSync(join(ROOT, workflow), 'utf8').split('\n').forEach((line, index, lines) => {
  const step = /^(\s*)- uses: actions\/checkout@/.exec(line);
  if (!step) return;
  checkouts += 1;
  const indent = step[1];
  const next = lines.slice(index + 1).find(
    (later) => later.trim() !== '' && (later.startsWith(`${indent}- `) || !later.startsWith(indent)),
  );
  if (next?.trim() !== `- uses: ${CLEANUP}`) {
    problems.push(`${workflow}:${index + 1}: the step after this checkout is '${next?.trim() ?? 'end of file'}'.`);
  }
});

if (checkouts === 0) {
  console.error(`FAIL: no actions/checkout step found in ${WORKFLOWS.join(', ')}, so nothing was checked.`);
  process.exit(1);
}
if (problems.length > 0) {
  console.error(`FAIL: a checkout must be followed at once by 'uses: ${CLEANUP}'; a persistent runner`);
  console.error('      may otherwise hand the job a dead nested repository.');
  for (const problem of problems) console.error(`  - ${problem}`);
  process.exit(1);
}
console.log(`ok: all ${checkouts} checkouts in ${WORKFLOWS.join(', ')} are followed by ${CLEANUP}.`);
