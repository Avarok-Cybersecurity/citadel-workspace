/**
 * A process an end-to-end script starts and ends itself: in its own group, so ending it ends
 * whatever it started too (npx and the vite under it), and only it, by its own pid.
 */
import { spawn } from 'node:child_process';

/** Starts `cmd`, resolving once a line of its output matches `ready`; rejects if it exits first. */
export function spawned(cmd, args, ready, env = process.env, withinMs = 60_000) {
  const proc = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'], env, detached: true });
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${cmd} was not ready in ${withinMs} ms`)), withinMs);
    const look = (d) => { if (ready.test(String(d))) { clearTimeout(timer); resolve(proc); } };
    proc.stdout.on('data', look);
    proc.stderr.on('data', look);
    proc.on('exit', (code) => { clearTimeout(timer); reject(new Error(`${cmd} exited (${code})`)); });
  });
}

/** Ends what `spawned` started: its process group, by the pid it was given. */
export function ended(proc) {
  if (!proc || proc.exitCode !== null) return;
  proc.removeAllListeners('exit');
  process.kill(-proc.pid);
}
