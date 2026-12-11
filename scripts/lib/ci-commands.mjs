/**
 * Every command a workflow executes, per runner, with matrix rows and integration batches expanded.
 * Pure: workflow text in, data out.
 *
 * It answers "does every check that ran before still run?" when jobs are merged, split or
 * re-sharded, which no per-job reading can: a command moves between jobs, a matrix row becomes a
 * step, a spec's job becomes a line in a batch. scripts/compare-ci-commands.mjs diffs two workflows
 * with it; ci-commands.test.mjs holds the batch expansion to the batch script's own --dry-run.
 *
 * A command is identified by where it runs (runs-on, working directory) and what it runs (the run
 * text after matrix substitution, comment and blank lines dropped, or the action and its inputs).
 * Its environment is kept beside it and compared separately: a changed variable is reported, but it
 * does not make a check that runs the same command on the same runner count as missing.
 */
import { readJobs, stepRuns, substitute, workflowEnv } from './workflow-steps.mjs';

/** The integration batch runner, as a step invokes it. */
const BATCH = /^\.\/scripts\/ci-integration-batch\.sh\s+(.*)$/;
/** Where the batch runs each spec: scripts/ci-integration-batch.sh's SUITE. */
export const BATCH_SUITE = 'citadel-workspaces/integration-tests';

/** A command that runs a test or a gate, rather than setting one up or reporting on it. */
export const CHECK = /\b(eslint|tsc|vitest|playwright\s+test|node\s+(--test|scripts\/|\.\.\/)|npm\s+test|npm\s+run\s+(?!build\b)[\w:-]+|cargo\s+(test|nextest|clippy|fmt|run)|scripts\/(check|test|verify)-[\w-]+\.(mjs|sh))/;

const JOB = /^ {2}([A-Za-z0-9_-]+):\s*(#.*)?$/;

/** id -> the job's `runs-on`, folded block scalars joined to one line. */
export function runsOnByJob(text) {
  const out = new Map();
  let job = null;
  let folding = false;
  for (const line of text.split('\n')) {
    const header = JOB.exec(line);
    if (header) { job = header[1]; folding = false; continue; }
    if (!job) continue;
    const own = /^ {4}runs-on:\s*(.*)$/.exec(line);
    if (own) {
      folding = /^[|>][-+]?$/.test(own[1].trim());
      out.set(job, folding ? '' : own[1].trim());
      continue;
    }
    if (folding && /^ {6,}\S/.test(line)) out.set(job, `${out.get(job)} ${line.trim()}`.trim());
    else if (folding && line.trim() !== '') folding = false;
  }
  return out;
}

/** The specs a batch step runs, or null for any other step. */
export function batchSpecs(run) {
  const m = BATCH.exec(run.trim());
  if (!m) return null;
  return m[1].split(/\s+/).filter((word) => /^test:/.test(word));
}

const clean = (run) => run.split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#')).join('\n');
const envText = (env, row) => Object.entries(env)
  .map(([k, v]) => `${k}=${substitute(String(v), row)}`)
  .sort()
  .join(' ');

/**
 * Every command the workflow executes: [{ job, runsOn, wd, env, command }]. Steps whose `if:` is
 * decided false for a row (a matrix comparison) are left out; any other condition counts as run.
 * With `readCallee` (a `uses: ./...` path to that workflow's text), a called workflow's commands are
 * counted too, under `<caller job> / <its job>`; without it the call itself is the command.
 */
export function executedCommands(text, readCallee = null) {
  const runsOn = runsOnByJob(text);
  const workflowWd = /^defaults:\n {2}run:\n {4}working-directory:\s*(\S+)/m.exec(text)?.[1] ?? '.';
  const out = [];
  for (const job of readJobs(text)) {
    if (job.uses && readCallee && job.uses.startsWith('./')) {
      const own = workflowEnv(readCallee(job.uses));
      const inner = executedCommands(readCallee(job.uses), readCallee);
      out.push(...inner.map((c) => ({ ...c, job: `${job.id} / ${c.job}`, env: [...Object.entries(own).map(([k, v]) => `${k}=${v}`), c.env].filter(Boolean).join(' ') })));
      continue;
    }
    if (job.uses) {
      out.push({ job: job.id, runsOn: '(reusable workflow)', wd: '.', env: '', command: `workflow ${job.uses}` });
      continue;
    }
    for (const row of job.rows) {
      const where = substitute(runsOn.get(job.id) ?? '(none)', row);
      for (const step of job.steps) {
        if (!stepRuns(step.if, row)) continue;
        const env = envText({ ...job.env, ...step.env }, row);
        const wd = step.wd ? substitute(step.wd, row) : (job.defaultWd ?? workflowWd);
        if (step.run !== null) {
          const run = clean(substitute(step.run, row));
          const specs = batchSpecs(run);
          if (specs) {
            for (const spec of specs) out.push({ job: job.id, runsOn: where, wd: BATCH_SUITE, env, command: `npm run ${spec}` });
          } else {
            out.push({ job: job.id, runsOn: where, wd, env, command: run });
          }
        } else if (step.uses) {
          const inputs = Object.entries(step.with).map(([k, v]) => `${k}=${substitute(v, row)}`).sort().join(' ');
          out.push({ job: job.id, runsOn: where, wd, env, command: `uses ${step.uses} ${inputs}`.trim() });
        }
      }
    }
  }
  return out;
}

/**
 * Coverage-neutral rewrites, each one a claim the comparison states rather than hides:
 * - a Playwright `--shard=k/N` set that has every k from 1 to N is the whole suite, whatever N;
 * - `--global-timeout=<ms>` is a budget, not coverage.
 */
export function normalise(commands) {
  const shards = new Map();
  for (const c of commands) {
    const m = /--shard=(\d+)\/(\d+)/.exec(c.command);
    if (!m) continue;
    const key = `${c.runsOn}\n${c.wd}\n${c.command.replace(m[0], '--shard=K/N')}`;
    if (!shards.has(key)) shards.set(key, { total: Number(m[2]), seen: new Set() });
    shards.get(key).seen.add(Number(m[1]));
  }
  return commands.map((c) => {
    let command = c.command.replace(/--global-timeout=\d+/g, '--global-timeout=<budget>');
    const m = /--shard=(\d+)\/(\d+)/.exec(command);
    if (m) {
      const s = shards.get(`${c.runsOn}\n${c.wd}\n${c.command.replace(m[0], '--shard=K/N')}`);
      const whole = s.seen.size === s.total && [...s.seen].every((k) => k >= 1 && k <= s.total);
      if (whole) command = command.replace(m[0], '--shard=<every shard>');
    }
    return { ...c, command };
  });
}

const keyOf = (c) => `${c.runsOn}\t${c.wd}\t${c.command}`;

/**
 * Compare two inventories. `missing`: commands the old one ran and the new one does not (on that
 * runner, in that directory); `checksMissing` is the subset that runs a test or gate. `envChanged`:
 * commands both run, under a different environment somewhere.
 */
export function compareInventories(before, after) {
  const index = (list) => {
    const map = new Map();
    for (const c of normalise(list)) {
      const k = keyOf(c);
      if (!map.has(k)) map.set(k, { ...c, envs: new Set(), jobs: new Set() });
      map.get(k).envs.add(c.env);
      map.get(k).jobs.add(c.job);
    }
    return map;
  };
  const b = index(before);
  const a = index(after);
  const missing = [...b.values()].filter((c) => !a.has(keyOf(c)));
  const added = [...a.values()].filter((c) => !b.has(keyOf(c)));
  const envChanged = [...b.values()]
    .filter((c) => a.has(keyOf(c)))
    .filter((c) => [...c.envs].sort().join('|') !== [...a.get(keyOf(c)).envs].sort().join('|'))
    .map((c) => ({ ...c, before: [...c.envs], after: [...a.get(keyOf(c)).envs] }));
  return {
    before: b.size,
    after: a.size,
    missing,
    checksMissing: missing.filter((c) => CHECK.test(c.command)),
    added,
    envChanged,
  };
}
