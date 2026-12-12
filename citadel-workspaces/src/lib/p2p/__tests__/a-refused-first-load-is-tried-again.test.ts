/**
 * Right after sign-up the page knows the new account's CID before the agent has tied the session
 * to this window: the conversation list is asked for first and refused ("Session unavailable to
 * this connection", measured on agents 0.15.20 and 0.15.21). Nothing asked again until the socket
 * next reconnected, so the conversation list stayed empty. It is asked once more when that
 * account's session is activated here.
 *
 * Only the agent is stood in for: the real cache and request path run.
 */
import { describe, it, expect, vi } from 'vitest';

let currentCid: bigint | null = 111n;
vi.mock('@/lib/multi-instance/instance-manager', async (importOriginal: () => Promise<typeof import('@/lib/multi-instance/instance-manager')>) => {
  const { instanceManagerWith } = await import('@/test/instance-manager-double');
  const real: typeof import('@/lib/multi-instance/instance-manager') = await importOriginal();
  return { ...real, instanceManager: instanceManagerWith(real.instanceManager, { get cid(): bigint | null { return currentCid; } }) };
});
// Not started: its socket would register its own sender over the agent's below.
vi.mock('../../websocket-service', () => ({ websocketService: {} }));

const { registerConversationSender } = await import('@/lib/agent-conversations/requests');
const { eventEmitter } = await import('@/lib/event-emitter');
const { AGENT_OWNERSHIP_REFUSAL } = await import('@/lib/sessions/ownership-refusal');

/** A conversation the account has: what a load that went through lists. */
const PEER: bigint = 77n;
let tied: boolean = false;
let asked: number = 0;
registerConversationSender(async (request: Record<string, unknown>): Promise<void> => {
  const list: { request_id: string; cid: bigint } | undefined = request.ConversationList as { request_id: string; cid: bigint } | undefined;
  if (!list) return;
  asked += 1;
  const answer: Record<string, unknown> = tied
    ? { ConversationListResponse: { request_id: list.request_id, conversations: [], with_installed_agent: [PEER] } }
    : { ConversationFailure: { cid: list.cid, request_id: list.request_id, message: AGENT_OWNERSHIP_REFUSAL } };
  queueMicrotask((): void => { eventEmitter.emit('websocket-message', answer); });
});

const { ConversationManager } = await import('../conversation-manager');
const { bindConversationSessionReset } = await import('../reset-conversations');

const settle = (): Promise<void> => new Promise((r: () => void) => { setTimeout(r, 20); });

describe('a first load the agent refused', () => {
  it('is asked once more when the session is activated here, and then loads', async () => {
    const manager: InstanceType<typeof ConversationManager> = new ConversationManager({ maxQueueSize: 100, maxMessagesPerConversation: 100 } as never);
    const loaded: boolean[] = [];
    bindConversationSessionReset((e, h) => { eventEmitter.on(e, h as (d: unknown) => void); }, manager, (l: boolean) => loaded.push(l), () => undefined);

    currentCid = 222n;
    eventEmitter.emit('instance:cid-changed', { instanceId: 'x', cid: 222n });
    await settle();
    expect(loaded).toEqual([false]);
    expect(manager.getConversation(PEER)).toBeUndefined();

    tied = true;
    eventEmitter.emit('session:activated', { cid: '333', username: 'other', serverAddress: 's', activationType: 'connect' });
    await settle();
    expect(asked).toBe(1);

    eventEmitter.emit('session:activated', { cid: '222', username: 'ann', serverAddress: 's', activationType: 'connect' });
    await settle();
    expect(loaded).toEqual([false, true]);
    expect(manager.getConversation(PEER)?.peerCid, 'the conversation list fills').toBe(PEER);

    eventEmitter.emit('session:activated', { cid: '222', username: 'ann', serverAddress: 's', activationType: 'connect' });
    await settle();
    expect(asked).toBe(2);
  });
});
