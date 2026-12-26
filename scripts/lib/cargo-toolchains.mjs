/**
 * Installs the Rust toolchains this repository pins, one at a time, before cargo is run side by side.
 *
 * `cargo` is rustup's proxy: on a machine without the toolchain a directory pins, the first command
 * there installs it. rustup takes no lock while it does, so two commands at once each unpack the same
 * toolchain over the other's files ("could not rename 'component' file") and both fail.
 *
 * Within a process, cargoFor() installs what its directories pin and only then hands out the cargo that
 * may be fanned out. Between hooks, installInTurn() does it for every pin under one machine-wide lock,
 * before the hook takes a slot, so no check of any slot is the first to ask for a toolchain.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';
import { acquire } from './hook-lock.mjs';
import { runAny } from './side-by-side.mjs';

const FILE = 'rust-toolchain.toml';

/**
 * What the nearest rust-toolchain.toml asks for, or '' for the machine's default. The whole file, not the
 * channel alone: rustup also installs the components and targets a second file adds to the same channel.
 */
export function pinOf(root, dir) {
  const top = resolve(root);
  for (let at = resolve(top, dir); at === top || at.startsWith(top + sep); at = dirname(at)) {
    const file = join(at, FILE);
    if (existsSync(file)) return readFileSync(file, 'utf8').split('\n').map((l) => l.replace(/#.*/, '').trim()).filter(Boolean).join('\n');
  }
  return '';
}

/** Installs each distinct pin of `dirs`, one after another. @returns {Promise<Set<string>>} the pins */
export async function installToolchains(root, dirs, env) {
  const pins = new Map(dirs.map((dir) => [pinOf(root, dir), dir]));
  for (const [pin, dir] of pins) {
    const { status, stderr } = await runAny('cargo', ['--version'], { cwd: resolve(root, dir), env });
    if (status !== 0) throw new Error(`the Rust toolchain ${dir} uses is not installed, and installing it failed (${pin.replaceAll('\n', ' ') || 'the default'}):\n${stderr.trim()}`);
  }
  return new Set(pins.keys());
}

/** cargo for a gate that runs several at once in `dirs` (relative to `root`), whose toolchains are installed first. */
export async function cargoFor(root, dirs, env) {
  const ready = await installToolchains(root, dirs, env);
  return (dir, args) => {
    if (!ready.has(pinOf(root, dir))) throw new Error(`cargoFor: ${dir} was not named, so its toolchain may not be installed`);
    return runAny('cargo', args, { cwd: resolve(root, dir), env });
  };
}

/** The root, and every directory with a pin of its own. */
export const toolchainDirs = (root) => ['.', ...execFileSync('git', ['ls-files', '-z', '--', FILE, `*/${FILE}`], { cwd: root, encoding: 'utf8' })
  .split('\0').filter(Boolean).map((file) => dirname(file))];

/** installToolchains, never beside another hook's: `lock` is one for the machine. */
export async function installInTurn({ root, dirs, env, lock, say }) {
  const release = await acquire({ lock, what: `installing Rust toolchains for ${root}`, say, waitMs: 200, deadline: Infinity, honour: null });
  try {
    await installToolchains(root, dirs, env);
  } finally {
    release();
  }
}
