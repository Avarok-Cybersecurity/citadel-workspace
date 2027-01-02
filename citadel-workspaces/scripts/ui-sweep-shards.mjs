#!/usr/bin/env node
/**
 * Joins the records CI's sweep shards leave (UI_SWEEP_RECORDS), gate by gate: fails when a check of the UI
 * sweep, of Phone fit or of the start bars ran in none of them, or in two, and says how long each took.
 *
 * Usage: node scripts/ui-sweep-shards.mjs <records dir>            CI, after the shards
 *        node scripts/ui-sweep-shards.mjs <records dir> --times    also rewrites shard-times/<gate>.json, which
 *                                                                  splits each gate, from them (download a
 *                                                                  run's ui-sweep-* artifacts into the directory)
 */
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { SHARDED_GATES, SPLIT_BY_CHECK, secondsPerCheck, unitedProblems } from './lib/polish-harness/sweep-shards.mjs';

const [dir, option] = process.argv.slice(2);
if (!dir || (option !== undefined && option !== '--times')) {
  console.error('usage: node scripts/ui-sweep-shards.mjs <records dir> [--times]');
  process.exit(2);
}
/** The UI sweep splits by check, every leg together; the other gates split by leg, so a label is its own name. */
const nameOf = (gate) => (SPLIT_BY_CHECK.includes(gate) ? (label) => label.split(' [')[0] : (label) => label);
const all = readdirSync(dir, { recursive: true }).filter((name) => /-\d+\.json$/.test(name)).map((name) => JSON.parse(readFileSync(join(dir, name), 'utf8')));
const problems = all.filter((r) => !SHARDED_GATES.includes(r.gate)).map((r) => `a record of a gate nobody listed: ${r.gate}`);
for (const gate of SHARDED_GATES) {
  const records = all.filter((r) => r.gate === gate).sort((a, b) => a.index - b.index);
  for (const { index, of, ran } of records) {
    console.log(`  ${gate}, shard ${index} of ${of}: ${ran.length} checks, ${(ran.reduce((sum, { ms }) => sum + ms, 0) / 60_000).toFixed(1)} min`);
  }
  const found = unitedProblems(records);
  problems.push(...found.map((problem) => `${gate}: ${problem}`));
  if (found.length > 0) continue;
  console.log(`ok: every one of ${gate}'s ${records[0].all.length} checks ran in exactly one shard.`);
  if (option === '--times') {
    writeFileSync(new URL(`./lib/polish-harness/shard-times/${gate}.json`, import.meta.url), `${JSON.stringify(secondsPerCheck(records, nameOf(gate))).replaceAll(',"', ',\n"')}\n`);
  }
}
if (problems.length > 0) {
  console.error(`FAIL: the shards together are not the whole gates:\n  ${problems.join('\n  ')}`);
  process.exit(1);
}
