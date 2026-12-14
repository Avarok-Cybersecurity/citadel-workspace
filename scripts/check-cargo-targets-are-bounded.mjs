#!/usr/bin/env node
/**
 * The disk has room for a build, and this checkout's cargo targets hold no stale units.
 *
 * Preflight runs it first, on every commit and push (scripts/preflight.mjs ENVIRONMENT), so it
 * depends on nobody remembering: on 2026-12-13 free disk fell to 15 GB and then 32 GB while
 * agents iterated, from leftovers cargo never collects (lib/stale-cargo-units.mjs says which),
 * and the rule against it was in three notes and in none of the briefs.
 *
 *   free >= PRUNE_BELOW_GB    nothing to do
 *   free <  PRUNE_BELOW_GB    stale units of THIS checkout's targets are deleted, and listed
 *   free <  REFUSE_BELOW_GB   after that: exit 1. A build on a full disk fails in ways that look
 *                             like flakes, and a result obtained there is not evidence.
 *
 *   node scripts/check-cargo-targets-are-bounded.mjs            as preflight runs it
 *   node scripts/check-cargo-targets-are-bounded.mjs --prune    delete stale units whatever is free
 *   node scripts/check-cargo-targets-are-bounded.mjs <dir>...   those checkouts (worktrees), not this one
 *
 * The floors are the owner's standing rule (stop under 60 GB) and are stated here, not read from
 * the environment: a floor that a variable can lower is a floor nobody set.
 */
import { rmSync, statfsSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cargoTargets, diskVerdict, staleUnits } from './lib/stale-cargo-units.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const PRUNE_BELOW_GB = 100;
const REFUSE_BELOW_GB = 60;
/** A unit cargo is using was written minutes ago; one untouched this long is a leftover. */
const STALE_MINUTES = 60;
/** Workspaces sit at most this deep (apps/first-party/<app>/target). */
const DEPTH = 4;

const args = process.argv.slice(2);
const always = args.includes('--prune');
const named = args.filter((a) => a !== '--prune').map((dir) => resolve(dir));
const checkouts = named.length > 0 ? named : [ROOT];
const freeGb = () => { const s = statfsSync(ROOT); return (s.bavail * s.bsize) / 1024 ** 3; };

const before = freeGb();
const first = diskVerdict({ freeGb: before, pruneBelowGb: PRUNE_BELOW_GB, refuseBelowGb: REFUSE_BELOW_GB });
if (first === 'enough' && !always) {
  console.log(`  ${before.toFixed(0)} GB free (stale cargo units are pruned under ${PRUNE_BELOW_GB}, builds refused under ${REFUSE_BELOW_GB})  ok`);
  process.exit(0);
}

const now = Date.now();
let removed = 0;
for (const checkout of checkouts) {
  for (const target of cargoTargets(checkout, DEPTH)) {
    const stale = staleUnits(target, { now, staleMinutes: STALE_MINUTES });
    for (const unit of stale) rmSync(unit, { recursive: true, force: true });
    removed += stale.length;
    if (stale.length > 0) console.log(`  pruned ${stale.length} stale unit(s) under ${relative(ROOT, target) || target}`);
  }
}
const after = freeGb();
console.log(`  ${before.toFixed(0)} GB free before, ${after.toFixed(0)} GB after removing ${removed} cargo unit(s) not written for ${STALE_MINUTES} min`);
if (diskVerdict({ freeGb: after, pruneBelowGb: PRUNE_BELOW_GB, refuseBelowGb: REFUSE_BELOW_GB }) === 'refuse') {
  console.error(`\n  ${after.toFixed(0)} GB free is under the ${REFUSE_BELOW_GB} GB floor: a build now would fail for want of disk, in ways that look like flakes.\n` +
    '  This checkout has nothing stale left to give. Free space elsewhere, largest first:\n' +
    '    du -sg ~/avarok/wt*/target ~/avarok/wt*/citadel-internal-service/target 2>/dev/null | sort -rn | head\n' +
    '  then delete the target of every worktree whose work is merged or finished, and run this again.\n');
  process.exit(1);
}
