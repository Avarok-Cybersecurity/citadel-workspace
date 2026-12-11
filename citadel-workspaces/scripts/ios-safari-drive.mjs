#!/usr/bin/env node
/**
 * Drives real Safari on an iOS simulator: opens a page, taps, types with the software keyboard up,
 * scrolls, rotates, photographs, and measures where things are. For what ios-safari-shots.mjs
 * cannot do (simctl cannot tap), above all proving the keyboard never covers what is being typed
 * into or the button that sends it.
 *
 *   node scripts/ios-safari-drive.mjs --device "iPhone 17 Pro" --plan scripts/ios-driver/chat-keyboard.plan.json \
 *     --set ORIGIN=http://127.0.0.1:5291 --out ./ios-drive
 *
 * A plan is JSON: { "steps": [ ... ] }, each step one of
 *   { "open": "<url>" }                    load it in Safari
 *   { "waitFor": "<element>" }             until it exists (says so when the page is blank)
 *   { "tap": "<element>" }  { "type": "<text>" }  { "scroll": "up" | "down" }
 *   { "keyboard": "shown" | "hide" }       require it, or dismiss it with Safari's own Done
 *   { "rotate": "portrait" | "landscape" } { "wait": <seconds> }  { "shot": "<name>" }
 *   { "list": true }                       print what the page calls its things, to write a plan from
 *   { "frames": ["<element>", ...], "name": "<name>",
 *     "clearOfKeyboard": [...], "visible": [...], "below": "<element>", "gone": [...],
 *     "sameAs": "<earlier name>" }
 * An <element> is what a person would call it: its accessibility label (aria-label, or its text),
 * a field's placeholder, or its value; a trailing * matches the start. "timeout" (seconds) and
 * "optional" apply to any step. ${NAME} in a plan is filled from --set NAME=value.
 * A frames step measures in screen points; the three checks on it fail the run (lib/ios-plan.mjs).
 *
 * The driver is a small XCUITest bundle (scripts/ios-driver), built here with xcodebuild for the
 * simulator: no signing, no account, nothing downloaded. Outside CI: it needs a Mac with Xcode.
 * Start this from a process that is not also the page's server.
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { coverLine, planProblems, runProblems } from './lib/ios-plan.mjs';
import { findDevice, forgetSafariTabs, requireReachable, useSoftwareKeyboard, withSimulator } from './lib/ios-sim.mjs';

const PROJECT = join(dirname(fileURLToPath(import.meta.url)), 'ios-driver', 'SafariDriver.xcodeproj');
const USAGE = 'usage: ios-safari-drive.mjs --device "<name>" [--runtime "iOS 18.2"] --plan <file.json> --out <dir> [--set NAME=value ...] [--derived <dir>] [--keep]';

function parse(argv) {
  const options = { device: null, runtime: null, plan: null, out: null, derived: join(tmpdir(), 'citadel-ios-driver'), keep: false, set: {} };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--keep') options.keep = true;
    else if (arg === '--set') { const pair = argv[++i] ?? ''; options.set[pair.slice(0, pair.indexOf('='))] = pair.slice(pair.indexOf('=') + 1); }
    else if (['--device', '--runtime', '--plan', '--out', '--derived'].includes(arg)) options[arg.slice(2)] = argv[++i];
    else throw new Error(`not understood: ${arg}\n${USAGE}`);
  }
  if (options.device === null || options.plan === null || options.out === null) throw new Error(USAGE);
  return options;
}

function readPlan(file, values) {
  const text = readFileSync(file, 'utf8').replace(/\$\{(\w+)\}/g, (whole, name) => {
    if (values[name] === undefined) throw new Error(`${file} uses \${${name}}: give it with --set ${name}=...`);
    return values[name];
  });
  const plan = JSON.parse(text);
  const problems = planProblems(plan);
  if (problems.length > 0) throw new Error(`${file} is not a plan that can be run:\n  ${problems.join('\n  ')}`);
  return plan;
}

function xcodebuild(action, udid, derived, env) {
  const run = spawnSync('xcodebuild', [action, '-project', PROJECT, '-scheme', 'SafariDriver', '-destination', `platform=iOS Simulator,id=${udid}`, '-derivedDataPath', derived],
    { encoding: 'utf8', env: { ...process.env, ...env }, maxBuffer: 64 * 1024 * 1024, timeout: 8 * 60 * 1000 });
  if (run.error?.code === 'ETIMEDOUT') return { ok: false, tail: `xcodebuild ${action} did not finish in 8 minutes and was stopped` };
  return { ok: run.status === 0, tail: `${run.stdout ?? ''}${run.stderr ?? ''}`.split('\n').filter((line) => /error|failed|FAILED/i.test(line)).slice(-12).join('\n') };
}

const options = parse(process.argv.slice(2));
const plan = readPlan(options.plan, options.set);
const out = resolve(options.out);
const derived = resolve(options.derived);
const device = findDevice(options.device, options.runtime ?? null);
await requireReachable(plan.steps.filter((step) => step.open !== undefined).map((step) => step.open));
mkdirSync(out, { recursive: true });
rmSync(join(out, 'result.json'), { force: true });
const planFile = join(out, 'plan.json');
writeFileSync(planFile, JSON.stringify({ out, steps: plan.steps }, null, 1));

const restoreKeyboard = useSoftwareKeyboard(device.udid);
let results = [];
try {
  await withSimulator(device, options.keep, async () => {
    const built = xcodebuild('build-for-testing', device.udid, derived, {});
    if (!built.ok) throw new Error(`the driver did not build (is Xcode's iOS simulator SDK installed?):\n${built.tail}`);
    forgetSafariTabs(device.udid);
    const ran = xcodebuild('test-without-building', device.udid, derived, { TEST_RUNNER_IOS_DRIVE_PLAN: planFile });
    try { results = JSON.parse(readFileSync(join(out, 'result.json'), 'utf8')); }
    catch { throw new Error(`the driver ran no step${ran.tail === '' ? '' : `:\n${ran.tail}`}`); }
    if (results.length < plan.steps.length && !results.some((result) => result.error)) console.error(`the driver stopped inside step ${results.length + 1}:\n${ran.tail}`);
  });
} finally {
  restoreKeyboard();
}

for (const result of results) {
  const frames = Object.entries(result.frames ?? {}).map(([name, box]) => `\n      ${name}: y ${Math.round(box.y)} to ${Math.round(box.y + box.height)}`).join('');
  const line = coverLine(result);
  const keyboard = line === null ? '' : `\n      keyboard${result.keyboard ? '' : ' bar only'} from y ${Math.round(line)} of ${Math.round(result.screen?.height ?? 0)}`;
  console.log(`  ${result.error ? 'FAILED' : 'ok    '} ${result.step}${frames}${frames === '' ? '' : keyboard || '\n      no keyboard'}`);
  for (const label of result.labels ?? []) console.log(`      ${JSON.stringify(label)}`);
}
const problems = runProblems(plan, results);
if (problems.length > 0) {
  console.error(`\n${problems.length} problem(s) on ${device.name} (${device.runtime}):\n  ${problems.join('\n  ')}\nPhotographs and result.json are in ${out}`);
  process.exit(1);
}
console.log(`\nAll ${results.length} steps passed on ${device.name} (${device.runtime}). Photographs are in ${out}`);
