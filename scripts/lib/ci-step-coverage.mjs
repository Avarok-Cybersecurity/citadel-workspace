/**
 * The CI steps that run a check yet yield no gate preflight derives (lib/ci-gates.mjs). Pure.
 *
 * "Runs a check" is read off the step's commands: a linter, a type checker, a test runner, an npm
 * script, or a script named check-* / test-*. A build is a prerequisite, not a check.
 */
import { gateChains } from './ci-gates.mjs';
import { readJobs, stepRuns, substitute } from './workflow-steps.mjs';

const CHECKISH = /\b(eslint|tsc|vitest|playwright\s+test|node\s+--test|npm\s+test|npm\s+run\s+(?!build\b)[\w:-]+|scripts\/(check|test)-[\w-]+\.(mjs|sh))/;

/** @param {string} text a workflow @returns {Map<string, string>} step name -> its last command line */
export function underivedChecks(text) {
  const out = new Map();
  for (const job of readJobs(text)) {
    for (const row of job.rows) {
      for (const step of job.steps) {
        if (step.run === null || !stepRuns(step.if, row)) continue;
        const run = substitute(step.run, row);
        const lines = run.split('\n').filter((l) => l.trim() && !/^\s*#/.test(l));
        if (!CHECKISH.test(lines.join('\n'))) continue;
        let chains;
        try {
          chains = gateChains(run);
        } catch {
          chains = [];
        }
        if (chains.length === 0) out.set(step.name ?? run.trim(), lines[lines.length - 1].trim());
      }
    }
  }
  return out;
}
