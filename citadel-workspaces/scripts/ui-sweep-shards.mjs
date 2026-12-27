#!/usr/bin/env node
/**
 * Joins the records the UI sweep's shards leave (UI_SWEEP_RECORDS): fails when a check ran in none of
 * them, or in two, and says how long each shard's checks took.
 *
 * Usage: node scripts/ui-sweep-shards.mjs <records dir>            CI, after the shards
 *        node scripts/ui-sweep-shards.mjs <records dir> --times    also rewrites ui-sweep-times.json, which
 *                                                                  splits the sweep, from them (download a
 *                                                                  run's ui-sweep-* artifacts into the directory)
 */
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { secondsPerCheck, unitedProblems } from './lib/polish-harness/sweep-shards.mjs';

const [dir, option] = process.argv.slice(2);
if (!dir || (option !== undefined && option !== '--times')) {
  console.error('usage: node scripts/ui-sweep-shards.mjs <records dir> [--times]');
  process.exit(2);
}
const records = readdirSync(dir, { recursive: true }).filter((name) => /ui-sweep-\d+\.json$/.test(name))
  .map((name) => JSON.parse(readFileSync(join(dir, name), 'utf8'))).sort((a, b) => a.index - b.index);
for (const { index, of, ran } of records) {
  console.log(`  shard ${index} of ${of}: ${ran.length} checks, ${(ran.reduce((sum, { ms }) => sum + ms, 0) / 60_000).toFixed(1)} min`);
}
const problems = unitedProblems(records);
if (problems.length > 0) {
  console.error(`FAIL: the shards together are not the UI sweep:\n  ${problems.join('\n  ')}`);
  process.exit(1);
}
console.log(`ok: every one of the sweep's ${records[0].all.length} checks ran in exactly one shard.`);
if (option === '--times') {
  writeFileSync(join(dirname(fileURLToPath(import.meta.url)), 'lib/polish-harness/ui-sweep-times.json'), `${JSON.stringify(secondsPerCheck(records), null, 0).replaceAll(',"', ',\n"')}\n`);
}
