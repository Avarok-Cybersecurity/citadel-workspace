import { describe, expect, it } from 'vitest';
import type { KeptSessionsBack } from '../kept-sessions-back';
import { sessionKeeper, type PageSessionKeeper } from '../page-session-keeper';
import type { PageSessions } from '../page-sessions';
import type { TransportReadiness } from '../transport-readiness';

const BACK: KeptSessionsBack = { kind: 'given-back', given: [7n], settled: { held: [7n], signedOut: [], late: [] } };

interface Self { opened: number; leads: boolean; now(state: TransportReadiness): void; arrive(): void }
type Tab = Self & { keeper: PageSessionKeeper };

function tab(): Tab {
  let state: TransportReadiness = { kind: 'selecting' };
  const listeners: Set<() => void> = new Set();
  let arrive: () => void = () => undefined;
  const loaded: Promise<void> = new Promise<void>((resolve) => { arrive = resolve; });
  const sessions: PageSessions = { bound: () => undefined, left: () => undefined, changed: async () => undefined, back: async () => BACK, returning: () => null };
  const self: Self = {
    opened: 0, leads: true, arrive: (): void => arrive(),
    now: (next: TransportReadiness): void => { state = next; [...listeners].forEach((l) => l()); },
  };
  const keeper: PageSessionKeeper = sessionKeeper({
    readiness: { get: () => state, subscribe: (l) => { listeners.add(l); return () => { listeners.delete(l); }; } },
    leads: () => self.leads,
    open: async () => { self.opened += 1; await loaded; return sessions; },
  });
  return Object.assign(self, { keeper });
}

describe('the sessions of a tab', () => {
  it('are on their way back while the code for it is fetched, and are fetched once', async () => {
    const t: Tab = tab();
    t.now({ kind: 'ready', mode: 'worker' });
    expect([t.opened, t.keeper.returning(), t.keeper.back()]).toEqual([0, null, null]);
    t.now({ kind: 'ready', mode: 'loopback' });
    const back: Promise<KeptSessionsBack> | null = t.keeper.returning();
    expect(back).not.toBeNull();
    t.now({ kind: 'selecting' });
    t.now({ kind: 'ready', mode: 'loopback' });
    t.arrive();
    expect(await back).toEqual(BACK);
    expect([t.opened, t.keeper.returning()]).toEqual([1, null]);
  });

  it('are the leading tab’s to give', async () => {
    const t: Tab = tab();
    t.now({ kind: 'ready', mode: 'loopback' });
    t.arrive();
    expect(await t.keeper.back()).toEqual(BACK);
    t.leads = false;
    expect(t.keeper.back()).toBeNull();
  });
});
