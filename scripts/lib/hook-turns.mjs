/** Runs a hook's checks in their turns (hook-slots.mjs): the shared ones in a slot, then the rest alone. */
import { acquire, acquireOneOf, logTimes } from './hook-lock.mjs';
import { aloneBecause, slotLocks, slotsFor } from './hook-slots.mjs';

const POLL_MS = 1000;

/**
 * @param {{ lock: string, what: string, tier: string, root: string, honour: string|null, checks: object[],
 *   run: (checks: object[], workers: number) => Promise<object[]>, say: (line: string) => void, machine: { cores: number, memoryBytes: number } }} input
 *   run: runs checks and returns the failures
 * @returns {Promise<object[]>} every failure
 */
export async function runInTurns({ lock, what, tier, root, honour, checks, run, say, machine }) {
  const { slots, workers } = slotsFor(machine);
  const { locks, queue } = slotLocks(lock, slots);
  const wait = { what, say, waitMs: POLL_MS, deadline: Infinity, honour };
  const turns = [
    { name: 'shared', checks: checks.filter((c) => aloneBecause(c) === null), take: () => acquireOneOf({ locks, queue, ...wait }) },
    { name: 'alone', checks: checks.filter((c) => aloneBecause(c) !== null), take: () => acquire({ lock, ...wait }) },
  ];
  const failed = [];
  for (const turn of turns) {
    if (turn.checks.length === 0) continue;
    const release = await turn.take();
    const from = Date.now();
    const failures = await run(turn.checks, workers);
    logTimes(lock, { at: Date.now(), what: `${tier} (${turn.name})`, root, waitedMs: release.waitedMs, ranMs: Date.now() - from, status: failures.length ? `${failures.length} failed` : 'ok' });
    release();
    failed.push(...failures);
  }
  return failed;
}
