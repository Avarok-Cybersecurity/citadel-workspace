/**
 * One production build per tier run, before anything that reads it. Pure.
 *
 * The browser gates and the gates that judge the production bundle (`readsBuild`, lib/ci-gates.mjs)
 * read citadel-workspaces/dist/. A tier used to warn that dist/ was older than the UI source and
 * then judge the old bundle anyway ("dist is 15.3 h older than …"). Now:
 *
 *   - the plan already holds the build (`buildsDist`): it runs first, alone, and every reader
 *     shares it;
 *   - it does not, and dist/ is stale: the same derived build is run once anyway;
 *   - nothing to run reads dist/: no build, whatever its age (a docs push pays for none).
 */

/** @param {object} c */
export const readsDist = (c) => c.readsBuild === true || c.relevance?.browser === true;

/**
 * @param {{ toRun: object[], all: object[], stale: string|null }} input `stale` is why dist/ is out of date, or null
 * @returns {{ build: object|null, rest: object[] }} `build` runs before `rest`
 */
export function buildFirst({ toRun, all, stale }) {
  if (!toRun.some(readsDist)) return { build: null, rest: toRun };
  const planned = toRun.find((c) => c.buildsDist === true);
  if (planned) return { build: planned, rest: toRun.filter((c) => c !== planned) };
  if (stale === null) return { build: null, rest: toRun };
  const derived = all.find((c) => c.buildsDist === true);
  if (!derived) throw new Error(`dist/ is stale (${stale}) and validate.yml names no build that would refresh it`);
  return { build: { ...derived, name: 'npm run build (dist/ was older than the UI source)' }, rest: toRun };
}

/** What still runs when the build failed: nothing that would judge the bundle it did not make. */
export const afterFailedBuild = (rest) => rest.filter((c) => !readsDist(c));

/**
 * What runs once dist/ is new: what was to run anyway, and each check that was skipped on a pass over
 * the dist/ just replaced. Unseen here, such a check would have no pass at the push that follows.
 * @param {{ rest: object[], replanned: { check: object, decision: { run: boolean } }[] }} input `replanned`: every check but the build, planned over the new dist/
 */
export const afterBuild = ({ rest, replanned }) => [...rest, ...replanned.filter((p) => p.decision.run && !rest.includes(p.check)).map((p) => p.check)];
