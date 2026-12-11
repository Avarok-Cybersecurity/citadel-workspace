/**
 * Agent health is re-read when what it depends on announces a change, not on a timer.
 *
 * It was a 10 s interval plus a 1 s poll in waitForHealthy, both reading only
 * `canSendRequests()`. So the agent-down banner lagged a loss by up to ten seconds, a recovery
 * likewise, and every tab woke every ten seconds to learn nothing.
 *
 * The real HealthCheckService over fake signals: `canReach` is a flag the test flips and
 * announces, which is the whole contract health-signals.ts fulfils for the page (and the
 * announcing write is covered below against the real AnnouncedServiceState). Fake timers drive
 * the real page timer, so "nothing published for ten minutes" is measured.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HealthCheckService, type HealthSignals, type ServiceHealth } from '../health-monitor';
import { PAGE_WINDOW_TIMER } from '../page-timer';
import { AnnouncedServiceState } from '../websocket-service/announced-state';
import type { WorkspaceClient } from 'citadel-workspace-client-ts';

interface Rig { published: boolean[]; flip: (reachable: boolean) => void; service: HealthCheckService; listening: () => number }

function rig(initial: boolean): Rig {
  let reachable: boolean = initial;
  const listeners: Set<() => void> = new Set<() => void>();
  const signals: HealthSignals = {
    canReach: () => reachable,
    subscribe: (onChange: () => void): (() => void) => { listeners.add(onChange); return (): void => { listeners.delete(onChange); }; },
  };
  const published: boolean[] = [];
  const service: HealthCheckService = new HealthCheckService({
    signals,
    publish: (h: ServiceHealth): void => { published.push(h.isHealthy); },
    now: () => Date.now(),
    timer: PAGE_WINDOW_TIMER,
  });
  return {
    published,
    service,
    flip: (next: boolean): void => { reachable = next; for (const l of [...listeners]) l(); },
    listening: () => listeners.size,
  };
}

const TEN_MINUTES_MS: number = 600_000;

describe('agent health', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('publishes once on start, then only when something changes', async () => {
    const r: Rig = rig(true);
    r.service.startHealthChecks();
    await vi.advanceTimersByTimeAsync(TEN_MINUTES_MS);
    expect(r.published, 'no interval: ten quiet minutes publish nothing').toEqual([true]);
    r.flip(false);
    expect(r.published, 'a loss is published the moment it is announced').toEqual([true, false]);
    r.flip(true);
    expect(r.published).toEqual([true, false, true]);
  });

  it('stops listening when stopped', () => {
    const r: Rig = rig(true);
    r.service.startHealthChecks();
    r.service.stopHealthChecks();
    expect(r.listening()).toBe(0);
  });

  it('waitForHealthy resolves on the announcement, with no time passing', async () => {
    const r: Rig = rig(false);
    let healthy: boolean = false;
    void r.service.waitForHealthy(30_000).then(() => { healthy = true; });
    await vi.advanceTimersByTimeAsync(0);
    expect(healthy).toBe(false);
    r.flip(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(healthy).toBe(true);
    expect(r.listening()).toBe(0);
  });

  it('waitForHealthy still fails at its deadline when nothing changes', async () => {
    const r: Rig = rig(false);
    const waited: Promise<void> = r.service.waitForHealthy(30_000);
    const failed: Promise<void> = expect(waited).rejects.toThrow(/30000ms/);
    await vi.advanceTimersByTimeAsync(30_000);
    await failed;
    expect(r.listening()).toBe(0);
  });
});

describe('the service state health reads', () => {
  it('announces each change of client or initialised flag, and nothing else', () => {
    const state: AnnouncedServiceState = new AnnouncedServiceState();
    let heard: number = 0;
    state.subscribeToState(() => { heard += 1; });
    state.isInitialized = true;
    state.client = {} as WorkspaceClient;
    state.isInitialized = true;
    expect(heard).toBe(2);
    state.client = null;
    expect(heard).toBe(3);
  });
});
