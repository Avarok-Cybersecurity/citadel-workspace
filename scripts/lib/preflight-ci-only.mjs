/**
 * What the hooks leave to CI, and the one late-failing gate pre-push adds that CI's workflow
 * spells too awkwardly to derive. Pure.
 *
 * Pre-push ran ~20 minutes (median of 209 runs in hook-times.tsv), 31 with the lock wait, and
 * failed 48 of 152 times; most of that time was the workspace cargo tests, clippy, vitest, the
 * UI typecheck and the browser gates, every one of which CI runs. CI now runs every cheap gate
 * in a tier-0 job that every expensive job waits for, so a red one costs ~8 minutes of CI, not 60.
 * Pre-push keeps the cheap gates and the ones that used to fail late (the bundle budget, the
 * codec's vendored module); the slow kinds below run in a full `node scripts/preflight.mjs` and in CI.
 *
 * So do the two WASM staleness gates, which are quick: a change to the agent's source makes them
 * red until the pinned Linux build of it is committed, and CI makes that build from the pushed
 * change. In a hook they would refuse the push that gets it built.
 */
export const CI_ONLY = 'ci-only';

const NEEDS_CI_TO_PASS = ['scripts/check-wasm-matches-its-source.mjs', 'scripts/check-agent-wasm-matches-its-source.mjs'];

/** Whether CI owns this check: it runs there already, and costs minutes here or can only pass after CI ran. */
function ciOwns({ cmd, args, relevance }) {
  if (cmd === 'node' && NEEDS_CI_TO_PASS.includes(args[0])) return true;
  if (relevance?.browser === true) return true;
  if (cmd === 'cargo') return ['clippy', 'test', 'nextest'].includes(args[0]);
  if (cmd === 'npx' && args[0] === 'vitest') return true;
  // The UI's full typecheck. The generated bindings' tsc (tsconfig.json) is seconds and stays.
  return cmd === 'npx' && args[0] === 'tsc' && args.includes('tsconfig.app.json');
}

/** @template {{ tiers: Set<string> }} C @param {C} check @returns {C} */
export function leaveToCi(check) {
  return ciOwns(check) ? { ...check, tiers: new Set([...check.tiers, CI_ONLY]) } : check;
}

/**
 * A vendored module rebuilt from its source and compared (CI: app-sdk). Run as CI runs it, so
 * check-preflight-runs-what-ci-runs compares the two; selected only when what it is built from
 * changed. `serial`: it builds with cargo, so it runs alone (hook-slots.mjs), not in the node pool.
 * @param {string} name @param {string} script @param {string[]} reads
 */
const vendored = (name, script, reads) => (/** @type {string} */ root) => ({
  name,
  cmd: 'node',
  args: [script, '--check'],
  cwd: root,
  env: {},
  tiers: new Set(['not-pre-commit']),
  reads,
  serial: true,
});

/** The codec embeds citadel-workspace-types, which is how bot/types-bump kept going red. */
export const CODEC_CHECK = vendored('workspace codec matches its source', 'scripts/build-workspace-codec.mjs',
  ['citadel-workspace-codec', 'citadel-workspace-types', 'citadel-workspace-client-ts/codec', 'citadel-workspaces/public/workspace-codec']);

/** The Calendar's glue embeds the app SDK's types, so a change to the app ABI makes it stale. */
export const CALENDAR_GLUE_CHECK = vendored('calendar glue matches its source', 'scripts/build-calendar-glue.mjs',
  ['apps/first-party/calendar', 'citadel-internal-service/citadel-app-sdk-types', 'citadel-workspaces/public/calendar', 'citadel-workspaces/vendor/calendar']);
