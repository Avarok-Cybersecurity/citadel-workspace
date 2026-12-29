#!/usr/bin/env node
/**
 * scripts/wasm-source-trees.txt, agent-source-trees.txt and workspace-codec-source-trees.txt name every
 * crate of this repository that cargo compiles into what they stand for, and the release check's AGENT_INPUTS
 * every crate the downloadable agent compiles.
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

/** A source list's paths, relative to `area`, as root-relative paths. */
const sourceList = (file, area) => ({
  name: `scripts/${file}`,
  paths: () => listedPaths(join(ROOT, 'scripts', file)).map((path) => posix.join(area, path)),
});
/** The release check's AGENT_INPUTS, root-relative, from the script itself (`--inputs` asks nothing). */
const releaseInputs = {
  name: 'AGENT_INPUTS in scripts/agent-release-state.mjs',
  paths: () => JSON.parse(execFileSync('node', ['scripts/agent-release-state.mjs', '--inputs'], { cwd: ROOT, encoding: 'utf8' })),
};

/** `within`: the folders whose crates the list answers for; '' is the whole repository. */
const ARTEFACTS = [
  { list: sourceList('wasm-source-trees.txt', AGENT), workspace: AGENT, crate: 'citadel-internal-service-wasm-client', target: WASM, within: [''] },
  { list: sourceList('agent-source-trees.txt', AGENT), workspace: AGENT, crate: 'citadel-internal-service-wasm-agent', target: WASM, within: [''] },
  { list: sourceList('workspace-codec-source-trees.txt', '.'), workspace: 'citadel-workspace-codec', crate: 'citadel-workspace-codec', target: WASM, within: [''] },
  // The downloadable agent: a crate it compiles and the release check does not name could change
  // without asking for a new version (citadel-workspace-types and citadel-support-signature did).
  { list: releaseInputs, workspace: '.', crate: 'citadel-workspace-internal-service', target: 'all', within: [''] },
];

let failed = false;
for (const { list, workspace, crate, target, within } of ARTEFACTS) {
  const tree = execFileSync('cargo', ['tree', '--locked', '-p', crate, '--target', target, '-e', 'normal,build', '--prefix', 'none'],
    { cwd: join(ROOT, workspace), encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'inherit'] });
  const compiled = pathCrates(tree).map((dir) => relative(ROOT, realpathSync(dir))).filter((dir) => within.some((w) => dir.startsWith(w)));
  if (compiled.length === 0) throw new Error(`cargo tree named no crate of this repository for ${crate}, so nothing was checked`);
  const missing = cratesOutside(compiled, list.paths());
  for (const dir of missing) console.error(`FAIL: ${crate} compiles ${dir}, which ${list.name} does not name.`);
  failed ||= missing.length > 0;
  if (missing.length === 0) console.log(`ok: ${list.name} names all ${compiled.length} crates of this repository compiled into ${crate}.`);
}
if (failed) process.exit(1);
