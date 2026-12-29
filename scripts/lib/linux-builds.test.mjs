// The byte comparisons only Linux can make: no other system makes one, or passes for having
// made one, and no run of CI can go without the codec's.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { codecNotice, movedSources } from './codec-source.mjs';
import { ALL_GROUPS, GROUPS } from './fast-tier-plan.mjs';
import { CODEC, ENGINE, buildsTheCommittedBytes, comparedInCi, otherHost } from './linux-builds.mjs';
import { derivedChecks } from './preflight-plan.mjs';
import { PATH_OWNED } from './path-owned-suites.mjs';

const ROOT = join(import.meta.dirname, '..', '..');
const WORKFLOW = readFileSync(join(ROOT, '.github/workflows/validate.yml'), 'utf8');
const COMMAND = { [ENGINE.job]: 'node scripts/build-cdoc-engine.mjs --check', [CODEC.job]: 'node scripts/build-workspace-codec.mjs --check' };

/** A job's lines, without its comments. */
function jobText(workflow, id) {
  const from = workflow.split(`\n  ${id}:\n`)[1];
  assert.ok(from, `validate.yml has no job ${id}`);
  return from.split(/\n {2}[a-z0-9-]+:\n/)[0].split('\n').filter((l) => !l.trim().startsWith('#')).join('\n');
}

/** Why a run of CI could pass without the comparison; empty when none could. */
function waysAround(workflow, { job }) {
  const text = jobText(workflow, job);
  const [header, steps] = text.split('\n    steps:\n');
  const ways = [];
  if (!/^ {4}runs-on: ubuntu-24\.04$/m.test(header)) ways.push('it is not always on hosted Linux');
  if (/^ {4}if:/m.test(header)) ways.push('the job has a condition');
  if (/continue-on-error/.test(text)) ways.push('a failure can be ignored');
  if (!new RegExp(`^ {6}- ${job}$`, 'm').test(jobText(workflow, 'all-green'))) ways.push('"Validation passed" does not need it');
  const step = steps.split(/\n(?= {6}- )/).find((s) => s.includes(`run: ${COMMAND[job]}\n`) || s.endsWith(`run: ${COMMAND[job]}`));
  if (step === undefined) ways.push('no step makes the comparison');
  else if (!/if: \$\{\{ !cancelled\(\) && steps\.codec-tools\.outcome == 'success' \}\}/.test(step)) ways.push('its step has another condition');
  return ways;
}

test('no run of CI can go without the codec comparison', () => {
  assert.deepEqual(waysAround(WORKFLOW, CODEC), []);
  assert.equal(ALL_GROUPS.some((g) => GROUPS[g].includes(CODEC.job)), false, 'the fast tier may skip it');
  assert.equal(Object.hasOwn(PATH_OWNED, CODEC.job), false, 'the path plan may skip it');
});

test('NEGATIVE: each way around it is seen', () => {
  const job = jobText(WORKFLOW, CODEC.job);
  const changed = (from, to) => {
    const raw = WORKFLOW.split(`\n  ${CODEC.job}:\n`);
    assert.ok(raw[1].includes(from), from);
    return waysAround(`${raw[0]}\n  ${CODEC.job}:\n${raw[1].replace(from, to)}`, CODEC);
  };
  assert.ok(job.includes(COMMAND[CODEC.job]));
  assert.deepEqual(changed('    runs-on: ubuntu-24.04', '    runs-on: [self-hosted, macOS]'), ['it is not always on hosted Linux']);
  assert.deepEqual(changed('    runs-on:', "    if: github.event_name == 'push'\n    runs-on:"), ['the job has a condition']);
  assert.deepEqual(changed(`        run: ${COMMAND[CODEC.job]}`, `        continue-on-error: true\n        run: ${COMMAND[CODEC.job]}`), ['a failure can be ignored']);
  assert.deepEqual(changed(`run: ${COMMAND[CODEC.job]}`, 'run: echo ok'), ['no step makes the comparison']);
  assert.deepEqual(changed("!cancelled() && steps.codec-tools.outcome == 'success'", 'false'), ['its step has another condition']);
  assert.deepEqual(waysAround(WORKFLOW.replace(`      - ${CODEC.job}\n`, ''), CODEC), ['"Validation passed" does not need it']);
});

test('the engine is compared on hosted Linux too', () => {
  const job = jobText(WORKFLOW, ENGINE.job);
  assert.match(job, /^ {4}runs-on: ubuntu-24\.04$/m);
  assert.ok(job.includes(`run: ${COMMAND[ENGINE.job]}`));
});

test('only Linux x86_64 builds the committed bytes', () => {
  assert.equal(buildsTheCommittedBytes({ platform: 'linux', arch: 'x64' }), true);
  for (const host of [{ platform: 'darwin', arch: 'arm64' }, { platform: 'linux', arch: 'arm64' }, { platform: 'win32', arch: 'x64' }]) {
    assert.equal(buildsTheCommittedBytes(host), false);
    assert.match(otherHost(CODEC, host), new RegExp(`^the committed codec is the Linux x86_64 build, and ${host.platform} ${host.arch} .*'${CODEC.artifact}' artifact of validate's ${CODEC.job} job`));
  }
});

test('a comparison asked for on another system fails, it does not pass', { skip: buildsTheCommittedBytes(process) && 'this system makes it' }, () => {
  for (const command of Object.values(COMMAND)) {
    const [node, ...args] = command.split(' ');
    const r = spawnSync(node, args, { cwd: ROOT, encoding: 'utf8' });
    assert.equal(r.status, 1, command);
    assert.match(r.stderr, /is the Linux x86_64 build/);
  }
});

test('preflight names each comparison once, on one line, with the job that makes it', () => {
  const { skipped, checks } = derivedChecks(ROOT);
  for (const [build, script] of [[ENGINE, 'cdoc engine'], [CODEC, 'workspace codec']]) {
    const lines = skipped.filter(([name]) => name.includes(script));
    assert.equal(lines.length, 1, script);
    const reason = typeof lines[0][1] === 'function' ? lines[0][1](ROOT) : lines[0][1];
    assert.ok(reason.startsWith(comparedInCi(build)) && reason.includes(build.job) && !reason.includes('\n'), reason);
  }
  assert.equal(checks.some((c) => c.name.includes('workspace codec')), false);
});

test('the notice says whether the codec\'s sources moved since it was built', () => {
  const built = { a: '1', b: '2' };
  assert.deepEqual(movedSources(built, { a: '1', b: '2' }), []);
  assert.deepEqual(movedSources(built, { a: '9', c: '3' }), ['a', 'b', 'c']);
  assert.match(codecNotice(built, built), /its source stamp matches this checkout$/);
  assert.match(codecNotice(built, { a: '9', b: '2' }), /; a changed since it was built, so commit that job's 'workspace-codec-vendored' artifact$/);
  assert.match(codecNotice(built, { a: '9', b: '8' }), /; a and 1 more changed/);
});
