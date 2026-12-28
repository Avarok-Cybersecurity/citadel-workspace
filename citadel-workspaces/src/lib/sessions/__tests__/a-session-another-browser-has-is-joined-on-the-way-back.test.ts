/**
 * A socket opened again carries its tabs' sessions. While this browser was away, on its own agent
 * after the installed one hung, another browser took the session up again, and the bare claim is
 * refused: the token this browser earned joins it beside the other.
 *
 * Mocked: the agent's answers to the claim and to the token.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { eventEmitter } from '@/lib/event-emitter';
import { SESSION_CLAIMED } from '@/lib/multi-instance/claim-relay';

const h: { refusal: string | null; hasToken: boolean; joined: bigint[]; held: bigint[] } = vi.hoisted(
  (): { refusal: string | null; hasToken: boolean; joined: bigint[]; held: bigint[] } => ({ refusal: null, hasToken: true, joined: [], held: [] }),
);
vi.mock('@/lib/websocket-service', () => ({
  websocketService: { claimSession: async (): Promise<void> => { if (h.refusal !== null) throw new Error(h.refusal); } },
}));
vi.mock('../attach-session', () => ({
  browserAttach: {},
  holdSession: async (_deps: unknown, cid: bigint): Promise<boolean> => { h.held.push(cid); return true; },
  joinWithRememberedToken: async (_deps: unknown, cid: bigint): Promise<boolean> => { if (h.hasToken) h.joined.push(cid); return h.hasToken; },
}));

import { carrySession } from '../claim-session';

describe('a session carried to a socket opened again', () => {
  let told: bigint[];
  beforeEach(() => {
    [h.refusal, h.hasToken, h.joined, h.held, told] = [null, true, [], [], []];
    return eventEmitter.on<{ cid: bigint }>(SESSION_CLAIMED, ({ cid }): void => { told.push(cid); });
  });

  it('is claimed where no other browser has it, and held so that a reload comes back to it', async () => {
    await carrySession(7n);
    await vi.waitFor((): void => { expect(h.held).toEqual([7n]); });
    expect(h.joined).toEqual([]);
  });

  it('is joined with the token where another browser has it, and said to be here', async () => {
    h.refusal = 'Session 7 is not orphaned';
    await carrySession(7n);
    expect([h.joined, told]).toEqual([[7n], [7n]]);
  });

  it('stays refused with no token, or for any other reason', async () => {
    [h.refusal, h.hasToken] = ['Session 7 is not orphaned', false];
    await expect(carrySession(7n)).rejects.toThrow('not orphaned');
    [h.refusal, h.hasToken] = ['Session 7 not found', true];
    await expect(carrySession(7n)).rejects.toThrow('not found');
    expect([h.joined, told]).toEqual([[], []]);
  });
});
