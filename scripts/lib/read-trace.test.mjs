/**
 * A traced pass covers what the gate read, by every route, over real repositories and real processes:
 * each row is a gate that reads one way. Changing what it read must run it again; changing a file it
 * did not read must not. A route that stopped being heard would leave its row's gate stamped, which
 * is the false green this file exists to catch.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs, { appendFileSync, chmodSync, cpSync, rmSync, symlinkSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { runChecks } from './preflight-run.mjs';
import { planStamps, recordPasses } from './preflight-stamp-io.mjs';
import { STAMP_MAX_AGE_MS } from './preflight-stamp.mjs';
import { pruneTraced } from './read-trace.mjs';
import { NOT_READS, READS } from './read-trace-fs.mjs';
import { ENV, fixture, put, sh } from './preflight-stamp-fixture.mjs';

const env = { ...ENV, PATH: `${dirname(process.execPath)}:${ENV.PATH}` };
const gateIn = (root, extra = {}) => ({ name: 'gate', cmd: 'node', args: ['scripts/gate.mjs'], cwd: root, env: {}, tiers: new Set(['parent']), script: 'scripts/gate.mjs', ...extra });

/** A checkout whose gate is `source`, with files for it to read. */
function checkout(source) {
  const f = fixture();
  put(join(f.root, 'scripts', 'gate.mjs'), source);
  for (const name of ['a', 'b']) put(join(f.root, 'data', `${name}.txt`), name);
  put(join(f.root, 'other', 'c.txt'), 'c');
  put(join(f.root, 'scripts', 'extra.mjs'), 'export const x = 1;\n');
  sh(f.root, 'add', '.');
  sh(f.root, 'commit', '-qm', 'gate');
  return f;
}
const plan = (f, root = f.root, e = env, check = gateIn(root)) =>
  planStamps({ root, checks: [check], tier: 'pre-commit', env: e, dir: join(f.base, 'stamps'), now: Date.now() });

/** Runs the gate traced and records its pass; returns why its reads are not known, or null. */
async function pass(f, check = gateIn(f.root)) {
  const { plan: [{ key }], world } = plan(f, f.root, env, check);
  const passes = [];
  let anything = null;
  const failed = await runChecks([check], (c, ms, reads, why) => { anything = why; passes.push({ key, name: c.name, ms, check: c, reads }); }, f.root);
  assert.deepEqual(failed, []);
  recordPasses({ root: f.root, env, dir: join(f.base, 'stamps'), world, hook: 'pre-commit', passes, now: Date.now() });
  assert.equal(plan(f, f.root, env, check).plan[0].decision.run, false, 'it must start stamped, or the controls prove nothing');
  return anything;
}
const runsAgain = (f) => plan(f).plan[0].decision.run;

const FS = "import fs from 'node:fs'; import { readFileSync, readdirSync, existsSync, statSync } from 'node:fs'; import { execFileSync, execSync, spawn, spawnSync, fork } from 'node:child_process';\n";
const edit = (path) => (root) => appendFileSync(join(root, path), 'x');
const add = (path) => (root) => put(join(root, path), 'new');
const remove = (path) => (root) => rmSync(join(root, path));
const ROUTES = [
  ['readFileSync by name', "readFileSync('data/a.txt');", edit('data/a.txt')],
  ['fs.promises', "await fs.promises.readFile('data/a.txt');", edit('data/a.txt')],
  ['node:fs/promises', "await (await import('node:fs/promises')).readFile('data/a.txt');", edit('data/a.txt')],
  ['a callback read', "fs.readFile('data/a.txt', () => {});", edit('data/a.txt')],
  ['a descriptor', "fs.readSync(fs.openSync('data/a.txt'), Buffer.alloc(1));", edit('data/a.txt')],
  ['a stream', "for await (const _ of fs.createReadStream('data/a.txt'));", edit('data/a.txt')],
  ['a URL', "readFileSync(new URL('../data/a.txt', import.meta.url));", edit('data/a.txt')],
  ['a copy out of the tree', "fs.cpSync('data', process.env.TMPDIR ?? '/tmp', { recursive: true, filter: () => false });", edit('data/b.txt')],
  ['a size', "statSync('data/a.txt').size;", edit('data/a.txt')],
  ['a size asked for with a callback', "fs.stat('data/a.txt', (e, s) => s.size);", edit('data/a.txt')],
  ['a listing', "readdirSync('data');", add('data/z.txt')],
  ['a listing of a tree', "readdirSync('.', { recursive: true });", add('data/deep/z.txt')],
  ['a file that is absent', "existsSync('data/z.txt');", add('data/z.txt')],
  ['a file that is there', "existsSync('data/a.txt');", remove('data/a.txt')],
  ['a module it imports', "await import('./extra.mjs');", edit('scripts/extra.mjs')],
  ['the package.json its modules resolve under', '', (root) => put(join(root, 'package.json'), '{"name":"parent","type":"commonjs","devDependencies":{"playwright":"*"}}')],
  ['its own source', '', edit('scripts/gate.mjs')],
  ['a node child', "execFileSync('node', ['-e', \"fs.readFileSync('data/a.txt')\"]);", edit('data/a.txt')],
  ['a node child of a shell', "execSync('node scripts/extra.mjs && node scripts/extra.mjs');", edit('scripts/extra.mjs')],
  ['a node child with its own environment', "spawnSync('node', ['scripts/extra.mjs'], { env: { PATH: process.env.PATH } });", edit('data/a.txt')],
  ['node --check', "spawnSync(process.execPath, ['--check', 'scripts/extra.mjs']);", edit('scripts/extra.mjs')],
  ['a worker', "const { Worker } = await import('node:worker_threads'); await new Promise((r) => new Worker(\"require('fs').readFileSync('data/a.txt')\", { eval: true }).on('exit', r));", edit('data/a.txt')],
  ['git ls-files', "execFileSync('git', ['ls-files', 'data']);", add('data/z.txt')],
  ['git ls-files, once a file is added', "execFileSync('git', ['ls-files', 'data']);", (root) => { sh(root, 'rm', '-q', '--cached', 'data/a.txt'); }],
  ['git grep', "execFileSync('git', ['grep', '-n', 'a', '--', '*.txt']);", edit('other/c.txt')],
  ['find', "execFileSync('find', ['data', '-name', '*.txt']);", add('data/deep/z.txt')],
  ['when a file was written', "statSync('data/a.txt').mtimeMs;", edit('data/a.txt')],
  ['a program not known here', "spawnSync('cat', ['data/a.txt']);", edit('data/a.txt')],
  ['a shell command', "execSync('cat data/a.txt | wc -l');", edit('data/a.txt')],
  ['a program started and not waited for', "spawn('cat', ['data/a.txt']);", edit('data/a.txt')],
];
for (const [route, source, change] of ROUTES) {
  test(`negative control: what a gate read by ${route} runs it again`, async () => {
    const f = checkout(FS + source);
    try {
      await pass(f);
      change(f.root);
      assert.equal(runsAgain(f), true);
    } finally { f.done(); }
  });
}

test('a change to what a gate did not read leaves its pass, in this checkout and in another at another path', async () => {
  const f = checkout(`${FS}readFileSync('data/a.txt'); readdirSync('data'); execFileSync('git', ['ls-files', 'data']); execFileSync('git', ['grep', 'a', '--', 'data/*.txt']);`);
  try {
    assert.equal(await pass(f), null);
    edit('other/c.txt')(f.root);
    add('other/new.txt')(f.root);
    assert.equal(runsAgain(f), false);
    const second = join(f.base, 'second');
    cpSync(f.root, second, { recursive: true });
    assert.equal(plan(f, second).plan[0].decision.run, false, 'another worktree with the same inputs');
    edit('data/a.txt')(second);
    assert.equal(plan(f, second).plan[0].decision.run, true, 'and not once its inputs differ');
  } finally { f.done(); }
});

test('a read through a link is a read of what the link leads to', async () => {
  const f = checkout(`${FS}readFileSync('node_modules/linked/a.txt');`);
  try {
    symlinkSync('../data', join(f.root, 'node_modules', 'linked'));
    await pass(f);
    edit('data/a.txt')(f.root);
    assert.equal(runsAgain(f), true);
  } finally { f.done(); }
});

test('an ignored file a gate read is an input too', async () => {
  const f = checkout(`${FS}readFileSync('node_modules.txt');`);
  try {
    put(join(f.root, '.gitignore'), 'node_modules\nnode_modules.txt\n');
    put(join(f.root, 'node_modules.txt'), '1');
    await pass(f);
    edit('node_modules.txt')(f.root);
    edit('other/c.txt')(f.root);
    assert.equal(runsAgain(f), true);
  } finally { f.done(); }
});

test('a gate that was killed, or left a process behind, is keyed on the whole tree', async () => {
  const f = checkout(`${FS}const c = spawn('node', ['-e', 'console.log(1); setInterval(() => {}, 1000)'], { stdio: ['ignore', 'pipe', 'ignore'] }); await new Promise((r) => c.stdout.once('data', r)); c.kill('SIGKILL'); await new Promise((r) => c.on('exit', r));`);
  try {
    assert.match(await pass(f) ?? '', /killed/);
    edit('other/c.txt')(f.root);
    assert.equal(runsAgain(f), true);
  } finally { f.done(); }
});

test('the environment, the toolchain and the command are inputs; PATH and compiler tuning are not', async () => {
  const f = checkout(FS);
  try {
    await pass(f);
    edit('other/c.txt')(f.root);
    const under = (extra, check = gateIn(f.root)) => plan(f, f.root, { ...env, ...extra }, check).plan[0].decision.run;
    assert.equal(under({}), false);
    assert.equal(under({ PATH: `/nowhere:${env.PATH}`, CARGO_BUILD_JOBS: '4', CARGO_INCREMENTAL: '0' }), false);
    assert.equal(under({ CI: '1' }), true);
    assert.equal(under({ RUSTFLAGS: '-g' }), true);
    assert.equal(under({}, gateIn(f.root, { args: ['scripts/gate.mjs', '--check'] })), true);
    put(join(f.root, 'node_modules', 'playwright', 'package.json'), '{"version":"9.9.9"}');
    assert.equal(under({}), true);
  } finally { f.done(); }
});

test('a pass older than any lookup would use is cleared, with its list of reads; a fresh one is kept', async () => {
  const f = checkout(FS);
  try {
    await pass(f);
    const traced = join(f.base, 'stamps', 'traced');
    const stored = () => fs.readdirSync(traced).flatMap((d) => fs.readdirSync(join(traced, d))).length;
    pruneTraced(join(f.base, 'stamps'), Date.now());
    assert.equal(stored(), 2);
    pruneTraced(join(f.base, 'stamps'), Date.now() + STAMP_MAX_AGE_MS + 60_000);
    assert.equal(stored(), 0);
  } finally { f.done(); }
});

test('a gate that finds another git on PATH runs again', async () => {
  const f = checkout(`${FS}execFileSync('git', ['--version']);execFileSync('git', ['ls-files']);`);
  try {
    await pass(f);
    edit('other/c.txt')(f.root);
    const bin = join(f.base, 'bin');
    put(join(bin, 'git'), '#!/bin/sh\nexec /usr/bin/git "$@"\n');
    chmodSync(join(bin, 'git'), 0o755);
    assert.equal(plan(f, f.root, { ...env, PATH: `${bin}:${env.PATH}` }).plan[0].decision.run, true);
  } finally { f.done(); }
});

test('every function of node:fs is known to read, and how, or known not to', () => {
  const reads = Object.values(READS).flat();
  const known = new Set([...reads, ...NOT_READS]);
  const names = [...Object.keys(fs), ...Object.keys(fs.promises)].filter((n) => typeof (fs[n] ?? fs.promises[n]) === 'function');
  assert.ok(names.length > 90);
  assert.deepEqual(names.filter((n) => !known.has(n) && !known.has(n.replace(/Sync$/, ''))), []);
  assert.deepEqual(reads.filter((n) => NOT_READS.includes(n)), []);
});
