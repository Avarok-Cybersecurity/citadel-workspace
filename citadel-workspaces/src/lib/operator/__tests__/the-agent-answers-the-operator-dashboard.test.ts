/**
 * OperatorStats over the real agent conversation path: the request goes to the agent with the
 * action alone (the key and its signature never touch the page), and the answer echoing this
 * request's id comes back, the control plane's status and body or the agent's refusal.
 *
 * Real: the asker, requestResponse, answerTo and the event emitter. Stood in: `send` alone, the
 * agent conversation sender, because there is no agent in a unit test; it records the request and
 * plays the agent's answer onto the bus the way the WebSocket service delivers it.
 */
import { describe, expect, it } from 'vitest';
import type { OperatorStatsAction } from 'citadel-internal-service-wasm-client';
import { eventEmitter } from '@/lib/event-emitter';
import { operatorAsker, type OperatorAsk, type OperatorOutcome, type OperatorStatsRequest } from '../operator-port';

function asker(answer: (requestId: string, action: OperatorStatsAction) => Record<string, unknown> | null, timeoutMs: number = 300): { ask: OperatorAsk; sent: OperatorStatsRequest[] } {
  const sent: OperatorStatsRequest[] = [];
  let n: number = 0;
  const ask: OperatorAsk = operatorAsker({
    send: async (request: OperatorStatsRequest, requestId: string): Promise<void> => {
      sent.push(request);
      const raw: Record<string, unknown> | null = answer(requestId, request.OperatorStats.action);
      if (raw !== null) queueMicrotask((): void => { eventEmitter.emit('websocket-message', raw); });
    },
    timeoutMs,
    newRequestId: (): string => `op-${++n}`,
  });
  return { ask, sent };
}

describe('the operator dashboard, asked of this device\'s agent', () => {
  it('sends the action alone and resolves with the control plane\'s status and body', async () => {
    const { ask, sent } = asker((id: string, action: OperatorStatsAction) => ({ OperatorStatsResponse: { cid: 0n, request_id: id, action, status: 200, body: '{"x":1}' } }));
    expect(await ask('Snapshot')).toEqual({ kind: 'answer', status: 200, body: '{"x":1}' });
    expect(sent).toEqual([{ OperatorStats: { request_id: 'op-1', action: 'Snapshot' } }]);
  });

  it('resolves with the refusal when the agent has no operator key', async () => {
    const { ask } = asker((id: string, action: OperatorStatsAction) => ({ Response: { OperatorStatsFailure: { cid: 0n, request_id: id, action, refusal: 'NotAvailable' } } }));
    const outcome: OperatorOutcome = await ask('Probe');
    expect(outcome).toEqual({ kind: 'refused', refusal: 'NotAvailable' });
  });

  it('does not take another request\'s answer', async () => {
    const { ask } = asker((_: string, action: OperatorStatsAction) => ({ OperatorStatsResponse: { cid: 0n, request_id: 'someone-else', action, status: 200, body: '' } }));
    await expect(ask('FetchNew')).rejects.toThrow();
  });

  it('rejects when the agent never answers', async () => {
    const { ask } = asker(() => null);
    await expect(ask('Snapshot')).rejects.toThrow();
  });
});
