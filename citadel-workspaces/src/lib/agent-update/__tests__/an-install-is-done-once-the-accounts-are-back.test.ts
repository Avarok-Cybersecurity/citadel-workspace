/**
 * The agent's install, as the update's one press awaits it (install-through-restart.ts): done
 * only once the restart has ended AND the browser has handed the accounts back, so the page is
 * never reloaded, nor "installed" said, over a hand-back half made. A restart that failed hands
 * nothing back. On an injected clock and a recorded agent; the restart controller is the real one.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { installThroughRestart } from '../install-through-restart';
import { restartPhase, type AgentNow, type RestartPorts } from '../restart-controller';
import { RESTART_DEADLINE_MS } from '../restart-flow';
import type { AgentInstalled } from '@/lib/update/run-update';

interface Rig {
  ports: RestartPorts;
  /** The agent reports what it runs. */
  agentIs: (version: string) => void;
  /** The deadline passes. */
  deadline: () => void;
}

function rig(): Rig {
  let now: AgentNow = { current: '0.15.32', lastError: null };
  const watchers: Array<(n: AgentNow) => void> = [];
  const timers: Array<() => void> = [];
  const ports: RestartPorts = {
    now: (): number => 0,
    after: (ms: number, run: () => void): (() => void) => { if (ms === RESTART_DEADLINE_MS) timers.push(run); return (): void => undefined; },
    // An agent that replaces itself never answers `UpdateApply`.
    ask: () => new Promise(() => undefined),
    onReconnect: (): (() => void) => (): void => undefined,
    watchAgent: (run: (n: AgentNow) => void): (() => void) => { watchers.push(run); return (): void => undefined; },
    agentNow: (): AgentNow => now,
  };
  return {
    ports,
    agentIs: (version: string): void => { now = { ...now, current: version }; watchers.forEach((w) => w(now)); },
    deadline: (): void => timers.forEach((t) => t()),
  };
}

const turn = (): Promise<void> => new Promise<void>((resolve) => { setTimeout(resolve, 0); });

beforeEach(() => { restartPhase.set({ kind: 'idle' }); });

describe('the agent\'s install', () => {
  it('is done only once the accounts are back with the agent', async () => {
    const r: Rig = rig();
    let back: (() => void) | null = null;
    let asked: number = 0;
    const done: AgentInstalled[] = [];
    void installThroughRestart(r.ports, (): Promise<void> => { asked += 1; return new Promise<void>((resolve) => { back = resolve; }); })('0.15.33', '0.15.32').then((o) => done.push(o));
    await turn();
    expect(asked).toBe(0);
    r.agentIs('0.15.33');
    await turn();
    expect(asked).toBe(1);
    expect(done).toEqual([]);
    (back as (() => void) | null)?.();
    await turn();
    expect(done).toEqual([{ ok: true }]);
  });

  it('is done all the same when the accounts could not be handed back: the agent is updated', async () => {
    const r: Rig = rig();
    const done: AgentInstalled[] = [];
    void installThroughRestart(r.ports, (): Promise<void> => Promise.reject(new Error('refused')))('0.15.33', '0.15.32').then((o) => done.push(o));
    r.agentIs('0.15.33');
    await turn();
    expect(done).toEqual([{ ok: true }]);
  });

  it('that failed hands nothing back, and says why', async () => {
    const r: Rig = rig();
    let asked: number = 0;
    const done: AgentInstalled[] = [];
    void installThroughRestart(r.ports, async (): Promise<void> => { asked += 1; })('0.15.33', '0.15.32').then((o) => done.push(o));
    r.deadline();
    await turn();
    expect(asked).toBe(0);
    expect(done).toHaveLength(1);
    expect(done[0]).toMatchObject({ ok: false });
    expect(done[0].ok === false && done[0].message).toMatch(/did not come back as 0\.15\.33/);
  });
});
