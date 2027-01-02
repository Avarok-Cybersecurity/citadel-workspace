/**
 * What no agent reads of the inputs agent-release-state.mjs lists, as git pathspecs: named one by
 * one, so that anything new in citadel-internal-service counts. A page-only change there used to
 * ask for a release of an agent with nothing new in it.
 *
 * The installed agent, its Docker image and the in-page agent's WASM read one thing of
 * typescript-client: src/types, hashed into every binary (citadel-internal-service-types
 * build_types_hash.rs). Cargo's own records of what those builds read (its .d files and the build
 * scripts' rerun-if-changed) name nothing else of it, and nothing of the E2E's page. Of a
 * crate's own tests/ folder they name nothing either: only its test binaries read it (below).
 * The connector's CI test server (ci/Dockerfile.websocket-server and the compose file that builds
 * it) is never shipped: no release workflow or agent image reads either file.
 * The agent crate's integration tests (its tests/*.rs and their *_support folders) are compiled
 * into test binaries only. Its tests/common crate is not excluded: a build without `-p` unifies
 * its features into the binary (docker/internal-service/Dockerfile), and its fixtures stay too.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { join, posix } from 'node:path';
import { ROOT } from './remap-paths.mjs';

/**
 * A crate's own tests/ folder reaches no shipped binary, with one way in: code outside it that
 * names a file there (include_bytes!, include_str!, #[path], a path built at run time). Cargo
 * compiles the folder's own files into test binaries and nothing else, and no release build, image
 * or WASM package runs a test. So what is left out is derived from the checkout, not listed:
 *  - every crate under CRATE_ROOTS with a tests/ folder, unless a package lies inside it (the
 *    agent crate's tests/common, whose features a build without `-p` unifies into the binary;
 *    that crate's test files are named one by one in NAMED below instead);
 *  - of such a folder, every entry that no Rust source or manifest outside a tests/ folder names
 *    in a string. A named entry stays an input, whole: whether the code naming it is compiled
 *    only for tests cannot be told without building, so it is taken to reach the binary. A name
 *    built from a placeholder ("{}/tests/{name}") keeps the whole folder.
 * Everything else of a crate stays an input: src/, build.rs, Cargo.toml and its features.
 */
const CRATE_ROOTS = ['citadel-internal-service', 'citadel-protocol'];
const WHOLE_FOLDER = '*';

function holdsAPackage(folder) {
  return readdirSync(folder, { withFileTypes: true }).some((entry) =>
    (entry.isFile() && entry.name === 'Cargo.toml') || (entry.isDirectory() && holdsAPackage(join(folder, entry.name))));
}

/** Each crate under CRATE_ROOTS with a tests/ folder that holds no package, as `<root>/<crate>`. */
export function cratesWithOwnTests(root) {
  return CRATE_ROOTS.filter((area) => existsSync(join(root, area))).flatMap((area) => readdirSync(join(root, area), { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => posix.join(area, entry.name))
    .filter((crate) => existsSync(join(root, crate, 'Cargo.toml')) && existsSync(join(root, crate, 'tests')) && !holdsAPackage(join(root, crate, 'tests'))))
    .sort();
}

/** The crate a path under CRATE_ROOTS belongs to, as `<root>/<crate>`. */
const crateOf = (path) => path.split('/').slice(0, 2).join('/');

/**
 * For each of `crates`, the entries of its tests/ folder that code outside any tests/ folder
 * names: a map from crate to a set of entry names, WHOLE_FOLDER among them when one cannot be read.
 * Asked of git (tracked and untracked source, ignored build output left out), in one search.
 */
export function namedTestEntries(root, crates) {
  const named = new Map(crates.map((crate) => [crate, new Set()]));
  const byName = new Map(crates.map((crate) => [posix.basename(crate), crate]));
  let found = '';
  try {
    found = execFileSync('git', ['grep', '--untracked', '-I', '-n', '-F', 'tests/', '--',
      ...CRATE_ROOTS.flatMap((area) => [`${area}/**/*.rs`, `${area}/**/Cargo.toml`])], { cwd: root, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
  } catch (error) {
    if (error.status !== 1) throw error; // 1 = nothing found
  }
  for (const line of found.split(/\r?\n/)) {
    const [, path, text] = /^([^:]+):\d+:(.*)$/.exec(line) ?? [];
    if (path === undefined || /^[^/]+\/[^/]+\/tests\//.test(path)) continue;
    for (const [, literal] of text.replace(/\/\/.*$/, '').matchAll(/"([^"]*tests\/[^"]*)"/g)) {
      for (const [, before, entry] of literal.matchAll(/(?:([\w-]+)\/)?tests\/([^/]*)/g)) {
        const crate = byName.get(before) ?? crateOf(path);
        named.get(crate)?.add(entry === '' || /[{}$*]/.test(entry) ? WHOLE_FOLDER : entry);
      }
    }
  }
  return named;
}

/** What of each crate's tests/ folder reaches no binary: the folder, or its entries nothing names. */
function unshippedTests(root) {
  const crates = cratesWithOwnTests(root);
  const named = namedTestEntries(root, crates);
  return crates.flatMap((crate) => {
    const kept = named.get(crate);
    const folder = posix.join(crate, 'tests');
    if (kept.size === 0) return [{ path: folder }];
    if (kept.has(WHOLE_FOLDER)) return [];
    return readdirSync(join(root, folder)).sort().filter((entry) => !kept.has(entry)).map((entry) => ({ path: posix.join(folder, entry) }));
  });
}

/** Named one by one: what the rule above does not cover. `glob` paths are git glob pathspecs. */
const NAMED = [
  { glob: 'citadel-internal-service/typescript-client/src/*.ts' }, // not its folders
  { path: 'citadel-internal-service/typescript-client/src/transport' },
  { path: 'citadel-internal-service/citadel-internal-service-wasm-agent/e2e' },
  { glob: 'citadel-internal-service/citadel-internal-service/tests/*.rs' },
  { glob: 'citadel-internal-service/citadel-internal-service/tests/*_support/**' },
  // What apps are written with, each a cargo workspace of its own: apps run it, no agent links it.
  // The types they share with the agent (citadel-app-sdk-types) stay an input.
  { path: 'citadel-internal-service/citadel-app-sdk' },
  { path: 'citadel-internal-service/citadel-app-data' },
  // What the kernel grants the committed synchronized.work, read from its manifest: a module of
  // the agent's unit tests, so an app's release changes it and no agent.
  { path: 'citadel-workspace-internal-service/src/apps_authority_session_tests.rs' },
  { path: 'citadel-internal-service/ci/Dockerfile.websocket-server' },
  { path: 'citadel-internal-service/ci/docker-compose.test.yml' },
];

/**
 * THE definition of what lies in the agent's and the WASM packages' source trees and reaches no
 * binary, for the checkout at `root`. Every reader takes it from here: the release check as
 * exclusions of a diff (inNoAgent), the WASM stamps as paths left out of a tree before it is
 * hashed (notInABinary; lib/source-trees.mjs, which the stamp writers and both staleness gates
 * go through).
 */
function unshipped(root) {
  return [...NAMED, ...unshippedTests(root)];
}

/** As git pathspecs that match those paths. */
export function notInABinary(root) {
  return unshipped(root).map((entry) => (entry.glob === undefined ? entry.path : `:(glob)${entry.glob}`));
}

/** As git pathspecs that exclude them from whatever else a command names. */
export function inNoAgent(root) {
  return unshipped(root).map((entry) => (entry.glob === undefined ? `:(exclude)${entry.path}` : `:(exclude,glob)${entry.glob}`));
}

/** For this checkout. */
export const IN_NO_AGENT = inNoAgent(ROOT);
