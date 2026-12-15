/**
 * Which directories in a cargo target are stale per-unit output that cargo never collects.
 *
 * Two places grow without bound while an agent or a developer iterates:
 *   - <target>/<profile>/incremental/<crate>-<hash>/   one per crate per changed source state;
 *   - <target>/<profile>/build/<pkg>/<unit-hash>/      (cargo >= 1.100) one per unit per rebuild:
 *     every integration-test binary of every rebuild, with its debug info.
 * On 2026-12-13 they took the release worktree's target to 175 GB (105 GB incremental), then to
 * 180 GB (build/), and free disk to 15 GB and 32 GB within one evening. The rule to prevent it
 * had been written down three times (2026-09-29, 2026-11-19, 2026-12-05) and reached none of
 * that day's agent briefs: a rule that lives in a note is applied when someone remembers it.
 *
 * A unit cargo is using was written minutes ago, so age is the test: what has not been written
 * for `staleMinutes` is a leftover of an earlier source state. Deleting one costs a rebuild of
 * that unit at most. Nothing else in the target is touched (deps/, .fingerprint/, the binaries).
 */
import { existsSync, lstatSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

/** Cargo marks every target directory it creates with this file and this first line. */
const CACHEDIR_TAG = 'CACHEDIR.TAG';
const CACHEDIR_SIGNATURE = 'Signature: 8a477f597d28d172789f06886806bc55';

/** A directory cargo made, by its own mark: never a folder that merely has the name. */
export function isCargoTarget(dir) {
  const tag = join(dir, CACHEDIR_TAG);
  return existsSync(tag) && lstatSync(tag).isFile() && readFileSync(tag, 'utf8').startsWith(CACHEDIR_SIGNATURE);
}

/** Real subdirectories of `dir`; a symlink is never followed or returned. */
function subdirs(dir) {
  if (!existsSync(dir) || !lstatSync(dir).isDirectory()) return [];
  return readdirSync(dir).map((name) => join(dir, name)).filter((path) => lstatSync(path).isDirectory());
}

/**
 * @param {string} target a cargo target directory
 * @param {{ now: number, staleMinutes: number }} when
 * @returns {string[]} the per-unit directories under it last written before the cutoff
 */
export function staleUnits(target, { now, staleMinutes }) {
  if (!isCargoTarget(target)) return [];
  const cutoff = now - staleMinutes * 60_000;
  // <target>/<profile>/… and <target>/<triple>/<profile>/…
  const profiles = subdirs(target).flatMap((dir) => [dir, ...subdirs(dir)]);
  const units = profiles.flatMap((profile) => [
    ...subdirs(join(profile, 'incremental')),
    ...subdirs(join(profile, 'build')).flatMap((pkg) => subdirs(pkg)),
  ]);
  return units.filter((unit) => lstatSync(unit).mtimeMs < cutoff);
}

/**
 * Cargo targets of one checkout: directories named `target` that carry cargo's mark, at most
 * `depth` levels down, outside dependencies, git data and other worktrees.
 */
export function cargoTargets(root, depth) {
  if (depth < 0) return [];
  return subdirs(root).flatMap((dir) => {
    const name = dir.slice(root.length + 1);
    if (name === 'node_modules' || name === '.git' || name === 'wt') return [];
    if (name.startsWith('target')) return isCargoTarget(dir) ? [dir] : [];
    return cargoTargets(dir, depth - 1);
  });
}

/**
 * What to do, from what was measured.
 * @param {{ freeGb: number, pruneBelowGb: number, refuseBelowGb: number }} disk
 * @returns {'enough' | 'prune' | 'refuse'}
 */
export function diskVerdict({ freeGb, pruneBelowGb, refuseBelowGb }) {
  if (freeGb < refuseBelowGb) return 'refuse';
  return freeGb < pruneBelowGb ? 'prune' : 'enough';
}
