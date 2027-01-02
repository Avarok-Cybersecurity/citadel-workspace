/**
 * The workspace codec's source stamp: the git ids of what it is built from, which
 * build-workspace-codec.mjs records beside it and any system can compare without building.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { notInABinary } from './in-no-agent.mjs';
import { CODEC, comparedInCi } from './linux-builds.mjs';
import { listedPaths, sourceTreeIds } from './source-trees.mjs';

export const CODEC_SOURCES = 'scripts/workspace-codec-source-trees.txt';
export const CODEC_PROVENANCE = 'citadel-workspace-client-ts/codec/PROVENANCE.json';

/** path -> object id, of the checkout at `root` as it stands on disk. */
export function codecSourceTrees(root) {
  const paths = listedPaths(join(root, CODEC_SOURCES));
  const ids = sourceTreeIds(root, '.', paths, notInABinary(root));
  return Object.fromEntries(paths.map((path, i) => [path, ids[i]]));
}

/** The paths the two stamps disagree about: changed, added or gone. Pure. */
export function movedSources(recorded, now) {
  return [...new Set([...Object.keys(recorded), ...Object.keys(now)])].filter((path) => recorded[path] !== now[path]).sort();
}

/** What a hook says in place of the byte comparison: who makes it, and whether the source moved. Pure. */
export function codecNotice(recorded, now) {
  const moved = movedSources(recorded, now);
  if (moved.length === 0) return `${comparedInCi(CODEC)}; its source stamp matches this checkout`;
  const more = moved.length > 1 ? ` and ${moved.length - 1} more` : '';
  return `${comparedInCi(CODEC)}; ${moved[0]}${more} changed since it was built, so commit that job's '${CODEC.artifact}' artifact`;
}

export function codecLeftToCi(root) {
  const { source_trees: recorded } = JSON.parse(readFileSync(join(root, CODEC_PROVENANCE), 'utf8'));
  if (recorded === undefined) throw new Error(`${CODEC_PROVENANCE} names no source_trees`);
  return codecNotice(recorded, codecSourceTrees(root));
}
