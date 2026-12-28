/**
 * Which heavy jobs a fast-tier pull_request run still owes, from the paths it changes. Pure: the
 * I/O (the diff, the tracked files, the derived gates) is scripts/fast-tier-plan.mjs.
 *
 * The fast tier skips the heavy jobs on a PR and leaves them to the merge queue's full run. A
 * change that owns one of them met its gate first in the queue, failed there, and every group
 * stacked behind it failed with it (#401 broke check:pwa-push, a PR run never ran it, and four
 * entries rebuilt). So a PR runs each heavy group whose paths it touches:
 *
 *   - derived: the gate scripts the group's jobs run, and every tracked path their steps name;
 *   - by hand: the source areas those jobs exercise (SW and push code, the agent's crates, ...).
 *
 * Selection only ever ADDS jobs to the fast tier; it never drops one a full run would run. A
 * change to how this decision is made runs everything (ALWAYS_FULL).
 */

/** Each group: the job the `if` gates, and the jobs that only run through it (`needs`). */
export const GROUPS = {
  agents: ['windows-agent', 'unix-agents', 'agent-connection-owner'],
  browser: ['ui-browser-gates', 'ui-sweep-whole'],
  stack: ['integration-stack', 'integration-tests', 'playwright-tests'],
  bundle: ['production-build', 'production-bundle-browser'],
};

export const ALL_GROUPS = Object.keys(GROUPS);

/** Paths that change what CI runs or how this plan is made: every group runs. */
export const ALWAYS_FULL = [
  /^\.github\/(workflows\/(validate|agent|ilm)\.yml|actions\/)/,
  /^scripts\/(fast-tier-plan\.mjs|lib\/fast-tier-plan(\.test)?\.mjs|lib\/(ci-gates|preflight-plan|workflow-steps)\.mjs)$/,
];

const RUST_ROOT = /^(Cargo\.(toml|lock)|rust-toolchain(\.toml)?)$/;
const PARENT_CRATES = /^(citadel-workspace-(internal-service|server-kernel|types|codec|executor|client-ts)|citadel-support-signature|crates)\//;
const MANIFESTS = /^(package(-lock)?\.json|citadel-workspaces\/package\.json)$/;
// Service worker, push, PWA and notification code. `sw` only as a whole word (registerSW, push-sw.js):
// as a substring it would take every "switch" and "swipe" in the UI.
const PWA_WORD = /^citadel-workspaces\/src\/(.*\/)?[^/]*(push|pwa|service-?worker|offline|notification|wake|manifest)[^/]*(\/|$)/i;
const SW_WORD = /^citadel-workspaces\/src\/(.*\/)?(([^/]*[^A-Za-z])?sw([^A-Za-z][^/]*)?|([^/]*[^A-Z])?SW([^A-Z][^/]*)?)(\/|$)/;

/** The source areas each group's jobs exercise, which their workflow steps do not name. */
export const HAND_OWNERS = {
  agents: [/^citadel-(internal-service|protocol)(\/|$)/, PARENT_CRATES, RUST_ROOT, /^packaging\//, /^scripts\/lib\/(agent-|certificate-)/],
  browser: [/^citadel-workspaces\/vendor\//, /^citadel-docs\//, /^scripts\/(build-cdoc-engine\.mjs|lib\/cdoc-engine-)/, /^citadel-workspaces\/scripts\/ci\/install-chromium/, MANIFESTS],
  stack: [/^citadel-(internal-service|protocol)(\/|$)/, PARENT_CRATES, RUST_ROOT, /^citadel-workspaces\/integration-tests\//, /^docker\//,
    /^docker-compose[^/]*\.yml$/, /^Tiltfile$/, /^apps\/first-party\//, MANIFESTS],
  bundle: [PWA_WORD, SW_WORD, /^citadel-workspaces\/(public\/|index\.html$|vite\.config\.[^/]+$)/, /^citadel-wake-seal\//, /^docker\//,
    /^docker-compose\.production\.yml$/, MANIFESTS],
};

const PATH_TOKEN = /[A-Za-z0-9_.][A-Za-z0-9_.-]*(?:\/[A-Za-z0-9_.-]+)*/g;

/**
 * The tracked paths a job's steps name: a tracked file, or a tracked directory below the top level
 * (`citadel-workspaces/integration-tests`). A bare top-level directory (`citadel-workspaces`, a
 * working directory) would put the group on every change under it, which is what the queue is for.
 * Tokens resolve from the root and from the step's working directory.
 * @param {{ text: string, wd: string|null }[]} steps @param {string|null} defaultWd
 * @param {Set<string>} files tracked files @param {Set<string>} dirs tracked directories
 */
export function namedPaths(steps, defaultWd, files, dirs) {
  const out = new Set();
  for (const step of steps) {
    const wd = step.wd ?? defaultWd;
    for (const token of step.text.match(PATH_TOKEN) ?? []) {
      const clean = token.replace(/\/+$/, '');
      for (const path of wd && !clean.startsWith(`${wd}/`) ? [clean, `${wd}/${clean}`] : [clean]) {
        if (files.has(path) || (dirs.has(path) && path.includes('/'))) out.add(path);
      }
    }
  }
  return out;
}

/** Whether `path` is `owned` or lies under it. */
const under = (owned, path) => path === owned || path.startsWith(`${owned}/`);

/**
 * The plan for one change.
 * @param {string[]} paths changed paths, root-relative
 * @param {Record<string, Set<string>>} derived group -> paths derived from the workflow
 * @returns {{ groups: string[], skippable: string[], why: string[] }}
 */
export function planFastTier(paths, derived) {
  for (const group of ALL_GROUPS) if (!(derived[group] instanceof Set)) throw new Error(`no derived owners for group '${group}'`);
  const why = [];
  const full = paths.find((p) => ALWAYS_FULL.some((re) => re.test(p)));
  if (full !== undefined) return { groups: [...ALL_GROUPS], skippable: [], why: [`${full}: changes how CI runs, so every heavy group runs`] };
  const groups = ALL_GROUPS.filter((group) => {
    const hit = paths.find((p) => HAND_OWNERS[group].some((re) => re.test(p)) || [...derived[group]].some((o) => under(o, p)));
    if (hit !== undefined) why.push(`${hit} -> ${group}`);
    return hit !== undefined;
  });
  const skippable = ALL_GROUPS.filter((g) => !groups.includes(g)).flatMap((g) => GROUPS[g]);
  return { groups, skippable, why };
}

/** The plan for a run that is not a fast-tier pull_request: everything. */
export const FULL_PLAN = Object.freeze({ groups: [...ALL_GROUPS], skippable: [], why: [] });
