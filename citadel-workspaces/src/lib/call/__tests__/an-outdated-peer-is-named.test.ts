/**
 * A call to someone whose Citadel is too old to meet this one fails at once and says who must do
 * what. Trying again cannot help, and the agent's "no UDP channel" said nothing a person could use.
 *
 * Mocked: the WebSocket service singleton, which is the socket itself, and the manager's clock
 * (the retries it must not make are timed).
 */
import { describe, it, expect, vi, type Mock } from 'vitest';
import { eventEmitter } from '@/lib/event-emitter';

interface MediaOpenRequest { MediaOpen: { request_id: string } }

interface Refused { with: Record<string, unknown>; times: number; pendingFor: number }
const refused: Refused = vi.hoisted((): Refused => ({ with: {}, times: 0, pendingFor: 0 }));

vi.mock('@/lib/websocket-service', (): { websocketService: { sendRequest: (request: MediaOpenRequest) => Promise<void> } } => ({
  websocketService: {
    sendRequest: async (request: MediaOpenRequest): Promise<void> => {
      refused.times += 1;
      queueMicrotask((): void => eventEmitter.emit('websocket-message', {
        MediaSessionFailed: { cid: 1n, peer_cid: 7n, request_id: request.MediaOpen.request_id, ...refused.with,
          ...(refused.times <= refused.pendingFor ? { refusal: 'PathPending' } : {}) },
      }));
    },
  },
}));
vi.mock('@/lib/p2p/message-send-operations', (): { sendP2PCommand: Mock } => ({ sendP2PCommand: vi.fn() }));

import { WebSocketCallTransport } from '../websocket-call-transport';
import { openSessionFor } from '../media-session-lifecycle';
import { callFailureDetail } from '../call-failure-detail';
import { PATH_NEVER_FOUND } from '../open-session-retry';
import type { CallManagerInternals } from '../call-manager-internals';
import type { MessageSenderConfig } from '@/lib/p2p/message-sender-types';

const SENTENCE: string = 'a sentence for windows that do not know the refusal';

async function reasonShown(refusal: string | null, pendingFor: number = 0): Promise<string> {
  refused.with = { message: SENTENCE, refusal };
  refused.times = 0;
  refused.pendingFor = pendingFor;
  let now: number = 0;
  const apply: Mock = vi.fn();
  const manager: CallManagerInternals = {
    transport: new WebSocketCallTransport({ selfCid: 1n, senderConfig: { getCurrentCid: async (): Promise<bigint> => 1n } as MessageSenderConfig, relayFor: async (): Promise<null> => null }),
    openSessions: new Set<bigint>(),
    openingSessions: new Map<bigint, Promise<void>>(),
    now: (): number => now,
    schedule: (fn: () => void, ms: number): (() => void) => { now += ms; fn(); return (): void => undefined; },
    getState: (): unknown => ({ status: 'connecting', participants: new Map([[7n, { cid: 7n }]]) }),
    apply,
  } as unknown as CallManagerInternals;
  vi.spyOn(console, 'warn').mockImplementation((): undefined => undefined);
  await openSessionFor(manager, 7n, null);
  expect(apply).toHaveBeenCalledTimes(1);
  return (apply.mock.calls[0][0] as { reason: string }).reason;
}

describe('a call to a peer whose Citadel is too old', () => {
  it.each([
    ['PeerAgentOutdated', "Ada's Citadel Agent needs an update before you can call each other."],
    ['PeerPageOutdated', 'Ada needs to reload Citadel before you can call each other.'],
  ])('%s is said with the name, after one try', async (refusal: string, sentence: string) => {
    const reason: string = await reasonShown(refusal);

    expect(refused.times).toBe(1);
    expect(callFailureDetail(reason, 'Ada').detail).toBe(sentence);
    expect(callFailureDetail(reason, null).detail).toMatch(/^This person/);
  });

  it.each([null, 'SomeLaterRefusal'])('a refusal this build does not know (%s) keeps the sentence and the retries', async (refusal: string | null) => {
    expect(await reasonShown(refusal)).toBe(SENTENCE);
    expect(refused.times).toBeGreaterThan(1);
  });

  it('says why once the agent knows, however many times it was asked before', async () => {
    expect(await reasonShown('PeerAgentOutdated', 5)).toBe('PeerAgentOutdated');
    expect(refused.times).toBe(6);
  });

  it('does not wait for ever to be told, and says what may be in the way', async () => {
    expect(await reasonShown(null, Infinity)).toBe(PATH_NEVER_FOUND);
  });

  // Asked every second, a path that never formed (a VPN that blocks every path) was 46 refused
  // opens per call per side, every one the same answer. The asks back off to one per 5 s.
  it('asks ever less often while the path stays pending', async () => {
    await reasonShown(null, Infinity);
    expect(refused.times).toBeGreaterThanOrEqual(10);
    expect(refused.times).toBeLessThanOrEqual(12);
  });
});
