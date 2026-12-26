/**
 * How hooks share the machine: which checks run beside other worktrees' and which run alone. Pure.
 *
 * One lock for a whole hook made every commit wait for every other: ten in line, each holding it for
 * minutes, for checks that only read their own worktree. Now a hook runs its checks in one of a few
 * SHARED slots, and only what must have the machine to itself takes the lock hooks have always taken
 * (`hook.lock`). A hook of an older checkout still takes that lock for everything, so it and the
 * exclusive part of this one never overlap. No hook holds both, so neither can wait for the other.
 */

/** A hook in a slot runs a few TypeScript programs at once, ~1 GB each; the rest is for builds and people. */
const GB_PER_SLOT = 20;
const CORES_PER_SLOT = 5;
const GB = 1024 ** 3;

/** @param {{ cores: number, memoryBytes: number }} machine @returns {{ slots: number, workers: number }} workers: checks one hook runs at once */
export function slotsFor({ cores, memoryBytes }) {
  if (!Number.isInteger(cores) || cores < 1 || !(memoryBytes > 0)) throw new Error('slotsFor: cores and memoryBytes must be the machine\'s');
  const slots = Math.max(1, Math.min(Math.floor(cores / CORES_PER_SLOT), Math.floor(memoryBytes / GB / GB_PER_SLOT)));
  return { slots, workers: slots === 1 ? cores : Math.max(1, Math.ceil(cores / 2)) };
}

const CARGO_LIGHT = new Set(['fmt']);

/**
 * Why a check runs alone, or null when it may share: every check writes only inside its own worktree, and
 * the ones with deadlines (the lock's own tests, `wait for log line`) allow seconds for what takes none.
 */
export function aloneBecause(check) {
  if (check.buildsDist === true) return 'a production build takes most of the memory';
  if (check.relevance?.browser === true) return 'a browser on a fixed port, and timed';
  if (check.serial === true) return 'compiles with cargo';
  const [command] = check.args.filter((a) => !a.startsWith('+'));
  if (check.cmd === 'cargo' && !CARGO_LIGHT.has(command)) return 'compiles with cargo';
  if (check.cmd === 'npx' && check.args.includes('vitest')) return 'a whole test suite, timed';
  return null;
}

/** Where a machine's slots are, beside the exclusive lock. */
export const slotLocks = (exclusive, slots) => ({
  queue: `${exclusive.replace(/\.lock$/, '')}.slots.queue`,
  locks: Array.from({ length: slots }, (_, i) => `${exclusive.replace(/\.lock$/, '')}.slot-${i + 1}.lock`),
});
