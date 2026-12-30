/**
 * The gates preflight derives from CI: validate.yml, each step in the directory CI gives it.
 *
 * The UI repo's workflow was read here too while the UI was a submodule with CI of its own; its
 * gates moved into validate.yml when the UI was folded into citadel-workspaces/.
 *
 * NEEDS_MORE_THAN_A_CHECKOUT below is the ONE hand-kept list of CI gates preflight does not run,
 * and why (with MERGE_PREVIEW_CANNOT_JUDGE beside it for the merge preview). The only other gates
 * left out are derived: those whose own CI step brings Docker up or installs a browser
 * (lib/ci-gates.mjs `heavy`), and preflight names each of them as skipped. Everything else is
 * run -- a new CI gate is included by default.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { deriveGates, nodeRequirement } from './ci-gates.mjs';
import { codecLeftToCi } from './codec-source.mjs';
import { ENGINE, comparedInCi } from './linux-builds.mjs';

/** The package whose production build is dist/ (preflight-build-first.mjs). */
const BUNDLE_AREA = 'citadel-workspaces';

/**
 * Gates that genuinely cannot run on a checkout, keyed by command, with what they need.
 * The key is the script path (`scripts/x.mjs`) or the whole npm command. A reason that depends on
 * the checkout is a function of its root, asked when it is printed.
 */
export const NEEDS_MORE_THAN_A_CHECKOUT = new Map([
  ['scripts/check-production-image.mjs', 'drives a real browser against a built production Docker image'],
  ['scripts/build-cdoc-engine.mjs', comparedInCi(ENGINE)],
  ['scripts/build-workspace-codec.mjs', codecLeftToCi],
  ['scripts/ui-sweep-shards.mjs', "joins what the browser gates' sweep shards ran, which only their CI jobs leave"],
  ['scripts/lib/assert-pe-subsystem.mjs', 'inspects the Windows release binary, which only the cross-compile job produces'],
  ['scripts/check-terms-date-is-not-a-placeholder.mjs', 'fails by design until the version-move step pins the terms date; CI runs it in the merge queue and before publishing; by hand: node scripts/check-terms-date-is-not-a-placeholder.mjs'],
  ['scripts/check-vpn-ui-bundle-on.mjs', "builds the UI a second time, with CITADEL_VPN=1, after production-build's own build and its generated WASM glue; by hand once the VPN section exists"],
]);

/**
 * CI steps that run a check but yield no derived gate, by step name, with where that check runs
 * instead or why it cannot run here. ci-step-coverage.test.mjs fails on any other such step: an
 * inline `eslint .` was never derived, and client-ts lint reached a person only in CI.
 */
export const NOT_DERIVED = new Map([
  ['Run Type Check - citadel-workspaces', "preflight.mjs runs it by hand as 'typecheck' (CI runs it from the root)"],
  ['Run Unit Tests', "preflight.mjs runs it by hand as 'unit tests', with the parent paths the tests read"],
  ['Run Playwright Tests', 'needs the Docker stack'],
  ['The suite', "the tenant worker's tests need deploy/tenant-worker's own install (`npm ci` there), which a checkout lacks"],
  ["The macOS app's updater was not tested on this runner", 'a warning that names the test, not a check'],
  ['Write the UX score to the run summary', "reruns the check the step before it runs (derived as 'run check:ux-score') to write its score for the run"],
  ['The production bundle ships the committed WASM', "judges CI's bundle; a developer's dist/ rightly holds the package they compiled (WASM_PKG_SOURCE=build)"],
  ['The production image ships the committed WASM', 'needs the production image, which only a Docker build makes'],
  ["A browser on a hosted workspace's edge route signs in at once, then chats and streams", "needs real engines, which the step before it installs, and wasm-bindgen-test-runner of the SDK's Cargo.lock; by hand: scripts/test-wt-edge-browser-fallback.sh <citadel_user/tests/browser/package.json> chromium webkit firefox"],
  ['A peer is heard whatever clock stamped their sound', 'needs the installed Google Chrome and a display for its window, which CI supplies with xvfb; by hand: `npm run check:call-audio` in citadel-workspaces/'],
]);

/**
 * Gates whose CI step is handed credentials a checkout lacks, and the wrapper that supplies them here
 * from the person's own sign-in. The agent release check was skipped as "needs the run's token", in
 * one quiet line, and a PR that changed the agent under a released version went red only in CI; it
 * needs nothing but `gh`, signed in, which the person pushing has. The wrapper prints no token and
 * fails loudly, naming the gate, where `gh` cannot supply one.
 */
export const LOCAL_CREDENTIALS = new Map([
  ['scripts/agent-release-state.mjs', 'scripts/with-github-sign-in.mjs'],
]);

/**
 * Gates merge-preview's fast tier leaves out of a merged overlay, with why. (Same file as the list
 * above on purpose: one place says what is skipped where.)
 */
export const MERGE_PREVIEW_CANNOT_JUDGE = new Map([
  ['npm test', 'runs npm, and npm must never run in the overlay: its node_modules are links into this clone'],
  ['scripts/check-committed-bindings-match-the-rust.mjs', 'runs `cargo test -p citadel-workspace-types`, and a Rust target directory per preview is what the preview avoids'],
  ['scripts/agent-release-state.mjs', 'judges a PR against the agent-v* tags and its own base; a synthetic merge of many PRs is neither'],
]);

/**
 * Static gates the pre-commit hook leaves to pre-push and the full run, with why: too slow for its
 * ~10 s budget, or unable to pass mid-commit.
 */
export const NOT_ON_PRE_COMMIT = new Map([
  ['scripts/check-explicit-types.mjs', 'type-aware lint of all of src/: 18 s measured, alone over the budget'],
  ['scripts/check-lockfiles-are-complete.mjs', 'resolves all eleven cargo workspaces, fetching git deps and crates on a cold cache (~35 s); pre-push runs it on every push'],
  ['scripts/check-harness-types.mjs', 'type-checks the harness scenarios with all of src/ (13 s measured); pre-push runs it'],
  ['npx --no-install eslint . --max-warnings 0', "lints a whole package (the UI's: 31 s measured); pre-commit lints the staged UI files, pre-push every package"],
  ['scripts/agent-release-state.mjs', "asks GitHub for the published releases over the network; pre-push runs it whenever the agent's inputs changed"],
]);

export const PARENT_WORKFLOW = '.github/workflows/validate.yml';

/** A gate's skip key: its script, or the whole command for npm and `node --test`. */
export function gateKey(argv) {
  return argv[0] === 'node' && argv[1]?.startsWith('scripts/') ? argv[1] : argv.join(' ');
}

function read(root, path) {
  try {
    return readFileSync(join(root, path), 'utf8');
  } catch {
    // An unreadable workflow means an empty gate list, and an empty list is a clean run over nothing.
    throw new Error(`cannot read ${path}; the gate list would be empty.`);
  }
}

/** The script a check executes, for reading its source: `node x.mjs`, a shell script, or the npm script's target. */
function scriptOf(root, gate) {
  const [cmd, first, second] = gate.argv;
  if (cmd === 'node') return join(gate.cwd, first === '--test' ? second : first);
  if (cmd === 'bash') return join(gate.cwd, first === '-n' ? second : first);
  if (cmd.endsWith('.sh')) return join(gate.cwd, cmd);
  if (cmd !== 'npm') return null;
  const pkg = JSON.parse(readFileSync(join(gate.cwd, 'package.json'), 'utf8'));
  const body = pkg.scripts?.[first === 'test' ? 'test' : second] ?? '';
  const target = /node\s+(\S+\.m?js)/.exec(body)?.[1];
  return target ? join(gate.cwd, target) : null;
}

/** Every derived gate as a preflight check, the skipped ones, and the Node requirement. */
export function derivedChecks(root) {
  const parentText = read(root, PARENT_WORKFLOW);
  const all = deriveGates({ text: parentText, source: 'parent', resolveDir: (wd) => join(root, wd), seen: new Map() });
  if (all.length < 10) {
    throw new Error(`only ${all.length} gates found in ${PARENT_WORKFLOW}; it moved or changed shape, so the list cannot be trusted`);
  }
  const skipped = [];
  const checks = [];
  const run = [];
  for (const gate of all) {
    const reason = NEEDS_MORE_THAN_A_CHECKOUT.get(gateKey(gate.argv));
    if (reason) {
      skipped.push([gate.label, reason]);
      continue;
    }
    run.push(gate);
    const script = scriptOf(root, gate);
    // A package's own script run from the root (`node citadel-workspaces/scripts/x.mjs`) belongs to that package.
    const owner = script ? relative(root, script).split('/')[0] : null;
    const area = relative(root, gate.cwd).split('/')[0] || (owner && existsSync(join(root, owner, 'package.json')) ? owner : null);
    const key = gateKey(gate.argv);
    const wrapper = LOCAL_CREDENTIALS.get(key);
    const argv = wrapper ? ['node', wrapper, ...gate.argv] : gate.argv;
    checks.push({
      name: gate.label,
      // CI's command, which the skip lists name: a wrapped check's own command starts with its wrapper.
      key,
      cmd: argv[0],
      args: argv.slice(1),
      cwd: gate.cwd,
      env: gate.env,
      kind: gate.heavy ? 'heavy' : 'static',
      // The `npm run build` before a gate builds dist/; `readsBuild` gates judge it (lib/ci-gates.mjs).
      // dist/ is the UI bundle: a build in another package (client-ts, before its tests) is not it.
      buildsDist: gate.prerequisite && area === BUNDLE_AREA,
      readsBuild: gate.readsBuild && area === BUNDLE_AREA,
      area,
      script: script ? relative(root, script) : null,
      sources: gate.sources,
    });
  }
  return { checks, skipped, node: nodeRequirement(run) };
}
