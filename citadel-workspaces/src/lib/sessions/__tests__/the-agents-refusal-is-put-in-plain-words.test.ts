/**
 * A window not attached to a session hears "Session unavailable to this connection" for
 * whatever it asks. No part of the page receives those words: they are replaced where an
 * answer enters the tab, whichever request it answers.
 */
import { describe, expect, it } from 'vitest';
import { emitLocal } from '@/lib/multi-instance/router-forwarding';
import { eventEmitter } from '@/lib/event-emitter';
import { AGENT_OWNERSHIP_REFUSAL, OWNERSHIP_REFUSAL, refusedSession } from '../ownership-refusal';

function heard(message: unknown): unknown {
  let got: unknown;
  const off: () => void = eventEmitter.on('websocket-message', (m: unknown): void => { got = m; });
  emitLocal(message);
  off();
  return got;
}

describe("the agent's ownership refusal", () => {
  it.each([
    { SignInManagementFailure: { cid: 7n, request_id: 'r', message: AGENT_OWNERSHIP_REFUSAL } },
    { ConnectionManagementFailure: { cid: 7n, request_id: 'r', error: AGENT_OWNERSHIP_REFUSAL } },
    { Response: { LocalDBSetKVFailure: { cid: 7n, request_id: 'r', message: AGENT_OWNERSHIP_REFUSAL } } },
  ])('reaches the page in plain words, for its own session: %o', (message: Record<string, unknown>) => {
    const got: unknown = heard(message);
    const text: string = JSON.stringify(got, (_k: string, v: unknown) => (typeof v === 'bigint' ? String(v) : v));
    expect(text).toContain(OWNERSHIP_REFUSAL);
    expect(text).not.toContain(AGENT_OWNERSHIP_REFUSAL);
    expect(refusedSession(got)).toBe(7n);
  });

  it('leaves every other message as it arrived', () => {
    const other: Record<string, unknown> = { SignInManagementFailure: { cid: 7n, request_id: 'r', message: 'Authentication failed' } };
    expect(heard(other)).toBe(other);
    expect(refusedSession(other)).toBeNull();
  });
});
