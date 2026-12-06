/**
 * The UI bundle (citadel-workspaces/dist) is an OUTPUT of a gate, not an input. Pure.
 *
 * `npm run build` writes it, and no two builds are byte-identical (vite.config.ts bakes the build
 * time into the bundle as BUILD_SEQ). With dist in the stamp world, every run that built it found
 * "the tree changed while the gates ran" and recorded nothing, so a UI push was refused after
 * every gate had passed. dist is therefore not in the world; what it is built from is.
 *
 * That moves the stale-dist risk onto the gates that READ dist: a reader judging a bundle built
 * from other sources must not be stamped under these sources' key. Readers stay keyed on the
 * build's inputs (the world), and whenever one runs, the build runs first in the same run, so the
 * bundle it judges is the one those inputs produce. Every tier that selects a reader selects the
 * build with it (both are UI gates); a reader run alone by hand gets distStaleness's warning.
 */

/**
 * A gate source that builds a path into the bundle (`join(APP_ROOT, 'dist', 'index.html')`,
 * `resolve(__dirname, '..', 'dist', 'assets')`). A bare 'dist' is not enough: walkers list it
 * among the directories they SKIP.
 */
export const JOINS_DIST = /\b(?:join|resolve)\([^)]*['"`]dist['"`]/;

/** The gate that writes dist: `npm run build` in the UI. */
export function buildsDist({ cmd, args }, cwd) {
  return cwd === 'citadel-workspaces' && cmd === 'npm' && args.length === 2 && args[0] === 'run' && args[1] === 'build';
}

/**
 * Orders and forces a planned run so a dist reader only ever judges this run's build.
 * @template E
 * @param {(E & { key: string|null, decision: { run: boolean } })[]} plan
 * @param {(entry: E) => 'build'|'reader'|null} role
 * @returns {E[]}
 */
export function buildBeforeItsReaders(plan, role) {
  const at = plan.findIndex((e) => role(e) === 'build');
  if (at < 0 || !plan.some((e) => role(e) === 'reader' && e.decision.run)) return plan;
  const build = plan[at].decision.run ? plan[at] : { ...plan[at], decision: { run: true, why: 'a gate that reads its dist runs' } };
  const rest = plan.filter((_, i) => i !== at);
  const first = rest.findIndex((e) => role(e) === 'reader');
  return [...rest.slice(0, Math.min(first, at)), build, ...rest.slice(Math.min(first, at))];
}

/**
 * The selection, with the build added when a gate that reads dist was selected without it.
 * Selection is by relevance, so a parent-only change can select the bundle budget alone, which
 * then judges whatever dist is on disk.
 * @template {{ cmd: string, args: string[], readsDist?: boolean }} C
 * @param {C[]} selected @param {C[]} all @param {(check: C) => string} cwdOf relative to the parent
 * @returns {C[]}
 */
export function withTheBuild(selected, all, cwdOf) {
  if (!selected.some((c) => c.readsDist === true) || selected.some((c) => buildsDist(c, cwdOf(c)))) return selected;
  const build = all.find((c) => buildsDist(c, cwdOf(c)));
  if (build === undefined) throw new Error('a gate that reads citadel-workspaces/dist is selected, and no gate builds it');
  return [build, ...selected];
}
