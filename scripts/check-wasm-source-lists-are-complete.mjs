#!/usr/bin/env node
/**
 * scripts/wasm-source-trees.txt and scripts/agent-source-trees.txt name every crate of this
 * repository that cargo compiles into what they stand for.
 *
 * Those lists are what the staleness stamps and the agent's release check compare. A crate compiled
 * in and not listed can change while both report "nothing to rebuild": the client's list had missed
 * two agent crates and, in a comment, six of the nine SDK crates it compiles. So the list is held to
 * `cargo tree`, which needs the lockfile's crates downloaded but compiles nothing.
 */
import { execFileSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { dirname, join, posix, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cratesOutside, pathCrates } from './lib/path-crates.mjs';
import { listedPaths } from './lib/source-trees.mjs';

const ROOT = realpathSync(join(dirname(fileURLToPath(import.meta.url)), '..'));
const AGENT = 'citadel-internal-service';
const WASM = 'wasm32-unknown-unknown';

/** `within`: the folders whose crates the list answers for. */
const ARTEFACTS = [
  { list: 'wasm-source-trees.txt', workspace: AGENT, crate: 'citadel-internal-service-wasm-client', target: WASM, within: [''] },
  { list: 'agent-source-trees.txt', workspace: AGENT, crate: 'citadel-internal-service-wasm-agent', target: WASM, within: [''] },
  // The release check lists the parent's own inputs itself (AGENT_INPUTS).
  { list: 'agent-source-trees.txt', workspace: '.', crate: 'citadel-workspace-internal-service', target: 'all', within: [`${AGENT}/`, 'citadel-protocol/'] },
];

let failed = false;
for (const { list, workspace, crate, target, within } of ARTEFACTS) {
  const tree = execFileSync('cargo', ['tree', '--locked', '-p', crate, '--target', target, '-e', 'normal,build', '--prefix', 'none'],
    { cwd: join(ROOT, workspace), encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'inherit'] });
  const compiled = pathCrates(tree).map((dir) => relative(ROOT, dir)).filter((dir) => within.some((w) => dir.startsWith(w)));
  if (compiled.length === 0) throw new Error(`cargo tree named no crate of this repository for ${crate}, so nothing was checked`);
  const missing = cratesOutside(compiled, listedPaths(join(ROOT, 'scripts', list)).map((path) => posix.join(AGENT, path)));
  for (const dir of missing) console.error(`FAIL: ${crate} compiles ${dir}, which scripts/${list} does not name.`);
  failed ||= missing.length > 0;
  if (missing.length === 0) console.log(`ok: scripts/${list} names all ${compiled.length} crates of this repository compiled into ${crate}.`);
}
if (failed) process.exit(1);
