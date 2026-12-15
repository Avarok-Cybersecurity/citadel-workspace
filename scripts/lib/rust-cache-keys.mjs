/**
 * The rules for Swatinem/rust-cache steps, over parsed workflows. No I/O: the gate
 * (scripts/check-rust-caches-are-shared-from-master.mjs) reads the files and prints.
 *
 * 1. A cache is saved from master or not at all. A cache saved by a pull request or a merge-queue
 *    run is readable by that ref alone; those entries filled the repository's 10 GB and evicted the
 *    ones every run could read. `save-if` is required: rust-cache's default is to save everywhere.
 * 2. Every `shared-key` a validation job reads is written by the warming workflow, which runs on
 *    master. agent.yml read `agent-tests-windows` that nothing on master ever saved: it restored
 *    nothing on every run, silently.
 * 3. Every job sharing a key computes the same key. rust-cache hashes the runner's OS and arch, the
 *    environment variables named CARGO*, CC*, CFLAGS*, CXX*, CMAKE*, RUST*, and the workspaces'
 *    manifests. So the jobs must agree on `runs-on` and its matrix, the cache step's inputs, that
 *    environment as the workflow and job declare it, and the earlier steps that can add to it (every
 *    `uses:`, and every `run:` that writes GITHUB_ENV). A disagreement is a key nobody writes.
 */

export const RUST_CACHE = 'Swatinem/rust-cache@';
export const KEY_ENV_PREFIXES = ['CARGO', 'CC', 'CFLAGS', 'CXX', 'CMAKE', 'RUST'];
const SAVE_IF_MASTER = /^\$\{\{\s*github\.ref == 'refs\/heads\/master'(\s*\|\|\s*startsWith\(github\.ref, 'refs\/tags\/[^']+'\))?\s*\}\}$/;

function keyEnv(...envs) {
  const merged = Object.assign({}, ...envs.map((e) => e ?? {}));
  return Object.fromEntries(
    Object.entries(merged)
      .filter(([k]) => KEY_ENV_PREFIXES.some((p) => k.startsWith(p)))
      .map(([k, v]) => [k, String(v)])
      .sort(([a], [b]) => a.localeCompare(b)),
  );
}

/** The earlier steps that can change the hashed environment, as text. */
function envWriters(steps) {
  return steps
    .map((s) => (s.uses ? `uses ${s.uses}` : /GITHUB_ENV/.test(s.run ?? '') ? `run ${s.run.trim()}` : null))
    .filter(Boolean);
}

/** Every rust-cache step: `{ file, job, step, keyInputs }`, where keyInputs decides the key. */
export function rustCacheSteps(workflows) {
  const found = [];
  for (const [file, wf] of workflows) {
    for (const [jobId, job] of Object.entries(wf?.jobs ?? {})) {
      const steps = job.steps ?? [];
      steps.forEach((step, i) => {
        if (!String(step.uses ?? '').startsWith(RUST_CACHE)) return;
        const usesMatrix = /matrix\./.test(String(job['runs-on']));
        found.push({
          file,
          job: jobId,
          step,
          keyInputs: {
            uses: step.uses,
            runsOn: job['runs-on'],
            matrix: usesMatrix ? job.strategy?.matrix ?? null : null,
            with: { ...step.with, 'save-if': undefined },
            if: step.if ?? null,
            env: keyEnv(wf.env, job.env),
            before: envWriters(steps.slice(0, i)),
          },
        });
      });
    }
  }
  return found;
}

/** Problems, as sentences; empty when every rule holds. `warmFile` is the master-side writer. */
export function rustCacheProblems(workflows, warmFile) {
  const problems = [];
  const steps = rustCacheSteps(workflows);
  const where = (s) => `${s.file} job ${s.job}`;
  for (const s of steps) {
    const saveIf = s.step.with?.['save-if'];
    if (saveIf === undefined) {
      problems.push(`${where(s)}: rust-cache has no save-if, so it saves from every ref`);
    } else if (saveIf !== false && saveIf !== 'false' && !SAVE_IF_MASTER.test(String(saveIf))) {
      problems.push(`${where(s)}: save-if \`${saveIf}\` saves from refs other than master`);
    }
  }
  const groups = new Map();
  for (const s of steps.filter((x) => x.step.with?.['shared-key'] !== undefined)) {
    const key = String(s.step.with['shared-key']);
    groups.set(key, [...(groups.get(key) ?? []), s]);
  }
  for (const [key, members] of groups) {
    const writers = members.filter((m) => m.file === warmFile);
    const readers = members.filter((m) => m.file !== warmFile);
    if (readers.length > 0 && writers.length === 0) {
      problems.push(`shared-key ${key}: read by ${readers.map(where).join(', ')}, written by no job in ${warmFile}`);
    }
    const [first, ...rest] = members;
    for (const m of rest) {
      for (const field of Object.keys(first.keyInputs)) {
        const a = JSON.stringify(first.keyInputs[field]);
        const b = JSON.stringify(m.keyInputs[field]);
        if (a !== b) {
          problems.push(`shared-key ${key}: ${where(first)} and ${where(m)} differ in ${field} (${a} vs ${b})`);
        }
      }
    }
  }
  return problems;
}
