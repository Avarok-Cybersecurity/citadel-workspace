import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { cargoFor, installInTurn, pinOf } from './cargo-toolchains.mjs';
import { run, runAny, sideBySide } from './side-by-side.mjs';

/** rustup's proxy as far as this matters: a pin not installed yet is installed by whoever asks, and a second one meanwhile breaks. */
const FAKE = `#!${process.execPath}
const { existsSync, mkdirSync, readFileSync, writeFileSync, appendFileSync, rmdirSync } = require('node:fs');
const { join, dirname } = require('node:path');
const { createHash } = require('node:crypto');
let at = process.cwd();
while (!existsSync(join(at, 'rust-toolchain.toml')) && dirname(at) !== at) at = dirname(at);
const file = join(at, 'rust-toolchain.toml');
const pin = existsSync(file) ? readFileSync(file, 'utf8') : '';
const home = process.env.FAKE_RUSTUP;
const mark = join(home, createHash('sha256').update(pin).digest('hex'));
if (existsSync(mark)) process.exit(0);
const channel = /channel = "(.*)"/.exec(pin)?.[1] ?? 'default';
const busy = join(home, 'installing-' + channel);
try { mkdirSync(busy); } catch { appendFileSync(join(home, 'overlaps'), channel + '\\n'); console.error("could not rename 'component' file"); process.exit(1); }
appendFileSync(join(home, 'installs'), channel + '\\n');
const finish = () => { writeFileSync(mark, ''); rmdirSync(busy); };
if (!process.env.FAKE_INSTALL_UNTIL_MET) setTimeout(finish, 150);
else { const look = setInterval(() => { if (existsSync(join(home, 'overlaps'))) { clearInterval(look); finish(); } }, 20); }
`;
const PINS = { a: 'channel = "1.99.0"', b: 'channel = "1.99.0"', c: 'channel = "1.99.0"\ncomponents = ["clippy"]', d: 'channel = "1.100.0"' };

function machine() {
  const base = mkdtempSync(join(tmpdir(), 'toolchains-'));
  const put = (path, text) => { mkdirSync(dirname(join(base, path)), { recursive: true }); writeFileSync(join(base, path), text); };
  put('bin/cargo', FAKE);
  chmodSync(join(base, 'bin/cargo'), 0o755);
  for (const [dir, pin] of Object.entries(PINS)) put(`repo/${dir}/rust-toolchain.toml`, `[toolchain]\n${pin}\n`);
  put('repo/a/inner/x', '');
  mkdirSync(join(base, 'rustup'));
  const lines = (name) => (existsSync(join(base, 'rustup', name)) ? readFileSync(join(base, 'rustup', name), 'utf8').trim().split('\n') : []);
  return { base, root: join(base, 'repo'), env: { ...process.env, PATH: `${join(base, 'bin')}${delimiter}${process.env.PATH}`, FAKE_RUSTUP: join(base, 'rustup') },
    overlaps: () => lines('overlaps'), installs: () => lines('installs'), done: () => rmSync(base, { recursive: true, force: true }) };
}
const DIRS = ['a', 'a/inner', 'b', 'c', 'd', '.'];

test('control: cargo fanned out with nothing installed meets itself installing', async () => {
  const m = machine();
  try {
    // The one installing goes on until the other has met it: for a set time, a busy machine started them too far apart.
    const env = { ...m.env, FAKE_INSTALL_UNTIL_MET: '1' };
    await sideBySide(['a', 'b'], (dir) => runAny('cargo', ['tree'], { cwd: join(m.root, dir), env }), 2);
    assert.deepEqual(m.overlaps(), ['1.99.0']);
  } finally { m.done(); }
});

test('cargoFor installs each pin once, one at a time, before anything is fanned out', async () => {
  const m = machine();
  try {
    const cargo = await cargoFor(m.root, DIRS, m.env);
    const results = await sideBySide([...DIRS, ...DIRS], (dir) => cargo(dir, ['tree']), 12);
    assert.deepEqual(m.overlaps(), []);
    assert.ok(results.every(({ status }) => status === 0));
    // Same channel, other components: rustup changes that toolchain again, so it is a pin of its own.
    assert.deepEqual(m.installs().sort(), ['1.100.0', '1.99.0', '1.99.0', 'default']);
  } finally { m.done(); }
});

test('a directory cargoFor was not told of is refused, and so is cargo without it', async () => {
  const m = machine();
  try {
    const cargo = await cargoFor(m.root, ['a'], m.env);
    assert.throws(() => cargo('d', ['tree']), /was not named/);
    assert.throws(() => run('cargo', ['tree'], { cwd: m.root, env: m.env }), /cargoFor/);
  } finally { m.done(); }
});

test('an install that fails is said, with its toolchain', async () => {
  const m = machine();
  try {
    mkdirSync(join(m.base, 'rustup/installing-1.100.0'));
    await assert.rejects(cargoFor(m.root, ['d'], m.env), /1\.100\.0[^]*could not rename/);
  } finally { m.done(); }
});

/** Several hooks' processes installing at once; `body` is what each does. */
const hooks = (m, body) => Promise.all(Array.from({ length: 4 }, () => new Promise((done, fail) => {
  const child = spawn(process.execPath, ['--input-type=module', '-e', `import { installInTurn, installToolchains } from ${JSON.stringify(new URL('./cargo-toolchains.mjs', import.meta.url).href)};
    const root = ${JSON.stringify(m.root)}; const dirs = ${JSON.stringify(DIRS)}; const lock = ${JSON.stringify(join(m.base, 'locks/toolchains.lock'))};\n${body}`], { env: m.env, stdio: 'ignore' });
  child.on('error', fail);
  child.on('close', done);
})));

test('hooks of different slots never install at once; without the lock they do', async () => {
  const locked = machine();
  const bare = machine();
  try {
    assert.deepEqual(await hooks(locked, 'await installInTurn({ root, dirs, env: process.env, lock, say() {} });'), [0, 0, 0, 0]);
    assert.deepEqual(locked.overlaps(), []);
    assert.equal(locked.installs().length, 4);
    await hooks(bare, 'await installToolchains(root, dirs, process.env);');
    assert.notDeepEqual(bare.overlaps(), []);
  } finally { locked.done(); bare.done(); }
});

test('installInTurn lets go of the lock when an install fails', async () => {
  const m = machine();
  try {
    mkdirSync(join(m.base, 'rustup/installing-1.100.0'));
    const lock = join(m.base, 'locks/toolchains.lock');
    await assert.rejects(installInTurn({ root: m.root, dirs: ['d'], env: m.env, lock, say() {} }), /not installed/);
    assert.equal(existsSync(lock), false);
  } finally { m.done(); }
});

test('the nearest file above a directory is its pin, comments aside; none is the default', () => {
  const m = machine();
  try {
    writeFileSync(join(m.root, 'b/rust-toolchain.toml'), `# why\n[toolchain]\n${PINS.b} # note\n`);
    assert.equal(pinOf(m.root, 'a/inner'), pinOf(m.root, 'b'));
    assert.equal(pinOf(m.root, '.'), '');
  } finally { m.done(); }
});
