/**
 * The installed-agent watch listens for what the browser announces instead of probing blind.
 *
 * Seen live: every probe while the loopback prompt was up, or after the person denied it, timed
 * out and logged "WebSocket is closed before the connection is established", once a minute for
 * as long as the tab stayed open. Probing cannot succeed in those states, and the browser says
 * when they end.
 *
 * Fake timers drive the real page timer (page-timer.ts), so "nothing for ten minutes" is measured,
 * not assumed. The signals are fakes (fake-signals.ts says why); the probe is a counter whose
 * answer the test releases, because what it would dial is the subject of loopback-probe.test.ts.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { watchForInstalledAgent, type InstalledAgentWatchConfig, type InstalledAgentWatchDeps } from '../installed-agent-watch';
import type { LoopbackProbe } from '../transport-choice';
import type { LoopbackGrantAction } from '@/lib/loopback-permission';
import { PAGE_WINDOW_TIMER } from '@/lib/page-timer';
import { FakePermission, FakeSignal } from '@/lib/__tests__/fake-signals';

// Test schedule (PCND): seconds, so ten minutes holds many would-be probes; the page's is INSTALLED_AGENT_WATCH.
const CONFIG: InstalledAgentWatchConfig = { firstDelayMs: 1_000, maxDelayMs: 8_000, factor: 2 };
const TEN_MINUTES_MS: number = 600_000;

interface Rig {
  probes: number;
  reloads: number;
  found: number;
  /** Settle the probe in flight with this answer. */
  answer: (result: LoopbackProbe) => Promise<void>;
  permission: FakePermission;
  visible: FakeSignal;
  online: FakeSignal;
  stop: () => void;
}

function start(initial: PermissionState, grant: LoopbackGrantAction = 'probe', autoAnswer: LoopbackProbe | null = 'silent'): Rig {
  const pending: Array<(r: LoopbackProbe) => void> = [];
  const rig: Rig = {
    probes: 0, reloads: 0, found: 0,
    answer: async (result: LoopbackProbe): Promise<void> => { pending.shift()?.(result); await vi.advanceTimersByTimeAsync(0); },
    permission: new FakePermission(initial),
    visible: new FakeSignal(true),
    online: new FakeSignal(true),
    stop: () => undefined,
  };
  const deps: InstalledAgentWatchDeps = {
    config: CONFIG,
    probe: (): Promise<LoopbackProbe> => {
      rig.probes += 1;
      return autoAnswer !== null ? Promise.resolve(autoAnswer) : new Promise<LoopbackProbe>((r) => { pending.push(r); });
    },
    schedule: PAGE_WINDOW_TIMER,
    onFound: () => { rig.found += 1; },
    permission: rig.permission,
    visible: rig.visible,
    online: rig.online,
    actionOnGrant: () => grant,
    reload: () => { rig.reloads += 1; },
  };
  rig.stop = watchForInstalledAgent(deps);
  return rig;
}

describe('the installed-agent watch, listening', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('while the browser is still asking, starts no probe beyond the one already out', async () => {
    const rig: Rig = start('granted', 'probe', null);
    await vi.advanceTimersByTimeAsync(CONFIG.firstDelayMs);
    expect(rig.probes).toBe(1);
    rig.permission.become('prompt');
    await rig.answer('silent');
    await vi.advanceTimersByTimeAsync(TEN_MINUTES_MS);
    expect(rig.probes, 'the outstanding probe, and no other').toBe(1);
  });

  it('starting while the browser is asking, probes not at all until it is answered', async () => {
    const rig: Rig = start('prompt');
    await vi.advanceTimersByTimeAsync(TEN_MINUTES_MS);
    expect(rig.probes).toBe(0);
  });

  it('pauses while denied, and probes the moment access is granted, then backs off again', async () => {
    const rig: Rig = start('denied');
    await vi.advanceTimersByTimeAsync(TEN_MINUTES_MS);
    expect(rig.probes).toBe(0);
    rig.permission.become('granted');
    await vi.advanceTimersByTimeAsync(0);
    expect(rig.probes, 'at once, with no wait').toBe(1);
    await vi.advanceTimersByTimeAsync(CONFIG.firstDelayMs * CONFIG.factor);
    expect(rig.probes, 'the backoff resumes').toBe(2);
  });

  it('reloads on a grant when a dial waited on the prompt, and probes no more', async () => {
    const rig: Rig = start('prompt', 'reload');
    rig.permission.become('granted');
    await vi.advanceTimersByTimeAsync(TEN_MINUTES_MS);
    expect(rig.reloads).toBe(1);
    expect(rig.probes).toBe(0);
  });

  it('pauses while hidden, and probes at once when the page is in front again', async () => {
    const rig: Rig = start('granted');
    rig.visible.set(false);
    await vi.advanceTimersByTimeAsync(TEN_MINUTES_MS);
    expect(rig.probes).toBe(0);
    rig.visible.set(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(rig.probes).toBe(1);
  });

  it('pauses while offline, and probes at once when the network returns', async () => {
    const rig: Rig = start('granted');
    rig.online.set(false);
    await vi.advanceTimersByTimeAsync(TEN_MINUTES_MS);
    expect(rig.probes).toBe(0);
    rig.online.set(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(rig.probes).toBe(1);
  });

  it('reports an agent that answers once, and stops listening', async () => {
    const rig: Rig = start('granted', 'probe', 'answers');
    await vi.advanceTimersByTimeAsync(TEN_MINUTES_MS);
    expect(rig.found).toBe(1);
    expect(rig.probes).toBe(1);
    expect(rig.visible.listening + rig.online.listening).toBe(0);
  });

  it('stopped, ignores every signal', async () => {
    const rig: Rig = start('denied');
    rig.stop();
    rig.permission.become('granted');
    rig.visible.set(true);
    rig.online.set(true);
    await vi.advanceTimersByTimeAsync(TEN_MINUTES_MS);
    expect(rig.probes).toBe(0);
  });
});
