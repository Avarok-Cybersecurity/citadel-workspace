#!/usr/bin/env node
/**
 * The parent's cheap gates over a stack a parent PR has not pinned yet (stack-check.yml): every
 * failure, never the first. Run in a tree scripts/stack-check-tree.sh has moved onto the SDK,
 * ILM and agent commits asked for.
 *
 *   node scripts/stack-check.mjs gates                       every node gate and every static,
 *                                                            browser-free npm gate validate.yml runs
 *   node scripts/stack-check.mjs builds --agent-base <sha>   the vendored codec rebuilt, and the
 *                                                            agent's persisted formats judged
 *                                                            against <sha>
 *   node scripts/stack-check.mjs <part> --rebase             the part's vendored builds, written
 *                                                            for the stack as it stands
 *   node scripts/stack-check.mjs <part> --print              the list, run nothing
 *
 * A vendored build's --check (`node scripts/build-*.mjs --check`: the codec, the app fixtures, the
 * first-party apps) compares against bytes built on some other machine, and the same source
 * builds other bytes on another host (the committed codec is the Mac's; a Linux runner's
 * differs). So the stack check writes them with --rebase on the PINNED stack first, on its own
 * runner, which stack-check-tree.sh then commits. After the move the codec is rebuilt in write
 * mode: a build that fails is a failure; bytes that differ are a note, not a failure, because the
 * parent's own codec --check fails the bump PR until it regenerates them.
 *
 * The gates are validate.yml's, derived as preflight derives them (lib/preflight-derived.mjs), so
 * a gate added there is run here with no edit (the app fixtures' --check is one). Left out, by
 * rule rather than by name: the heavy gates (builds of the whole UI), the ones that drive a
 * browser, and the cargo fmt/clippy/test jobs; preflight's NEEDS_MORE_THAN_A_CHECKOUT is already
 * left out of the derivation. By name, with why, only NOT_HERE below; both print as skipped.
 */
import { execFileSync } from 'node:child_process';
import { appendFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { derivedHookChecks } from './lib/preflight-derived.mjs';
import { printFailures, runChecks } from './lib/preflight-run.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const AGENT = join(ROOT, 'citadel-internal-service');
const [part] = process.argv.slice(2);
const flag = (name) => {
  const at = process.argv.indexOf(name);
  return at < 0 ? null : (process.argv[at + 1] ?? '');
};
const check = (name, cmd, args, cwd) => ({ name, cmd, args, cwd, env: {} });
const REBASE = process.argv.includes('--rebase');
// Named, not matched: only these write when --check is dropped and build host-dependent bytes from
// the stack. Others differ (build-cdoc-engine.mjs takes a citadel-docs commit, and its --check
// already rebuilds that commit on Linux), so a new builder is judged by its plain --check.
const HOST_BUILT = new Set(['scripts/build-workspace-codec.mjs', 'scripts/build-app-fixtures.mjs', 'scripts/build-first-party-apps.mjs']);
const rebuilds = (c) => c.cmd === 'node' && HOST_BUILT.has(c.args[0]) && c.args.includes('--check');
const writer = (c) => ({ ...c, name: `${c.name}, written for the pinned stack`, args: c.args.filter((a) => a !== '--check') });
const CODEC = check('the vendored workspace codec', 'node', ['scripts/build-workspace-codec.mjs', '--check'], ROOT);
const CODEC_NOTE = 'the pin bump must run build-workspace-codec.mjs';

const skippedHere = [];
const NOT_HERE = new Map([
  ['scripts/agent-release-state.mjs', "asked by builds in report mode: the PR that moves the pin makes the bump"],
  ['scripts/build-cdoc-engine.mjs', 'builds the citadel-docs commit the UI vendors, which no SDK, ILM or agent commit moves'],
  // validate runs it only when `runner.os == 'macOS'`; the derivation keeps that step (right for
  // preflight on a Mac), and these jobs are Linux: a repository_dispatch may not reach the Mac pool.
  ['scripts/test-macos-agent-updater.sh', 'needs swiftc and AppKit; validate runs it on the Mac pool, release-agent.yml on the notarised app'],
]);

function gates() {
  const { checks } = derivedHookChecks(ROOT);
  const cheap = checks.filter((c) => c.kind !== 'heavy' && (c.cmd === 'node' || !c.relevance?.browser));
  skippedHere.push(...cheap.filter((c) => NOT_HERE.has(c.key)).map((c) => `${c.name} … skipped here (${NOT_HERE.get(c.key)})`));
  return cheap.filter((c) => !NOT_HERE.has(c.key));
}

function builds() {
  if (REBASE) return [CODEC];
  const base = flag('--agent-base');
  if (!/^[0-9a-f]{40}$/.test(base ?? '')) {
    console.error(`stack-check: builds needs --agent-base <the agent commit the parent pins now>, not '${base ?? ''}'.`);
    process.exit(2);
  }
  return [
    { ...writer(CODEC), name: 'the vendored workspace codec builds on the moved stack' },
    check(`persisted formats are append-only since the pinned agent ${base.slice(0, 12)}`, 'python3',
      ['ci/check-persisted-enums-are-append-only.py', '--base', base], AGENT),
  ];
}

const PARTS = { gates, builds };
if (!PARTS[part]) {
  console.error(`stack-check: name a part, one of ${Object.keys(PARTS).join(', ')}; got '${part ?? ''}'.`);
  process.exit(2);
}
const checks = REBASE ? PARTS[part]().filter(rebuilds).map(writer) : PARTS[part]();
if (process.argv.includes('--print')) {
  writeFileSync(1, `${checks.map((c) => `${c.name}\t${c.cmd} ${c.args.join(' ')}`).join('\n')}\n`);
  process.exit(0);
}

const started = Date.now();
console.log(`stack-check ${part}${REBASE ? ' --rebase' : ''}: ${checks.length} checks`);
if (!REBASE) for (const line of skippedHere) console.log(`  ${line}`);
// The writers one at a time: run together, two of them installed the same rustup toolchain at
// once and one lost the race for its download. (After them, the toolchains are all there.)
const failed = [];
for (const batch of REBASE ? checks.map((c) => [c]) : [checks]) failed.push(...await runChecks(batch));
const took = `${((Date.now() - started) / 1000).toFixed(0)} s`;
if (process.env.GITHUB_STEP_SUMMARY) {
  const label = `${part}${REBASE ? ' --rebase' : ''}`;
  const lines = failed.length === 0
    ? [`### ${label}: all ${checks.length} passed (${took})`]
    : [`### ${label}: ${failed.length} of ${checks.length} failed (${took})`, ...failed.map((f) => `- ${f.name}`)];
  appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${lines.join('\n')}\n\n`);
}
if (part === 'builds' && !REBASE) {
  // The tree is committed after the move, so whatever the codec build rewrote is its new bytes.
  const changed = execFileSync('git', ['-C', ROOT, 'status', '--porcelain', '--untracked-files=no', '--ignore-submodules'], { encoding: 'utf8' }).trim();
  if (changed) {
    console.log(`${CODEC_NOTE}; this stack changes:\n${changed}`);
    console.log(`::warning title=stack-check builds::${CODEC_NOTE}`);
    if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `notes=${CODEC_NOTE}\n`);
  }
}
if (failed.length > 0) {
  printFailures(failed, checks.length);
  for (const f of failed) console.log(`::error title=stack-check ${part}::${f.name}`);
  process.exit(1);
}
console.log(`\nstack-check ${part}: all ${checks.length} passed in ${took}.`);
