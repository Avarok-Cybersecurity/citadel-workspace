/**
 * The agent's send-failure answer must reach a person.
 *
 * Before this, `MessageSendFailure` appeared nowhere in the UI: a message the
 * agent refused stayed `sent` and vanished. Measured against the live avarok
 * server, one session logged 125 refusals while both directions of a
 * conversation showed `sent` and neither arrived.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { eventEmitter } from '../../event-emitter';
import { AGENT_OWNERSHIP_REFUSAL, withPlainRefusal } from '@/lib/sessions/ownership-refusal';
import {
  consumeSendFailure,
  readSendFailure,
  failureReason,
  reportSendFailure,
  resetSendFailureThrottle,
  REPORT_INTERVAL_MS,
} from '../send-failure';

const FAILURE: Record<string, unknown> = {
  MessageSendFailure: { cid: 7n, message: 'Peer connection for 42 not found', request_id: 'r1' },
};

describe('send failures the agent reports', () => {
  beforeEach(() => resetSendFailureThrottle());

  it('recognises the response, and nothing else', () => {
    expect(readSendFailure(FAILURE)).toEqual(FAILURE.MessageSendFailure);
    expect(readSendFailure({ MessageNotification: { cid: 7n } })).toBeNull();
    expect(readSendFailure({ MessageSendSuccess: { cid: 7n } })).toBeNull();
    expect(readSendFailure(null)).toBeNull();
    expect(readSendFailure('MessageSendFailure')).toBeNull();
  });

  it("keeps the agent's own words, which say more than 'send failed'", () => {
    expect(failureReason({ message: 'Send timed out' })).toBe('Send timed out');
    // A blank reason still has to say something a person can act on.
    expect(failureReason({ message: '  ' })).toMatch(/could not send/i);
    expect(failureReason({})).toMatch(/could not send/i);
  });

  it('never shows a CID: the missing-channel reason is said to nobody', () => {
    // Measured live: "Peer connection for 16578695292150393372 not found" in a toast. It answers a
    // frame nobody wrote, whichever window sent it (nothing-nobody-wrote-is-announced).
    const failed: unknown[] = [];
    const off: () => void = eventEmitter.on('p2p:send-failed', (e: unknown) => failed.push(e));
    expect(consumeSendFailure({ MessageSendFailure: { cid: 7n, message: 'Peer connection for 16578695292150393372 not found', request_id: 'r9' } })).toBe(true);
    off();
    expect(failed).toEqual([]);
  });

  // Seen in CI: the page's own request met a new in-page agent before its session was back, and
  // "Message not sent" covered the Send button though nothing had been sent.
  it('a request refused for want of its session is not a message that failed', () => {
    const failed: unknown[] = [];
    const refused: unknown[] = [];
    const offs: Array<() => void> = [
      eventEmitter.on('p2p:send-failed', (e: unknown) => failed.push(e)),
      eventEmitter.on('agent:session-refused', (cid: unknown) => refused.push(cid)),
    ];
    expect(consumeSendFailure({ MessageSendFailure: { cid: 7n, message: 'Connection for 7 not found', request_id: 'r1' } })).toBe(true);
    // Its session is back, this window not yet in it: the window joins again, or says it is elsewhere.
    expect(consumeSendFailure(withPlainRefusal({ MessageSendFailure: { cid: 7n, message: AGENT_OWNERSHIP_REFUSAL, request_id: 'r3' } }))).toBe(true);
    // The agent's own notice of a lost queued message answers no request, and is said.
    expect(consumeSendFailure({ MessageSendFailure: { cid: 8n, message: 'A message you sent could not be delivered.', request_id: null } })).toBe(true);
    for (const off of offs) off();
    expect(refused).toEqual([7n]);
    expect(failed).toMatchObject([{ cid: 8n }]);
  });

  it('emits an event a surface can render', () => {
    const seen: unknown[] = [];
    const off: () => void = eventEmitter.on('p2p:send-failed', (e: unknown) => seen.push(e));
    expect(reportSendFailure({ cid: 7n, message: 'A message to ada could not be delivered.' })).toBe(true);
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({ cid: 7n, reason: 'A message to ada could not be delivered.' });
    if (typeof off === 'function') off();
  });

  it('reports once per session per interval — a dead channel produces one per frame', () => {
    const emit = vi.spyOn(eventEmitter, 'emit');
    const t0: number = 1_000_000;
    expect(reportSendFailure({ cid: 7n, message: 'x' }, t0)).toBe(true);
    // 124 more, as the live run produced: exactly none of them is reported.
    for (let i: number = 1; i <= 124; i++) {
      expect(reportSendFailure({ cid: 7n, message: 'x' }, t0 + i * 100)).toBe(false);
    }
    // A different session is a different problem, and is reported.
    expect(reportSendFailure({ cid: 9n, message: 'x' }, t0 + 200)).toBe(true);
    // And the same session is reported again once the interval has passed.
    expect(reportSendFailure({ cid: 7n, message: 'x' }, t0 + REPORT_INTERVAL_MS + 1)).toBe(true);
    const failedEvents: unknown[][] = emit.mock.calls.filter(([name]): boolean => name === 'p2p:send-failed');
    expect(failedEvents).toHaveLength(3);
    emit.mockRestore();
  });
});
