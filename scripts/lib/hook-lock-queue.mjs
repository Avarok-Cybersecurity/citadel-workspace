/**
 * The line in front of a hook lock (hook-lock.mjs), and whether a process is the one it says: the reads
 * and writes. Whose turn it is and whether a ticket is live are hook-lock-rules.mjs's to say.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { queueTurn, ticketLive, ticketName } from './hook-lock-rules.mjs';

/** The start time of a running process as the OS reports it; null when no such process; '' where ps cannot say. */
export function processStart(pid) {
  try {
    process.kill(pid, 0);
  } catch (error) {
    if (error.code === 'ESRCH') return null;
    // EPERM: it exists and belongs to someone else.
  }
  try {
    return execFileSync('ps', ['-o', 'lstart=', '-p', String(pid)], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch (error) {
    // ps exits 1 for a PID that is gone between the two reads; anything else (no ps) cannot say.
    return error.status === 1 ? null : '';
  }
}

/** Files this waiter's ticket, written whole (a temporary name, then rename), named by arrival. */
export function fileTicket(queue, token) {
  mkdirSync(queue, { recursive: true });
  const name = ticketName(Date.now(), token);
  const temporary = join(queue, `.${name}.tmp`);
  writeFileSync(temporary, JSON.stringify({ pid: process.pid, start: processStart(process.pid) ?? '' }));
  renameSync(temporary, join(queue, name));
  return join(queue, name);
}

function readTicket(path) {
  try {
    const t = JSON.parse(readFileSync(path, 'utf8'));
    return Number.isInteger(t.pid) && typeof t.start === 'string' ? t : null;
  } catch {
    return null;
  }
}

/** How many live waiters are ahead of `mine` (0: its turn); clears the tickets of waiters that are gone. */
export function waitersAhead(queue, mine) {
  const names = readdirSync(queue).filter((n) => n.endsWith('.json') && !n.startsWith('.'));
  const tickets = names.map((name) => {
    const t = readTicket(join(queue, name));
    return { name, live: ticketLive(t, t === null ? null : processStart(t.pid)) };
  });
  const { first, dead } = queueTurn(tickets);
  for (const name of dead) rmSync(join(queue, name), { force: true });
  if (first === basename(mine)) return 0;
  return tickets.filter((t) => t.live && t.name < basename(mine)).length;
}
