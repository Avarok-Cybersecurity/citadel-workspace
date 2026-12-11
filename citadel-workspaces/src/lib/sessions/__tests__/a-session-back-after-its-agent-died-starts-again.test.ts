/**
 * A page that asked who is there while the replacement of a dead in-page agent was still signing in
 * heard "session not found" and never asked again: 0 requests in the 45 s after the session was
 * back, against 5 before. Only the session's activation starts that again, and only a reload sent one.
 *
 * Each tab activates its own session, from the claim every tab hears (claim-relay.ts).
 */
import { describe, it, expect } from 'vitest';
import { installActivationAfterRecovery } from '../activate-after-recovery';
import type { SessionActivatedEvent } from '@/lib/session-startup-service';
import { SESSION_CLAIMED } from '@/lib/multi-instance/claim-relay';
import type { TabUserContext } from '@/lib/tab-context';

interface Tab { activated: SessionActivatedEvent[]; emit: (event: string, payload: unknown) => Promise<void> }

function tab(opts: { inPage: boolean; selection: TabUserContext | null }): Tab {
  const handlers: Map<string, (payload: unknown) => void> = new Map();
  const activated: SessionActivatedEvent[] = [];
  installActivationAfterRecovery({
    on: (event: string, handler: (payload: unknown) => void): void => { handlers.set(event, handler); },
    inPageAgent: (): boolean => opts.inPage,
    selection: async (): Promise<TabUserContext | null> => opts.selection,
    activate: (event: SessionActivatedEvent): void => { activated.push(event); },
    reportFailure: (error: unknown): void => { throw error; },
  });
  return {
    activated,
    emit: async (event: string, payload: unknown): Promise<void> => {
      handlers.get(event)?.(payload);
      await new Promise<void>((resolve) => { setTimeout(resolve, 0); });
    },
  };
}

const ALICE: TabUserContext = { selectedUsername: 'alice', selectedServerAddress: 'acme.work.example.net', selectedCid: 7n };
const ACTIVATION: SessionActivatedEvent = { cid: '7', username: 'alice', serverAddress: 'acme.work.example.net', activationType: 'claim' };

describe('a session back after its in-page agent died', () => {
  it('is activated once, in the tab that holds it, whichever tab claimed it', async () => {
    const t: Tab = tab({ inPage: true, selection: ALICE });
    await t.emit('agent-socket-state', { up: false });
    await t.emit('agent-socket-state', { up: true });
    await t.emit(SESSION_CLAIMED, { cid: 8n, relayed: true });
    expect(t.activated).toEqual([]);
    await t.emit(SESSION_CLAIMED, { cid: 7n, relayed: true });
    await t.emit(SESSION_CLAIMED, { cid: 7n });
    expect(t.activated).toEqual([ACTIVATION]);
  });

  it('is activated again after each death', async () => {
    const t: Tab = tab({ inPage: true, selection: ALICE });
    for (let death: number = 0; death < 2; death++) {
      await t.emit('agent-socket-state', { up: false });
      await t.emit(SESSION_CLAIMED, { cid: 7n });
    }
    expect(t.activated).toEqual([ACTIVATION, ACTIVATION]);
  });

  it('is left alone on a first claim, with an installed agent, or in a tab signed in to nothing', async () => {
    const first: Tab = tab({ inPage: true, selection: ALICE });
    await first.emit(SESSION_CLAIMED, { cid: 7n });
    // The installed agent outlives its socket, and its sessions with it.
    const installed: Tab = tab({ inPage: false, selection: ALICE });
    await installed.emit('agent-socket-state', { up: false });
    await installed.emit(SESSION_CLAIMED, { cid: 7n });
    const landing: Tab = tab({ inPage: true, selection: null });
    await landing.emit('agent-socket-state', { up: false });
    await landing.emit(SESSION_CLAIMED, { cid: 7n });
    expect([...first.activated, ...installed.activated, ...landing.activated]).toEqual([]);
  });
});
