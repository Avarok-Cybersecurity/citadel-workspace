/**
 * The gates preflight derives from validate.yml, as hook checks: each with the change tiers it
 * belongs to and what decides its relevance to a change (lib/change-tiers.mjs). One place, so the
 * hooks and the test that proves pre-push covers everything pre-commit leaves out read one list.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { UI, readsWholeRepo } from './change-tiers.mjs';
import { NOT_ON_PRE_COMMIT, PARENT_WORKFLOW, derivedChecks } from './preflight-plan.mjs';
import { cargoGates } from './cargo-gates.mjs';
import { scriptDrivesABrowser } from './preflight-stamp-io.mjs';
import { uiTestReads } from './ui-test-reads.mjs';
import { leaveToCi } from './preflight-ci-only.mjs';

/**
 * Everything a production build reads, as paths (a file, or a directory and all under it). The
 * build and every gate that judges its dist/ are selected by these alone (change-tiers.mjs). The
 * agent's typescript-client is bundled through the client package (`file:` dependency); the WASM
 * the bundle serves is the committed citadel-workspace-client-ts/pkg, which `wasm matches its
 * source` makes every WASM source change regenerate, so the agent's Rust is not an input.
 */
export const BUILD_INPUTS = ['citadel-workspaces', 'citadel-workspace-client-ts', 'citadel-internal-service/typescript-client',
  'package.json', 'package-lock.json'];

/** @param {string} root @returns {{ checks: object[], skipped: [string, string][] }} throws when the workflow cannot be read */
export function derivedHookChecks(root) {
  const plan = derivedChecks(root);
  // A gate whose own CI step brings Docker up or installs a browser is named, never dropped in silence.
  const heavy = plan.checks.filter((c) => c.kind === 'heavy').map((c) => [c.name, 'its CI step brings Docker up or installs a browser']);
  const checks = plan.checks.filter((c) => c.kind !== 'heavy').map((c) => {
    const ui = c.area === 'citadel-workspaces' || c.area === 'citadel-workspace-client-ts';
    const source = c.script ? readFileSync(join(root, c.script), 'utf8') : '';
    // A gate that drives a browser or a built bundle waits for pre-push (stamped) and CI: on a
    // commit they cost ~690 of 707 s, and 7 of them judged a dist/ nothing rebuilds for a commit.
    const browser = c.script !== null && scriptDrivesABrowser(root, c.script);
    // A production build and what judges it: a commit rebuilds nothing, so they wait for pre-push,
    // and they also read the installed dependencies, so the root manifest and lockfile are inputs.
    const build = c.buildsDist || c.readsBuild;
    const slow = NOT_ON_PRE_COMMIT.has(c.key) || browser || build;
    return leaveToCi({
      ...c,
      tiers: new Set([ui ? 'ui' : 'parent', ...(slow ? ['not-pre-commit'] : [])]),
      relevance: { script: c.script, source, cwdArea: c.area, wholeRepo: readsWholeRepo(source), browser, inputs: build ? BUILD_INPUTS : [] },
    });
  });
  return { checks, skipped: [...plan.skipped, ...heavy] };
}

/** The parent paths the UI's unit tests read (lib/ui-test-reads.mjs), from the tracked test files. */
export function uiTestReadsIn(root) {
  const files = execFileSync('git', ['ls-files', '-z', `${UI}/src`], { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
    .split('\0').filter((p) => /\.test\.tsx?$/.test(p))
    .map((path) => ({ path, source: readFileSync(join(root, path), 'utf8') }));
  return uiTestReads({ files, ui: UI, exists: (path) => existsSync(join(root, path)) });
}

/**
 * CI's cargo checks for every cargo workspace preflight does not name itself (lib/cargo-gates.mjs):
 * pre-push only (a wasm clippy takes minutes), and only when a path inside that workspace changed.
 * @param {string} root @param {string[]} covered repo-relative workspaces with hand-written checks
 */
export function cargoWorkspaceChecks(root, covered) {
  return cargoGates({ text: readFileSync(join(root, PARENT_WORKFLOW), 'utf8'), covered }).map((g) => leaveToCi({
    name: `${g.wd}: ${g.argv.join(' ')}`,
    cmd: g.argv[0],
    args: g.argv.slice(1),
    cwd: join(root, g.wd),
    env: {},
    tiers: new Set(['rust:workspace', 'not-pre-commit']),
    reads: [g.wd],
  }));
}
