#!/usr/bin/env node
/**
 * Every step of the UI browser gates runs in exactly one of the job's shards.
 *
 * The gates were one job that summed ~72 minutes and ran out at its 70-minute limit, so the job is
 * a matrix of shards, and each step after the browser install says which shard runs it
 * (`matrix.shard == '<shard>'` in its `if:`). A gate added with no shard, or with two, or with a
 * shard the matrix does not list, would never run, or run twice, and nobody would see it: the job
 * stays green either way. The setup before the install runs in every shard and names none.
 *
 * Some gates are themselves split (SHARDED_GATES in sweep-shards.mjs): their steps run in every `sweep-<n>` shard
 * (`startsWith(matrix.shard, 'sweep-')`), which must be sweep-1 to sweep-<of>, `of` being what its
 * UI_SWEEP_SHARD says; without that variable a gate would run whole in each.
 * scripts/ui-sweep-shards.mjs then proves the parts were the whole.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const WORKFLOW = '.github/workflows/validate.yml';
const JOB = 'ui-browser-gates';
const lines = readFileSync(join(ROOT, WORKFLOW), 'utf8').split('\n');

const start = lines.indexOf(`  ${JOB}:`);
if (start < 0) fail([`${WORKFLOW} has no job '${JOB}'.`]);
const after = lines.slice(start + 1).findIndex((line) => /^ {2}[a-z][a-z0-9-]*:$/.test(line));
const job = lines.slice(start, after < 0 ? lines.length : start + 1 + after);

const listed = job.map((line) => /^ {8}shard: \[(.*)\]$/.exec(line)).find(Boolean);
if (!listed) fail([`${JOB} has no 'shard: [...]' matrix.`]);
const shards = listed[1].split(',').map((s) => s.trim()).filter(Boolean);
if (shards.length < 2) fail([`${JOB}'s matrix lists ${shards.length} shard(s); the split needs two or more.`]);

const starts = job.flatMap((line, i) => (line.startsWith('      - ') ? [i] : []));
const ready = job.findIndex((line) => line.trim() === 'id: ready');
if (ready < 0) fail([`${JOB} has no browser install step (id: ready), so nothing marks where the shards begin.`]);

const problems = [];
const IN_SWEEP = "startsWith(matrix.shard, 'sweep-')";
const sweep = shards.filter((s) => s.startsWith('sweep-'));
const ofs = [...new Set(job.map((line) => /^\s+UI_SWEEP_SHARD: (.*)$/.exec(line)?.[1]).filter(Boolean))];
const of = ofs.length === 1 ? /^\$\{\{ matrix\.shard \}\}\/(\d+)$/.exec(ofs[0])?.[1] : undefined;
if (sweep.length === 0 || sweep.join() !== Array.from({ length: Number(of) }, (_, i) => `sweep-${i + 1}`).join()) {
  problems.push(`the matrix lists ${sweep.join(', ') || 'no sweep shard'}, but UI_SWEEP_SHARD says ${ofs.join(' and ') || 'nothing'}.`);
}
const perShard = new Map(shards.map((s) => [s, 0]));
starts.forEach((first, k) => {
  const block = job.slice(first, starts[k + 1] ?? job.length);
  const label = block.map((l) => /^\s+(?:- )?(?:name|id): (.*)$/.exec(l)?.[1]).find(Boolean)
    ?? block.find((l) => l.trim().startsWith('run:'))?.trim() ?? `step at line ${start + first + 1}`;
  if (block.some((l) => l.includes(IN_SWEEP))) {
    if (block.some((l) => l.includes('matrix.shard == '))) problems.push(`'${label}' names the sweep's shards and another.`);
    if (block.some((l) => l.includes('npm run ')) && !block.some((l) => l.includes('UI_SWEEP_SHARD: '))) problems.push(`'${label}' runs in every sweep shard without UI_SWEEP_SHARD, so each would run all of it.`);
    for (const shard of sweep) perShard.set(shard, perShard.get(shard) + 1);
    return;
  }
  const named = block.join('\n').match(/matrix\.shard == '([^']*)'/g) ?? [];
  const names = named.map((m) => /'([^']*)'/.exec(m)[1]);
  const isSetup = first + block.length - 1 <= ready || block.some((l) => l.trim() === 'id: ready');
  if (isSetup) {
    if (names.length > 0) problems.push(`'${label}' is setup, run by every shard, but names shard ${names.join(', ')}.`);
    return;
  }
  if (names.length !== 1 || names[0].startsWith('sweep-')) {
    problems.push(`'${label}' names ${names.length} shard(s); it must name exactly one of ${shards.filter((s) => !s.startsWith('sweep-')).join(', ')}, or all of the sweep's.`);
    return;
  }
  if (!perShard.has(names[0])) {
    problems.push(`'${label}' names shard '${names[0]}', which the matrix does not list (${shards.join(', ')}).`);
    return;
  }
  perShard.set(names[0], perShard.get(names[0]) + 1);
});
for (const [shard, count] of perShard) if (count === 0) problems.push(`shard '${shard}' runs no step.`);

if (problems.length > 0) fail(problems);
const counts = [...perShard].map(([s, n]) => `${s}: ${n}`).join(', ');
console.log(`ok: every step after the browser install in ${JOB} runs in exactly one shard (${counts}).`);

function fail(found) {
  console.error(`FAIL: ${WORKFLOW} ${JOB}: every gate must run in exactly one shard.`);
  for (const problem of found) console.error(`  - ${problem}`);
  process.exit(1);
}
