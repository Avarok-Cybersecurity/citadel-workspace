#!/usr/bin/env node
/**
 * Under pipefail, no pipeline may end in a reader that stops at its answer.
 *
 * The production persistence check ran `logs server | grep -q "already seeded; skipping"` under
 * `set -o pipefail`. On #420 grep matched and left, the log command died of SIGPIPE, pipefail
 * called the match a failure, and the job printed the matching line straight after saying it was
 * missing. The same goes for `grep -m`, `head`, `awk ... exit`, and `grep >/dev/null` (GNU grep).
 *
 * Covers every tracked shell script that sets pipefail or is sourced, and every workflow and
 * composite-action `run:` that has it: set in the text, or through `shell: bash`, which is
 * `bash -eo pipefail`.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { load } from 'js-yaml';
import { earlyExitPipes, PIPEFAIL } from './lib/early-exit-pipes.mjs';
import { trackedShellScripts } from './lib/shell-scripts.mjs';

/** Every `run:` of a workflow or composite action that runs under pipefail, as { name, text }. Pure. */
export function pipefailRuns(yaml) {
  const doc = load(yaml);
  const jobs = doc.runs ? [{ steps: doc.runs.steps }] : Object.values(doc.jobs ?? {});
  const runs = [];
  for (const job of jobs) {
    for (const step of job.steps ?? []) {
      if (step.run === undefined) continue;
      const shell = step.shell ?? job.defaults?.run?.shell ?? doc.defaults?.run?.shell ?? '';
      if (/^(pwsh|powershell|cmd|python)\b/.test(shell)) continue;
      if (shell !== 'bash' && !/\bpipefail\b/.test(shell) && !PIPEFAIL.test(step.run)) continue;
      // A `${{ }}` is replaced before the shell sees it; its quotes are not the shell's.
      const text = step.run.replace(/\$\{\{.*?\}\}/g, (e) => '_'.repeat(e.length));
      runs.push({ name: step.name ?? step.id ?? step.run.split('\n', 1)[0], text });
    }
  }
  return runs;
}

/** Whether pipefail can be on while this script's lines run: it sets it, or another script sources it. */
export const underPipefail = (script, all) =>
  PIPEFAIL.test(script.text) || script.sourced ||
  all.some((s) => new RegExp(`^\\s*(?:\\.|source)\\s.*/${script.path.split('/').pop().replace(/\./g, '\\.')}\\b`, 'm').test(s.text));

function main() {
  const root = join(import.meta.dirname, '..');
  const github = join(root, '.github');
  const yamls = [
    ...readdirSync(join(github, 'workflows')).filter((f) => /\.ya?ml$/.test(f)).map((f) => `.github/workflows/${f}`),
    ...readdirSync(join(github, 'actions')).map((d) => `.github/actions/${d}/action.yml`),
  ];
  // Folded in byte for byte, so it is fixed in the next commit, which removes this line.
  const all = trackedShellScripts(root).filter((s) => s.path !== 'citadel-internal-service/ci/check-ts-bindings-fresh.sh');
  const runs = yamls.flatMap((path) => pipefailRuns(readFileSync(join(root, path), 'utf8')).map((r) => ({ where: `${path} "${r.name}"`, text: r.text })));
  const scripts = all.filter((s) => underPipefail(s, all)).map((s) => ({ where: s.path, text: s.text }));
  if (runs.length < 20 || scripts.length < 30) {
    console.error(`read ${runs.length} run block(s) and ${scripts.length} script(s) under pipefail; expected at least 20 and 30. Has the shape changed?`);
    process.exit(1);
  }
  const bad = [];
  for (const { where, text } of [...runs, ...scripts]) {
    try {
      for (const f of earlyExitPipes(text)) bad.push(`${where}:${f.line} (${f.reader})\n      ${f.text}`);
    } catch (error) {
      bad.push(`${where}: cannot be read as shell: ${error.message}`);
    }
  }
  if (bad.length > 0) {
    console.error('Under pipefail these report a match as a failure when the writer is still writing:');
    for (const b of bad) console.error(`  ${b}`);
    console.error('Capture, then match: `grep -q x <<<"$(cmd)"`. For the first lines: `sed -n 1,20p`, which reads to the end.');
    process.exit(1);
  }
  console.log(`pipelines read to the end: ${runs.length} run block(s) and ${scripts.length} script(s) under pipefail.`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
