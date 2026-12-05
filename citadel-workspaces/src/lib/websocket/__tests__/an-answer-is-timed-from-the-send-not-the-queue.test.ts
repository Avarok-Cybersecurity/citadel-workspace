/**
 * A request's budget is for the agent's answer, so it starts when the request is sent.
 *
 * Requests made while the transport is still being chosen wait in the request queue
 * (mobile-onboarding/agent-request-queue.ts): on a phone the in-page agent can take seconds to
 * start. Timed from the call, a five-second local-store read spent its budget in the queue and
 * failed as "timed out" without ever being sent. A socket lost while it waits is not its socket
 * either: the queue sends it on the next one.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { requestResponse, requestResponseSoft } from '../request-response';
import { eventEmitter } from '../../event-emitter';

interface Gate { open(): void; send: () => Promise<void> }
function gatedSend(): Gate {
  let open: () => void = (): void => undefined;
  const sent: Promise<void> = new Promise<void>((resolve: () => void): void => { open = resolve; });
  return { open: (): void => open(), send: (): Promise<void> => sent };
}

const answersOk: { matchSuccess: (m: Record<string, unknown>) => string | undefined; matchFailure: () => undefined } = {
  matchSuccess: (m: Record<string, unknown>): string | undefined => (m.ok === true ? 'answered' : undefined),
  matchFailure: (): undefined => undefined,
};

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

describe('a request waiting for a transport', () => {
  it('keeps its whole budget until it is sent', async () => {
    const gate: Gate = gatedSend();
    let settled: string = 'waiting';
    const answer: Promise<string> = requestResponse<string>({
      request: { LocalDBGetKV: { request_id: 'q1' } }, requestId: 'q1', sendRequest: gate.send,
      timeoutMs: 5_000, operationName: 'LocalDBGetKV', matcher: answersOk,
    });
    answer.then((v: string): void => { settled = v; }, (e: Error): void => { settled = e.message; });
    await vi.advanceTimersByTimeAsync(8_000);
    expect(settled).toBe('waiting');
    gate.open();
    await vi.advanceTimersByTimeAsync(4_000);
    eventEmitter.emit('websocket-message', { ok: true });
    await expect(answer).resolves.toBe('answered');
  });

  it('still times out on an answer that never comes once sent', async () => {
    const gate: Gate = gatedSend();
    const answer: Promise<string> = requestResponse<string>({
      request: { LocalDBGetKV: { request_id: 'q2' } }, requestId: 'q2', sendRequest: gate.send,
      timeoutMs: 5_000, operationName: 'LocalDBGetKV', matcher: answersOk,
    });
    const caught: Promise<unknown> = answer.catch((e: unknown): unknown => e);
    gate.open();
    await vi.advanceTimersByTimeAsync(5_001);
    expect(String(await caught)).toMatch(/LocalDBGetKV/);
  });

  it('is not failed by a socket lost before it was sent', async () => {
    const gate: Gate = gatedSend();
    const answer: Promise<string> = requestResponse<string>({
      request: { GetSessions: { request_id: 'q3' } }, requestId: 'q3', sendRequest: gate.send,
      timeoutMs: 5_000, operationName: 'GetSessions', matcher: answersOk,
    });
    eventEmitter.emit('websocket-disconnected', { reason: 'handover' });
    gate.open();
    await vi.advanceTimersByTimeAsync(10);
    eventEmitter.emit('websocket-message', { ok: true });
    await expect(answer).resolves.toBe('answered');
  });

  it('the soft variant keeps its budget the same way', async () => {
    const gate: Gate = gatedSend();
    let timedOut: boolean = false;
    let done: boolean = false;
    const finished: Promise<void> = requestResponseSoft({
      request: { PeerConnectAccept: { request_id: 'q4' } }, requestId: 'q4', sendRequest: gate.send,
      timeoutMs: 5_000, operationName: 'PeerConnectAccept',
      matchSuccess: (m: Record<string, unknown>): boolean => m.ok === true, matchFailure: (): undefined => undefined,
      onTimeout: (): void => { timedOut = true; },
    });
    void finished.then((): void => { done = true; });
    await vi.advanceTimersByTimeAsync(8_000);
    expect(done).toBe(false);
    gate.open();
    await vi.advanceTimersByTimeAsync(10);
    eventEmitter.emit('websocket-message', { ok: true });
    await finished;
    expect(timedOut).toBe(false);
  });
});
