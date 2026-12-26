/**
 * Runs preflight's checks: the `node` gates and eslint concurrently, everything else in order.
 *
 * Only `node scripts/*.mjs`, `node --test` and eslint run in parallel. They read the tree and print;
 * the builds, `npm` scripts, tsc, vitest and cargo write output directories or share a
 * target lock, and `npm run build && npm run check:bundle` has to stay in that order.
 */
import { spawn } from 'node:child_process';
import { availableParallelism } from 'node:os';

// SKIP_WASM_BUILD keeps the cargo gates from rebuilding the WASM client and overwriting the
// tracked artifacts under it (citadel-workspace-internal-service's build script runs wasm-pack).
const BASE_ENV = { SKIP_WASM_BUILD: '1' };

// The repo locators git hands a hook (lib/preflight-stamp.mjs says why): never inherited by a gate.
// The hook's own git reads happen before this, in-process.
import { REPO_LOCATORS } from './preflight-stamp.mjs';
import { startTrace } from './read-trace.mjs';

export { REPO_LOCATORS };
const inherited = Object.fromEntries(Object.entries(process.env).filter(([key]) => !REPO_LOCATORS.includes(key)));

function runOne({ cmd, args, cwd, env }, tracing) {
  return new Promise((resolve) => {
    const started = Date.now();
    let output = '';
    let child;
    try {
      child = spawn(cmd, args, { cwd, env: { ...inherited, ...env, ...BASE_ENV, ...tracing }, stdio: ['ignore', 'pipe', 'pipe'] });
    } catch (error) {
      resolve({ ok: false, ms: 0, output: `${error.message}\n(the command could not be started; nothing ran)` });
      return;
    }
    child.stdout.on('data', (d) => { output += d; });
    child.stderr.on('data', (d) => { output += d; });
    // `error` is the case where the command never STARTED -- a missing binary, an unreadable
    // cwd. Reporting only the (empty) output printed a failure header over an empty block.
    child.on('error', (error) => resolve({ ok: false, ms: Date.now() - started, output: `${error.message}\n(the command could not be started; nothing ran)` }));
    child.on('close', (code) => resolve({ ok: code === 0, ms: Date.now() - started, output: output.trim() }));
  });
}

/** Runs a check; with `root`, traced: `reads` is then what it read of that checkout (read-trace.mjs). */
async function runTraced(check, root) {
  if (root === null) return runOne(check, {});
  const trace = startTrace(root, { ...inherited, ...check.env });
  const result = await runOne(check, trace.env);
  return { ...result, ...trace.finish() };
}

/** Whether a check may share the node pool; anything else waits for it, and runs one at a time. */
export const parallelSafe = (check) => (check.cmd === 'node' && check.serial !== true) || lints(check);
/** eslint without a cache only reads; one of the UI took a minute of every push after everything else was done. */
const lints = ({ cmd, args }) => cmd === 'npx' && args.find((a) => !a.startsWith('--')) === 'eslint' && !args.some((a) => /^--(cache|fix)/.test(a));
const seconds = (ms) => `${(ms / 1000).toFixed(1)}s`;

/**
 * Runs `checks`; returns the failures. Prints one line per check as it finishes.
 * `onPass(check, ms, reads, anything)` hears each pass, and `anything` when its reads are not known.
 * @param {string|null} root the checkout whose reads are traced, or null to trace nothing
 * @param {number} workers how many of the pool run at once
 */
export async function runChecks(checks, onPass = null, root = null, workers = availableParallelism()) {
  const failed = [];
  const report = (check, result) => {
    console.log(`  ${check.name} … ${result.ok ? 'ok' : 'FAILED'} (${seconds(result.ms)})`);
    if (!result.ok) failed.push({ name: check.name, output: result.output });
    else if (onPass) onPass(check, result.ms, result.reads ?? null, result.anything ?? null);
  };
  const pool = checks.filter(parallelSafe);
  const serial = checks.filter((c) => !parallelSafe(c));
  let next = 0;
  const worker = async () => {
    while (next < pool.length) {
      const check = pool[next++];
      report(check, await runTraced(check, root));
    }
  };
  await Promise.all(Array.from({ length: Math.min(workers, pool.length) }, worker));
  for (const check of serial) report(check, await runTraced(check, root));
  return failed;
}

export function printFailures(failed, total) {
  for (const { name, output } of failed) console.error(`\n─── ${name} ───\n${output.split('\n').slice(-40).join('\n')}`);
  console.error(`\n${failed.length} of ${total} checks failed.`);
}
