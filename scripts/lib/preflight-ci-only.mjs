/**
 * What the hooks leave to CI, and the one late-failing gate pre-push adds that CI's workflow
 * spells too awkwardly to derive. Pure.
 *
 * Pre-push ran ~20 minutes (median of 209 runs in hook-times.tsv), 31 with the lock wait, and
 * failed 48 of 152 times; most of that time was the workspace cargo tests, clippy, vitest, the
 * UI typecheck and the browser gates, every one of which CI runs. CI now runs every cheap gate
 * in a tier-0 job that every expensive job waits for, so a red one costs ~8 minutes of CI, not 60.
 * Pre-push keeps the cheap gates and the ones that used to fail late (the bundle budget, the
 * committed WASM's match, the codec's vendored module); the slow kinds below run in a full
 * `node scripts/preflight.mjs` and in CI.
 */
export const CI_ONLY = 'ci-only';

/** Whether CI owns this check: it runs there already, and costs minutes here. */
function slowKind({ cmd, args, relevance }) {
  if (relevance?.browser === true) return true;
  if (cmd === 'cargo') return ['clippy', 'test', 'nextest'].includes(args[0]);
  if (cmd === 'npx' && args[0] === 'vitest') return true;
  // The UI's full typecheck. The generated bindings' tsc (tsconfig.json) is seconds and stays.
  return cmd === 'npx' && args[0] === 'tsc' && args.includes('tsconfig.app.json');
}

/** @template {{ tiers: Set<string> }} C @param {C} check @returns {C} */
export function leaveToCi(check) {
  return slowKind(check) ? { ...check, tiers: new Set([...check.tiers, CI_ONLY]) } : check;
}

/**
 * The codec's vendored module and binary against its source (CI: app-sdk). Run as CI runs it, so
 * check-preflight-runs-what-ci-runs compares the two; selected only when what the codec is built
 * from changed: it embeds citadel-workspace-types, which is how bot/types-bump kept going red.
 * `serial`: it builds with cargo, so it takes the hook lock rather than a slot in the node pool.
 * @param {string} root
 */
export const CODEC_CHECK = (root) => ({
  name: 'workspace codec matches its source',
  cmd: 'node',
  args: ['scripts/build-workspace-codec.mjs', '--check'],
  cwd: root,
  env: {},
  tiers: new Set(['not-pre-commit']),
  reads: ['citadel-workspace-codec', 'citadel-workspace-types', 'citadel-workspace-client-ts/codec', 'citadel-workspaces/public/workspace-codec'],
  serial: true,
});
