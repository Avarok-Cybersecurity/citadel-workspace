#!/usr/bin/env node
// The ids a WASM stamp records for a list of source trees: `node source-tree-ids.mjs <list>`.
//
// The stamp writers (lib/wasm-pkg.sh source_stamp) print what this prints, and the staleness
// gates compare a stamp with what lib/source-trees.mjs gives for the same list, so the writer and
// its gate cannot disagree about what a tree holds: both leave out what reaches no binary
// (lib/in-no-agent.mjs), and a change to a crate's tests/ folder moves neither.
import { resolve } from 'node:path';
import { notInABinary } from './in-no-agent.mjs';
import { ROOT } from './remap-paths.mjs';
import { listedPaths, sourceTreeIds } from './source-trees.mjs';

const list = process.argv[2];
if (list === undefined) {
  console.error('usage: node scripts/lib/source-tree-ids.mjs <list of source trees>');
  process.exit(2);
}
try {
  console.log(sourceTreeIds(ROOT, 'citadel-internal-service', listedPaths(resolve(list)), notInABinary(ROOT)).join(' '));
} catch (error) {
  console.error(`ERROR: ${error.message}`);
  process.exit(1);
}
