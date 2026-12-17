/**
 * Test connection over the real agent conversation path: TestTurnServer goes to the agent with
 * the session and the saved server's id, and the answer that echoes this request's id comes back,
 * the report or the refusal, both as answers; only silence rejects.
 *
 * Real: the tester, requestResponse, answerTo and the event emitter. Stood in: `send` alone, the
 * agent conversation sender, because there is no agent in a unit test; it records the request and
 * plays the agent's answer onto the bus the way the WebSocket service delivers it.
 */
import { describe, expect, it } from 'vitest';
import type { TurnTestFailure, TurnTestResponse } from 'citadel-internal-service-wasm-client';
import { eventEmitter } from '@/lib/event-emitter';
import { turnTester, type TurnTestRequest } from '../turn-test-port';
import type { TurnTestOutcome } from '../types';

const CID: bigint = 14741090851496596846n;
const REPORT = (requestId: string): TurnTestResponse => ({
  cid: CID, request_id: requestId, server_id: 'office', allocation_ms: 38, reachable: ['Udp', 'Tls'],
  attempts: [{ url_index: 0, transport: 'Tls', allocated: true, elapsed_ms: 38 }, { url_index: 1, transport: 'Udp', allocated: false, elapsed_ms: 10000 }],
});

function tester(answer: (requestId: string) => Record<string, unknown> | null, timeoutMs: number = 500): { test: (id: string) => Promise<TurnTestOutcome>; sent: TurnTestRequest[] } {
  const sent: TurnTestRequest[] = [];
  let n: number = 0;
  const test: (id: string) => Promise<TurnTestOutcome> = turnTester(CID, {
    send: async (request: TurnTestRequest, requestId: string): Promise<void> => {
      sent.push(request);
      const raw: Record<string, unknown> | null = answer(requestId);
      if (raw !== null) queueMicrotask((): void => { eventEmitter.emit('websocket-message', raw); });
    },
    timeoutMs,
    newRequestId: (): string => `req-${++n}`,
  });
  return { test, sent };
}

describe('Test connection, asked of this device\'s agent', () => {
  it('sends TestTurnServer for the session and the saved id, and resolves with the report for its request', async () => {
    const { test, sent } = tester((id: string) => ({ TurnTestResponse: REPORT(id) }));
    const outcome: TurnTestOutcome = await test('office');
    expect(sent).toEqual([{ TestTurnServer: { request_id: 'req-1', cid: CID, server_id: 'office' } }]);
    expect(outcome).toEqual({ kind: 'report', report: REPORT('req-1') });
  });

  it('resolves with the refusal, typed, when the agent will not test', async () => {
    const failure = (id: string): TurnTestFailure => ({ cid: CID, request_id: id, server_id: 'office', refusal: { NoCredentials: { reason: 'Permission denied' } } });
    const { test } = tester((id: string) => ({ Response: { TurnTestFailure: failure(id) } }));
    expect(await test('office')).toEqual({ kind: 'refused', refusal: { NoCredentials: { reason: 'Permission denied' } } });
  });

  it("ignores an answer to another request, and rejects only when nothing answers", async () => {
    const { test } = tester(() => ({ TurnTestResponse: REPORT('someone-else') }), 150);
    await expect(test('office')).rejects.toThrow('TestTurnServer request timed out');
  });
});
