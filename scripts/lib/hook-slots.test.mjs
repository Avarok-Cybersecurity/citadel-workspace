/**
 * Hooks of different worktrees share the machine, over real processes and a lock directory of the
 * test's own: ordinary checks beside each other, up to the slots there are, and what needs the
 * machine alone never beside another holder of `hook.lock` -- an older checkout's whole hook included.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { appendFileSync, existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { acquire } from './hook-lock.mjs';
import { aloneBecause, slotLocks, slotsFor } from './hook-slots.mjs';
import { runInTurns } from './hook-turns.mjs';

const GB = 1024 ** 3;
const TURNS = fileURLToPath(new URL('./hook-turns.mjs', import.meta.url));
const TWO_SLOTS = { cores: 10, memoryBytes: 40 * GB };
const light = { name: 'light', cmd: 'node', args: ['scripts/check-x.mjs'] };
const build = { name: 'build', cmd: 'npm', args: ['run', 'build'], buildsDist: true };

test('slots come from cores and memory, whichever is scarcer, and never fewer than one', () => {
  assert.deepEqual(slotsFor({ cores: 16, memoryBytes: 64 * GB }), { slots: 3, workers: 8 });
  assert.deepEqual(slotsFor(TWO_SLOTS), { slots: 2, workers: 5 });
  assert.deepEqual(slotsFor({ cores: 16, memoryBytes: 16 * GB }), { slots: 1, workers: 16 });
  assert.throws(() => slotsFor({ cores: 0, memoryBytes: GB }), /machine/);
});

test('builds, browsers, cargo compiles and whole suites run alone; everything else shares', () => {
  for (const check of [build, { cmd: 'cargo', args: ['+1.99.0', 'clippy', '--locked'] }, { cmd: 'cargo', args: ['test'] }, { cmd: 'npx', args: ['vitest', 'run'] },
    { cmd: 'node', args: ['x.mjs'], serial: true }, { cmd: 'npm', args: ['run', 'check:a11y'], relevance: { browser: true } }]) assert.ok(aloneBecause(check), JSON.stringify(check));
  for (const check of [light, { cmd: 'npx', args: ['eslint', 'a.ts'] }, { cmd: 'cargo', args: ['fmt', '--check'] }, { cmd: 'npm', args: ['run', 'check:spec-copy'], relevance: { browser: false } }]) assert.equal(aloneBecause(check), null);
});

test('the exclusive lock is the one every hook has always taken, and no slot is it', () => {
  const { locks, queue } = slotLocks('/c/hook.lock', 2);
  assert.deepEqual([...locks, queue], ['/c/hook.slot-1.lock', '/c/hook.slot-2.lock', '/c/hook.slots.queue']);
});

const until = async (ok, what) => {
  for (const end = Date.now() + 60_000; Date.now() < end; await new Promise((r) => setTimeout(r, 20))) if (ok()) return;
  throw new Error(`timed out waiting until ${what}`);
};
const scratch = () => mkdtempSync(join(tmpdir(), 'slots-'));
const quiet = () => {};

/** Another worktree's hook, a process of its own, whose check runs until `stop` exists. */
function hook(base, name, check) {
  const code = `
    import { appendFileSync, existsSync } from 'node:fs';
    import { runInTurns } from ${JSON.stringify(TURNS)};
    const log = (line) => appendFileSync(${JSON.stringify(join(base, 'log'))}, line + '\\n');
    const say = (line) => appendFileSync(${JSON.stringify(join(base, `said-${name}`))}, line + '\\n');
    await runInTurns({ lock: ${JSON.stringify(join(base, 'hook.lock'))}, what: 'x', tier: 't', root: '/', honour: null, checks: [${JSON.stringify(check)}],
      machine: ${JSON.stringify(TWO_SLOTS)}, say, run: async () => {
        log('start ${name}');
        while (!existsSync(${JSON.stringify(join(base, `stop-${name}`))})) await new Promise((r) => setTimeout(r, 20));
        log('end ${name}');
        return [];
      } });`;
  const child = spawn(process.execPath, ['--input-type=module', '-e', code], { stdio: ['ignore', 'ignore', 'inherit'] });
  const said = join(base, `said-${name}`);
  return { waits: () => existsSync(said) && readFileSync(said, 'utf8').includes('hook lock: waiting'), exited: new Promise((r) => child.on('exit', r)), kill: () => child.kill(), stop: () => appendFileSync(join(base, `stop-${name}`), '') };
}
const log = (base) => (existsSync(join(base, 'log')) ? readFileSync(join(base, 'log'), 'utf8').trim().split('\n') : []);

test('as many hooks as slots run at once, and the next waits for one to end', async () => {
  const base = scratch();
  const hooks = [];
  try {
    for (const name of ['one', 'two']) hooks.push(hook(base, name, light));
    await until(() => log(base).length === 2, 'both run at once');
    hooks.push(hook(base, 'three', light));
    await until(() => hooks[2].waits(), 'the third is in line');
    assert.equal(log(base).includes('start three'), false);
    hooks[0].stop();
    await until(() => log(base).includes('start three'), 'the third takes the freed slot');
    assert.ok(log(base).indexOf('end one') < log(base).indexOf('start three'));
    assert.equal(log(base).includes('end two'), false);
    hooks.forEach((h) => h.stop());
    await Promise.all(hooks.map((h) => h.exited));
  } finally { hooks.forEach((h) => h.kill()); rmSync(base, { recursive: true, force: true }); }
});

test('while an older hook holds the lock, ordinary checks run and a build waits', async () => {
  const base = scratch();
  const lock = join(base, 'hook.lock');
  const hooks = [];
  // What a hook from before the slots does for its whole run.
  const old = await acquire({ lock, what: 'an older hook', say: quiet, waitMs: 20, deadline: Date.now() + 5000, honour: null });
  try {
    hooks.push(hook(base, 'build', build), hook(base, 'page', light));
    await until(() => log(base).includes('start page'), 'the page hook runs beside it');
    await until(() => hooks[0].waits(), 'the build is in the old line');
    assert.equal(log(base).includes('start build'), false);
    appendFileSync(join(base, 'log'), 'the older hook ends\n');
    old();
    await until(() => log(base).includes('start build'), 'the build has its turn');
    assert.ok(log(base).indexOf('the older hook ends') < log(base).indexOf('start build'));
    // And the other way round: an older hook waits for the build.
    assert.equal(await acquire({ lock, what: 'an older hook', say: quiet, waitMs: 20, deadline: Date.now() + 300, honour: null }), null);
    hooks.forEach((h) => h.stop());
    await Promise.all(hooks.map((h) => h.exited));
  } finally { old(); hooks.forEach((h) => h.kill()); rmSync(base, { recursive: true, force: true }); }
});

test('a hook gives its slot back before it waits for the machine, and reports every failure', async () => {
  const base = scratch();
  try {
    const held = [];
    const failed = await runInTurns({ lock: join(base, 'hook.lock'), what: 'x', tier: 't', root: '/', honour: null, checks: [build, light], machine: TWO_SLOTS, say: quiet,
      run: async ([check]) => { held.push([check.name, existsSync(join(base, 'hook.slot-1.lock')), existsSync(join(base, 'hook.lock'))]); return [check.name]; } });
    assert.deepEqual(held, [['light', true, false], ['build', false, true]]);
    assert.deepEqual(failed, ['light', 'build']);
    assert.equal(readFileSync(join(base, 'hook-times.tsv'), 'utf8').trim().split('\n').length, 2);
  } finally { rmSync(base, { recursive: true, force: true }); }
});
