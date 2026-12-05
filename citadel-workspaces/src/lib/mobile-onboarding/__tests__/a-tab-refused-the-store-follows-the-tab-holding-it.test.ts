/**
 * A tab whose in-page agent is refused because another tab's agent holds the store gives up
 * leading and follows that tab: what was waiting on its transport goes to the leader instead of
 * failing or waiting for ever. The readiness and queue are the real ones; the leadership is a
 * flag, since the real one needs a BroadcastChannel of tabs.
 */
import { describe, expect, it } from 'vitest';
import { AgentStoreHeldError } from 'citadel-internal-service-wasm-client';
import { followedTheHoldingTab } from '../held-store';
import { createAgentRequestQueue, type AgentRequestQueue } from '../agent-request-queue';
import { createTransportReadiness, type TransportReadinessSource } from '../transport-readiness';

describe('a tab whose agent is refused the store', () => {
  it('stops leading, says it follows, and sends what was waiting through the leader', async () => {
    const readiness: TransportReadinessSource = createTransportReadiness();
    let leading: boolean = true;
    const queue: AgentRequestQueue = createAgentRequestQueue({ readiness, start: async (): Promise<void> => undefined, followsLeader: (): boolean => !leading });
    const sent: string[] = [];
    const waiting: Promise<void> = queue.submit(async (): Promise<void> => { sent.push(leading ? 'own transport' : 'via the leader'); });
    await Promise.resolve();
    expect(sent).toEqual([]);

    const followed: boolean = followedTheHoldingTab(new AgentStoreHeldError('citadel-agent'), { relinquish: (): void => { leading = false; }, readiness });
    await waiting;
    expect(followed).toBe(true);
    expect(leading).toBe(false);
    expect(readiness.get()).toEqual({ kind: 'following' });
    expect(sent).toEqual(['via the leader']);
  });

  it('knows the refusal by its name once it has crossed the WASM client', () => {
    const crossed: Error = Object.assign(new Error('another tab’s agent holds the store citadel-agent'), { name: 'AgentStoreHeldError' });
    let relinquished: boolean = false;
    expect(followedTheHoldingTab(crossed, { relinquish: (): void => { relinquished = true; }, readiness: createTransportReadiness() })).toBe(true);
    expect(relinquished).toBe(true);
  });

  it('knows the refusal as the cause of the client’s failure to open', () => {
    const wrapped: Error = Object.assign(new Error('Failed to initialize WASM client: AgentStoreHeldError: …'), { cause: new AgentStoreHeldError('citadel-agent') });
    expect(followedTheHoldingTab(wrapped, { relinquish: (): void => undefined, readiness: createTransportReadiness() })).toBe(true);
  });

  it('leaves any other failure alone: the tab keeps leading', () => {
    const readiness: TransportReadinessSource = createTransportReadiness();
    let relinquished: boolean = false;
    expect(followedTheHoldingTab(new Error('the agent did not start'), { relinquish: (): void => { relinquished = true; }, readiness })).toBe(false);
    expect(relinquished).toBe(false);
    expect(readiness.get().kind).toBe('selecting');
  });

  it('does not let a tab that leads again treat following as ready', async () => {
    const readiness: TransportReadinessSource = createTransportReadiness();
    readiness.following();
    let settled: boolean = false;
    const waiting: Promise<void> = readiness.whenReady().then((): void => { settled = true; });
    await Promise.resolve();
    expect(settled).toBe(false);
    readiness.ready('worker');
    await waiting;
    expect(settled).toBe(true);
  });
});
