/**
 * A leader with no agent socket answers "what does the agent offer?" with "not connected", within
 * the follower's ack deadline, instead of never answering.
 *
 * The leader's answer comes from its own socket's declaration. With no socket that will declare
 * (the agent restarted and this leader has not reopened, or will not), the question waited for
 * good: a follower's proxied copy was never acked ("Max retries (3) exceeded"), and the leader
 * counted as busy, which held up its handover to a newer tab (2026-12-16).
 *
 * Real: the capability module, the leader's proxy handler, the follower's reading of the ack.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { agentCapabilities, declareOnLeaderSocket, forgetCapabilities, registerCapabilityRoute, watchGreeting, type AgentOffers } from '../capabilities';
import { AGENT_NOT_CONNECTED, AgentNotConnectedError, LEADER_DECLARATION_WAIT_MS, capabilitiesAckError } from '../agent-not-connected';
import { handleAgentCapabilitiesProxy } from '@/lib/multi-instance/leader-proxy-handlers';
import { TIMEOUT } from '@/lib/timeout-constants';
import { answeringSocket } from '@/lib/agent-supervisor/__tests__/fake-supervising-agent';

type Settled<T> = { state: 'pending' } | { state: 'resolved'; value: T } | { state: 'rejected'; error: unknown };

function track<T>(promise: Promise<T>): () => Settled<T> {
  let settled: Settled<T> = { state: 'pending' };
  promise.then((value: T): void => { settled = { state: 'resolved', value }; }, (error: unknown): void => { settled = { state: 'rejected', error }; });
  return (): Settled<T> => settled;
}

async function declareNow(): Promise<AgentOffers> {
  const greeting: ReturnType<typeof watchGreeting> = watchGreeting();
  greeting.observe({ ServiceConnectionAccepted: { cid: 0n, request_id: null, link_previews: true } });
  return declareOnLeaderSocket(answeringSocket(), greeting);
}

beforeEach((): void => {
  vi.useFakeTimers();
  registerCapabilityRoute({ isLeader: () => true, askLeader: async () => { throw new Error('the leader does not ask itself'); } });
  forgetCapabilities();
});
afterEach((): void => { vi.useRealTimers(); });

describe('a leader asked what the agent offers, with no socket to have been told on', () => {
  it('answers that the agent is not connected, before a follower would re-send', async () => {
    expect(LEADER_DECLARATION_WAIT_MS).toBeLessThanOrEqual(TIMEOUT.SERVER_REQUEST_MS);
    const question: () => Settled<AgentOffers> = track(agentCapabilities());

    await vi.advanceTimersByTimeAsync(LEADER_DECLARATION_WAIT_MS);

    const settled: Settled<AgentOffers> = question();
    expect(settled.state, 'the question was still waiting on a declaration that never comes').toBe('rejected');
    expect(settled.state === 'rejected' && settled.error).toBeInstanceOf(AgentNotConnectedError);
  });

  it('still takes the declaration when the socket opens in time', async () => {
    const question: Promise<AgentOffers> = agentCapabilities();
    await vi.advanceTimersByTimeAsync(LEADER_DECLARATION_WAIT_MS / 2);
    await declareNow();
    await expect(question).resolves.toMatchObject({ linkPreviews: true });
  });

  it('asks afresh after "not connected", and hears the socket that opens later', async () => {
    const first: Promise<AgentOffers> = agentCapabilities();
    first.catch((): void => undefined);
    await vi.advanceTimersByTimeAsync(LEADER_DECLARATION_WAIT_MS);
    await expect(first).rejects.toBeInstanceOf(AgentNotConnectedError);

    await declareNow();
    await expect(agentCapabilities()).resolves.toMatchObject({ linkPreviews: true });
  });

  it('acks a follower\'s question with "not connected", said as such, rather than never', async () => {
    const acks: Array<{ status: string; error?: string; data?: unknown }> = [];
    const handled: Promise<void> = handleAgentCapabilitiesProxy(
      { senderInstanceId: 'f', requestId: 'r' } as Parameters<typeof handleAgentCapabilitiesProxy>[0],
      ((_to: string, _id: string, status: string, error?: string, data?: unknown): void => { acks.push({ status, error, data }); }) as Parameters<typeof handleAgentCapabilitiesProxy>[1],
    );
    handled.catch((): void => undefined);

    await vi.advanceTimersByTimeAsync(LEADER_DECLARATION_WAIT_MS);

    expect(acks, 'the follower was never answered').toEqual([{ status: 'error', error: new AgentNotConnectedError().message, data: { code: AGENT_NOT_CONNECTED } }]);
  });
});

describe('the follower reading the leader\'s error ack', () => {
  it('says the agent is not connected when the leader said so', () => {
    const error: Error = capabilitiesAckError({ status: 'error', error: 'whatever the leader wrote', data: { code: AGENT_NOT_CONNECTED } });
    expect(error).toBeInstanceOf(AgentNotConnectedError);
    expect(error.message).toMatch(/agent is not connected/);
  });

  it('passes any other failure on with its reason', () => {
    const error: Error = capabilitiesAckError({ status: 'error', error: 'WebSocket not ready' });
    expect(error).not.toBeInstanceOf(AgentNotConnectedError);
    expect(error.message).toMatch(/WebSocket not ready/);
  });
});
