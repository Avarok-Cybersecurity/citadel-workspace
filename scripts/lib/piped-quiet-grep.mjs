/**
 * `cmd | grep -q` under `pipefail` is a coin toss. grep -q exits at its first match, `cmd` is
 * killed by SIGPIPE if it is still writing, and pipefail reports the pipeline as failed (141):
 * a match read as no match. Production Docker Build's persistence step failed this way on a
 * CSS-only PR (run 47710287007): the server's "already seeded; skipping" line was in the window,
 * and `if ! logs | grep -q` said it was not. Four scripts had been fixed by hand, one at a time.
 * The safe form greps a captured string: `grep -q PATTERN <<<"$(cmd)"`. Pure.
 */

/** A pipe (not `||`) into a quiet grep: `| grep -q`, `| grep -Eqx`, `| grep -E -q`, `| grep --quiet`. */
export const PIPED_QUIET_GREP = /(?<!\|)\|\s*grep(\s+-[A-Za-z]+)*?\s+(-[A-Za-z]*q[A-Za-z]*|--quiet|--silent)(\s|$)/;

/** The lines of `text` (numbered from `firstLine`) that pipe into a quiet grep, comments skipped. */
export function quietGrepLines(text, firstLine = 1) {
  return text.split('\n').flatMap((line, i) =>
    !/^\s*#/.test(line) && PIPED_QUIET_GREP.test(line) ? [{ line: firstLine + i, text: line.trim() }]
      : []);
}

/** A bash script runs under pipefail when it says so (a sourced library is judged by the word). */
export function shellRunsPipefail(text) {
  const bash = /^#!.*\bbash\b/.test(text) || /^#\s*shellcheck\s+shell=bash/m.test(text);
  return bash && /\bpipefail\b/.test(text);
}

/** A workflow or composite-action step runs under pipefail when it sets it, or its shell is `bash` (-eo pipefail). */
export function stepRunsPipefail(run, shell) {
  return /\bpipefail\b/.test(run) || shell === 'bash';
}

/**
 * Every `run:` of a parsed workflow or composite action, with its effective shell.
 * @returns {{ where: string, run: string, shell: string | undefined }[]}
 */
export function runSteps(doc) {
  const out = [];
  const top = doc?.defaults?.run?.shell;
  for (const [id, job] of Object.entries(doc?.jobs ?? {})) {
    for (const [i, step] of (job.steps ?? []).entries()) {
      if (typeof step.run === 'string') out.push({ where: `${id} / ${step.name ?? `step ${i + 1}`}`, run: step.run, shell: step.shell ?? job.defaults?.run?.shell ?? top });
    }
  }
  for (const [i, step] of (doc?.runs?.steps ?? []).entries()) {
    if (typeof step.run === 'string') out.push({ where: step.name ?? `step ${i + 1}`, run: step.run, shell: step.shell });
  }
  return out;
}
