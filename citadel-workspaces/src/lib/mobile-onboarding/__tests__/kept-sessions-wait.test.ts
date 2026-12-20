/**
 * The bounded waits on the browser's kept sessions going back to the installed agent, over a
 * hand-run clock and promises the test settles.
 */
import { describe, expect, it } from 'vitest';
import type { Clock } from '../installed-agent-writer';
import type { KeptSessionsBack } from '../kept-sessions-back';
import { RESTART_POLL_MS, untilSessionsReturned, withinBound } from '../kept-sessions-wait';

const BACK: KeptSessionsBack = { kind: 'given-back', given: [], settled: { held: [], signedOut: [], late: [] } };

/** A clock whose sleeps end only when the test advances it. */
type HandClock = Clock & { advance(ms: number): Promise<void> };
type Owed = { promise: Promise<KeptSessionsBack>; resolve(b: KeptSessionsBack): void };

function handClock(): HandClock {
  let now: number = 0;
  const sleepers: { until: number; wake: () => void }[] = [];
  const settle = (): Promise<void> => new Promise<void>((r) => { setTimeout(r, 0); });
  return {
    now: (): number => now,
    sleep: (ms: number): Promise<void> => new Promise<void>((wake: () => void): void => { sleepers.push({ until: now + ms, wake }); }),
    advance: async (ms: number): Promise<void> => {
      now += ms;
      for (const s of sleepers.filter((x) => x.until <= now)) { sleepers.splice(sleepers.indexOf(s), 1); s.wake(); }
      await settle();
    },
  };
}

function deferred(): Owed {
  let resolve: (b: KeptSessionsBack) => void = (): void => undefined;
  const promise: Promise<KeptSessionsBack> = new Promise<KeptSessionsBack>((r) => { resolve = r; });
  return { promise, resolve };
}

const done = (p: Promise<void>): { settled: boolean } => { const t: { settled: boolean } = { settled: false }; void p.then(() => { t.settled = true; }); return t; };
const tick = (): Promise<void> => new Promise<void>((r) => { setTimeout(r, 0); });

describe('waiting for the kept sessions to come back', () => {
  it('ends at once where nothing is owed and no restart is under way', async () => {
    const clock: HandClock = handClock();
    const wait: { settled: boolean } = done(untilSessionsReturned({ returning: () => null, restartUnderway: () => false, clock }, 120_000));
    await tick();
    expect(wait.settled).toBe(true);
  });

  it('lasts while a giving back is owed, and ends when it settles', async () => {
    const clock: HandClock = handClock();
    const owed: Owed = deferred();
    let returning: Promise<KeptSessionsBack> | null = owed.promise;
    const wait: { settled: boolean } = done(untilSessionsReturned({ returning: () => returning, restartUnderway: () => false, clock }, 120_000));
    await clock.advance(60_000);
    expect(wait.settled).toBe(false);
    returning = null;
    owed.resolve(BACK);
    await tick();
    expect(wait.settled).toBe(true);
  });

  it('lasts while a restart this page asked for is under way, before anything is owed', async () => {
    const clock: HandClock = handClock();
    let restarting: boolean = true;
    const wait: { settled: boolean } = done(untilSessionsReturned({ returning: () => null, restartUnderway: () => restarting, clock }, 120_000));
    await clock.advance(RESTART_POLL_MS * 4);
    expect(wait.settled).toBe(false);
    restarting = false;
    await clock.advance(RESTART_POLL_MS);
    expect(wait.settled).toBe(true);
  });

  it('gives up at its bound, so a lost session is still reported', async () => {
    const clock: HandClock = handClock();
    const wait: { settled: boolean } = done(untilSessionsReturned({ returning: () => deferred().promise, restartUnderway: () => true, clock }, 120_000));
    await clock.advance(119_999);
    expect(wait.settled).toBe(false);
    await clock.advance(1);
    await tick();
    expect(wait.settled).toBe(true);
  });

  it('says not-back-in-time once the caller’s bound passes', async () => {
    const clock: HandClock = handClock();
    const bounded: Promise<KeptSessionsBack> = withinBound(deferred().promise, 5_000, clock);
    await clock.advance(5_000);
    expect(await bounded).toEqual({ kind: 'not-back-in-time' });
  });
});
