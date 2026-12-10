import { describe, it, expect } from 'vitest';
import { watchForInstalledAgent, type InstalledAgentWatchConfig, type InstalledAgentWatchDeps } from '../installed-agent-watch';
import type { LoopbackProbe } from '../transport-choice';
import { FakeSignal } from '@/lib/__tests__/fake-signals';

/**
 * The branch for a browser with no loopback permission to hear (`ungated`): the backoff alone
 * paces the probes, as it did before the watch listened to anything. In front and online
 * throughout, so nothing else pauses it. Fakes for the signals: see fake-signals.ts.
 */
function ungated(): Pick<InstalledAgentWatchDeps, 'permission' | 'visible' | 'online' | 'actionOnGrant' | 'reload'> {
  return {
    permission: { kind: 'ungated' },
    visible: new FakeSignal(true),
    online: new FakeSignal(true),
    actionOnGrant: (): never => { throw new Error('an ungated browser has no grant to act on'); },
    reload: (): never => { throw new Error('an ungated watch never reloads'); },
  };
}

// Small numbers, so the sequence is easy to read; the page's own are in INSTALLED_AGENT_WATCH.
const CONFIG: InstalledAgentWatchConfig = { firstDelayMs: 10, maxDelayMs: 40, factor: 2 };

interface Pending { run: () => void; cancelled: boolean }
interface ManualClock { schedule: (run: () => void, ms: number) => () => void; delays: number[]; tick: () => Promise<void> }

/** A clock the test advances by hand: each scheduled run waits for `tick()`. */
function manualClock(): ManualClock {
  const pending: Pending[] = [];
  const delays: number[] = [];
  return {
    delays,
    schedule: (run: () => void, ms: number): (() => void) => {
      const entry: Pending = { run, cancelled: false };
      pending.push(entry);
      delays.push(ms);
      return (): void => { entry.cancelled = true; };
    },
    tick: async (): Promise<void> => {
      const next: Pending | undefined = pending.shift();
      if (next !== undefined && !next.cancelled) next.run();
      await new Promise((r) => setTimeout(r, 0));
    },
  };
}

describe('watchForInstalledAgent, where the browser has no loopback permission', () => {
  it('backs off between quiet probes, up to the ceiling', async () => {
    const clock: ManualClock = manualClock();
    watchForInstalledAgent({ ...ungated(), config: CONFIG, probe: async (): Promise<LoopbackProbe> => 'silent', schedule: clock.schedule, onFound: () => undefined });
    for (let i: number = 0; i < 4; i += 1) await clock.tick();
    expect(clock.delays).toEqual([10, 20, 40, 40, 40]);
  });

  it('reports the agent once, when it answers, and stops probing', async () => {
    const clock: ManualClock = manualClock();
    const answers: LoopbackProbe[] = ['silent', 'blocked-by-browser', 'answers'];
    let probes: number = 0;
    let found: number = 0;
    watchForInstalledAgent({ ...ungated(), config: CONFIG, probe: async (): Promise<LoopbackProbe> => answers[probes++] ?? 'answers', schedule: clock.schedule, onFound: () => { found += 1; } });
    for (let i: number = 0; i < 6; i += 1) await clock.tick();
    expect(found).toBe(1);
    expect(probes).toBe(3);
  });

  it('probes no more once stopped', async () => {
    const clock: ManualClock = manualClock();
    let probes: number = 0;
    const stop: () => void = watchForInstalledAgent({ ...ungated(), config: CONFIG, probe: async (): Promise<LoopbackProbe> => { probes += 1; return 'silent'; }, schedule: clock.schedule, onFound: () => undefined });
    await clock.tick();
    stop();
    for (let i: number = 0; i < 3; i += 1) await clock.tick();
    expect(probes).toBe(1);
  });

  it('refuses a schedule that would not back off or never wait', () => {
    const bad: InstalledAgentWatchConfig[] = [
      { firstDelayMs: 0, maxDelayMs: 40, factor: 2 },
      { firstDelayMs: 50, maxDelayMs: 40, factor: 2 },
      { firstDelayMs: 10, maxDelayMs: 40, factor: 1 },
    ];
    for (const config of bad) {
      expect(() => watchForInstalledAgent({ ...ungated(), config, probe: async (): Promise<LoopbackProbe> => 'silent', schedule: (): (() => void) => (): void => undefined, onFound: () => undefined })).toThrow(/watch/);
    }
  });
});
