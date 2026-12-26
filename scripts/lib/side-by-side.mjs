/** Runs commands a few at a time: a gate that starts one per lockfile spent its time waiting for each. */
import { spawn } from 'node:child_process';
import { availableParallelism } from 'node:os';

/** Beside other hooks and builds, so half the cores. */
export const AT_ONCE = Math.max(1, Math.ceil(availableParallelism() / 2));

/** @template T, R @param {T[]} items @param {(item: T) => Promise<R>} each @param {number} limit @returns {Promise<R[]>} in the order of `items` */
export async function sideBySide(items, each, limit) {
  if (!Number.isInteger(limit) || limit < 1) throw new Error('sideBySide: limit must be a positive number');
  const results = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const at = next++;
      results[at] = await each(items[at]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

/** spawnSync's answer, without holding the process. A command that cannot start rejects. @returns {Promise<{ status: number|null, stdout: string, stderr: string }>} */
export function runAny(command, args, options) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { ...options, stdio: ['ignore', 'pipe', 'pipe'] });
    const out = [];
    const err = [];
    child.stdout.on('data', (d) => out.push(d));
    child.stderr.on('data', (d) => err.push(d));
    child.on('error', reject);
    child.on('close', (status) => resolve({ status, stdout: Buffer.concat(out).toString('utf8'), stderr: Buffer.concat(err).toString('utf8') }));
  });
}

/** runAny, but not cargo: several at once would each install a toolchain that is missing (cargo-toolchains.mjs). */
export function run(command, args, options) {
  if (command === 'cargo') throw new Error('run: take cargo from cargoFor (lib/cargo-toolchains.mjs), which installs its toolchains first');
  return runAny(command, args, options);
}
