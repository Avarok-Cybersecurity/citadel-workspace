/**
 * How much memory the computer of this stack's agent has, read there and not through the agent: the
 * kernel's own files in its container. A spec that holds the page's figure against the machine the
 * spec runs on compares two computers, since docker-compose.yml limits the agent's container.
 */
import { execSync } from 'child_process';
import { composeCommand, composeTarget } from './compose-guard.js';
import { composeDir, getWorkspaceRoot } from './service-helpers.js';

const READ_IT: string = 'exec -T internal-service cat /proc/meminfo /sys/fs/cgroup/memory.max';

/** @param said /proc/meminfo, and after it the container's memory.max: bytes, or `max` for no limit */
export function memoryOfComputer(said: string): number {
  const held: RegExpMatchArray | null = /^MemTotal:\s+(\d+) kB$/m.exec(said);
  if (held === null) throw new Error(`no MemTotal in what the agent's container said: ${said}`);
  const limit: RegExpMatchArray | null = /^(\d+|max)$/m.exec(said);
  if (limit === null) throw new Error(`no memory limit in what the agent's container said: ${said}`);
  const machine: number = Number(held[1]) * 1024;
  return limit[1] === 'max' ? machine : Math.min(machine, Number(limit[1]));
}

export function memoryOfTheAgentsComputer(): number {
  return memoryOfComputer(execSync(composeCommand(composeTarget(process.env, composeDir()), READ_IT), { timeout: 60_000, cwd: getWorkspaceRoot() }).toString());
}
