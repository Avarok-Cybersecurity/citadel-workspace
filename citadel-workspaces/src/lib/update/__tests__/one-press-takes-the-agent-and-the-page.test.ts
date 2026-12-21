/**
 * One press (run-update.ts): the agent first, then the page, then one reload; an agent that does
 * not come back stops it with the agent's own reason, before any reload; an agent-only update
 * ends without a reload and puts itself away. The ports are fakes of the three edges (the agent,
 * the worker's reload, the clock); the fold is the real one (pwa/update-progress.ts).
 */
import { describe, expect, it } from 'vitest';
import { runUpdate, type AgentInstalled, type UpdatePorts } from '../run-update';
import { nextUpdate, updateView, UPDATE_IDLE, type UpdateEvent, type UpdateProgress } from '@/lib/pwa/update-progress';

interface Rig {
  ports: UpdatePorts;
  log: string[];
  progress: () => UpdateProgress;
  /** Settle the agent's install. */
  agent: (outcome: AgentInstalled) => Promise<void>;
  /** Run what was scheduled. */
  tick: () => void;
}

function rig(): Rig {
  let progress: UpdateProgress = UPDATE_IDLE;
  const log: string[] = [];
  let settle: ((o: AgentInstalled) => void) | null = null;
  const timers: Array<() => void> = [];
  const ports: UpdatePorts = {
    progress: (): UpdateProgress => progress,
    tell: (e: UpdateEvent): void => { progress = nextUpdate(progress, e); },
    installAgent: (version: string, from: string): Promise<AgentInstalled> => {
      log.push(`install ${from}->${version}`);
      return new Promise<AgentInstalled>((resolve) => { settle = resolve; });
    },
    takePage: (): void => { log.push('take page'); },
    after: (_ms: number, run: () => void): void => { timers.push(run); },
    doneForMs: 2000,
  };
  return {
    ports, log,
    progress: (): UpdateProgress => progress,
    agent: async (outcome: AgentInstalled): Promise<void> => { settle?.(outcome); await Promise.resolve(); await Promise.resolve(); },
    tick: (): void => { timers.splice(0).forEach((run) => run()); },
  };
}

const AGENT = { version: '0.15.33', from: '0.15.32' } as const;

describe('one press', () => {
  it('with only a newer page, takes the page', () => {
    const r: Rig = rig();
    expect(runUpdate({ page: true, agent: null }, r.ports)).toBe('started');
    expect(r.log).toEqual(['take page']);
    expect(r.progress()).toMatchObject({ kind: 'running', step: 'download' });
  });

  it('with both, installs the agent first and takes the page only once it is back', async () => {
    const r: Rig = rig();
    runUpdate({ page: true, agent: AGENT }, r.ports);
    expect(r.log).toEqual(['install 0.15.32->0.15.33']);
    expect(updateView(r.progress())).toMatchObject({ head: 'Updating Citadel Agent to 0.15.33', showSteps: true, failed: false });
    await r.agent({ ok: true });
    expect(r.log).toEqual(['install 0.15.32->0.15.33', 'take page']);
    expect(updateView(r.progress()).head).toBe('Downloading the update');
  });

  it('stops at an agent that did not come back, says why, and never reloads', async () => {
    const r: Rig = rig();
    runUpdate({ page: true, agent: AGENT }, r.ports);
    await r.agent({ ok: false, message: 'The agent did not come back as 0.15.33.' });
    expect(r.log).toEqual(['install 0.15.32->0.15.33']);
    expect(updateView(r.progress())).toMatchObject({ failed: true, why: 'The agent did not come back as 0.15.33.' });
  });

  it('with only the agent, ends without a reload, says so, and puts itself away', async () => {
    const r: Rig = rig();
    runUpdate({ page: false, agent: AGENT }, r.ports);
    expect(updateView(r.progress()).showSteps).toBe(false);
    await r.agent({ ok: true });
    expect(r.log).toEqual(['install 0.15.32->0.15.33']);
    expect(updateView(r.progress())).toMatchObject({ done: true, head: 'Citadel Agent 0.15.33 is installed' });
    r.tick();
    expect(r.progress()).toEqual(UPDATE_IDLE);
  });

  it('pressed again while under way, joins it: the agent is asked once', () => {
    const r: Rig = rig();
    runUpdate({ page: true, agent: AGENT }, r.ports);
    expect(runUpdate({ page: true, agent: AGENT }, r.ports)).toBe('joined');
    expect(r.log).toEqual(['install 0.15.32->0.15.33']);
  });

  it('pressed again after a failure, goes on with what is still to do', async () => {
    const r: Rig = rig();
    runUpdate({ page: true, agent: AGENT }, r.ports);
    await r.agent({ ok: false, message: 'no' });
    expect(runUpdate({ page: true, agent: null }, r.ports)).toBe('started');
    expect(r.log).toEqual(['install 0.15.32->0.15.33', 'take page']);
    expect(updateView(r.progress())).toMatchObject({ failed: false, why: null });
  });

  it('with nothing to take, does nothing', () => {
    const r: Rig = rig();
    expect(runUpdate({ page: false, agent: null }, r.ports)).toBe('nothing-to-do');
    expect(r.progress()).toEqual(UPDATE_IDLE);
  });
});
