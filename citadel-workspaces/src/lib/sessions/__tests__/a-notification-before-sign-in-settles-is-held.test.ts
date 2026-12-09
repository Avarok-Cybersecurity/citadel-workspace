/**
 * A notification for the session this tab is still becoming waits for it, and arrives in order.
 *
 * The server replays group messages and restored groups at sign-in. The router releases them to
 * the tab the moment ConnectSuccess registers it, but the tab learns who it is only when the
 * sign-in finishes, a storage write and a round trip later. Between the two, "is this mine?" was
 * asked of a tab that answered "nobody" (or "the account I showed before") and the message was
 * dropped. These drive the gate through that order with the real decision and the real queue; the
 * only stand-ins are the clock and who the tab is, which are the two things a sign-in changes.
 */
import { describe, it, expect } from 'vitest';
import { arrivalGate, type ArrivalGate, type GateClock } from '../arrival-gate';
import { arrivalDecision, expiredAt, releasedFor, type HeldArrival } from '../held-arrivals';

const B: bigint = 2n;
const A: bigint = 1n;
const STRANGER: bigint = 9n;
const HOLD_MS: number = 15_000;

interface Rig {
  readonly gate: ArrivalGate<string>;
  readonly delivered: string[];
  readonly notOurs: string[];
  readonly expired: Array<{ items: readonly string[]; to: bigint | null }>;
  becomes(cid: bigint | null): void;
  advance(ms: number): void;
  polling(): boolean;
}

/** A tab whose instance the registry has handed `owned` (route-by-cid, on ConnectSuccess). */
function rig(owned: readonly bigint[], startsAs: bigint | null): Rig {
  let self: bigint | null = startsAs;
  let now: number = 0;
  let tick: (() => void) | null = null;
  const delivered: string[] = [];
  const notOurs: string[] = [];
  const expired: Array<{ items: readonly string[]; to: bigint | null }> = [];
  const clock: GateClock = {
    now: (): number => now,
    every: (_ms: number, t: () => void): (() => void) => { tick = t; return (): void => { tick = null; }; },
  };
  const gate: ArrivalGate<string> = arrivalGate<string, bigint>({
    self: async (): Promise<bigint | null> => self,
    cidOf: (s: bigint): bigint => s,
    owns: (cid: bigint): boolean => owned.includes(cid),
    deliver: async (item: string): Promise<void> => { delivered.push(item); },
    notOurs: (item: string): void => { notOurs.push(item); },
    expired: (items: readonly string[], to: bigint | null): void => { expired.push({ items, to }); },
    holdMs: HOLD_MS,
    recheckMs: 250,
    clock,
    report: (error: unknown): void => { throw error; },
  });
  return {
    gate, delivered, notOurs, expired,
    becomes: (cid: bigint | null): void => { self = cid; },
    advance: (ms: number): void => { now += ms; tick?.(); },
    polling: (): boolean => tick !== null,
  };
}

describe('a notification that arrives before the sign-in settles', () => {
  it('is held while the tab is nobody, and delivered in order once it is that session', async () => {
    // ConnectSuccess registered B to this tab; handleAuthSuccess has not run.
    const r: Rig = rig([B], null);
    r.gate.offer('restored', B);
    r.gate.offer('message 1', B);
    r.gate.offer('message 2', B);
    await r.gate.idle();
    expect(r.delivered).toEqual([]);
    expect(r.notOurs).toEqual([]);
    expect(r.polling()).toBe(true);

    r.becomes(B); // handleAuthSuccess
    r.advance(250);
    await r.gate.idle();
    expect(r.delivered).toEqual(['restored', 'message 1', 'message 2']);
    expect(r.polling()).toBe(false);
  });

  it('waits behind held ones: a later arrival is not delivered first', async () => {
    const r: Rig = rig([B], null);
    r.gate.offer('first', B);
    await r.gate.idle();
    r.becomes(B);
    r.gate.offer('second', B); // arrives before any recheck
    await r.gate.idle();
    expect(r.delivered).toEqual(['first', 'second']);
  });

  it('is held, not refused, while the tab still acts as the account it showed before', async () => {
    const r: Rig = rig([B], A);
    r.gate.offer('for B', B);
    r.gate.offer('for A', A);
    await r.gate.idle();
    expect(r.delivered).toEqual(['for A']);
    expect(r.notOurs).toEqual([]);
    r.becomes(B);
    r.gate.recheck();
    await r.gate.idle();
    expect(r.delivered).toEqual(['for A', 'for B']);
  });

  it('still refuses another session the registry does not hand this tab, at once', async () => {
    const r: Rig = rig([B], A);
    r.gate.offer('for a stranger', STRANGER);
    await r.gate.idle();
    expect(r.notOurs).toEqual(['for a stranger']);
    expect(r.delivered).toEqual([]);
    expect(r.polling()).toBe(false);
  });

  it('says so when the tab never becomes that session, and does not deliver it', async () => {
    const r: Rig = rig([B], null);
    r.gate.offer('stranded', B);
    await r.gate.idle();
    r.advance(HOLD_MS - 1);
    await r.gate.idle();
    expect(r.expired).toEqual([]);
    r.advance(1);
    await r.gate.idle();
    expect(r.expired).toEqual([{ items: ['stranded'], to: B }]);
    expect(r.delivered).toEqual([]);
    expect(r.polling()).toBe(false);
  });

  it('holds nothing once its listener has gone', async () => {
    const r: Rig = rig([B], null);
    r.gate.offer('late', B);
    await r.gate.idle();
    r.gate.stop();
    r.becomes(B);
    r.gate.recheck();
    await r.gate.idle();
    expect(r.delivered).toEqual([]);
    expect(r.polling()).toBe(false);
  });
});

describe('the decision', () => {
  it('delivers its own, holds what the registry hands it, refuses the rest', () => {
    expect(arrivalDecision(B, B, true)).toBe('deliver');
    expect(arrivalDecision(B, null, true)).toBe('hold');
    expect(arrivalDecision(B, A, true)).toBe('hold');
    expect(arrivalDecision(B, A, false)).toBe('not-ours');
    expect(arrivalDecision(B, null, false)).toBe('not-ours');
    expect(arrivalDecision(null, A, false)).toBe('deliver');
    expect(arrivalDecision(null, null, false)).toBe('hold');
    // The zero cid is "no session", never a match.
    expect(arrivalDecision(0n, 0n, false)).toBe('not-ours');
  });

  it('releases only what the tab now is, and expires by the clock', () => {
    const held: HeldArrival<string>[] = [
      { item: 'b', addressedTo: B, until: 10 },
      { item: 'any', addressedTo: null, until: 20 },
      { item: 'a', addressedTo: A, until: 30 },
    ];
    expect(releasedFor(held, B).taken.map((h) => h.item)).toEqual(['b', 'any']);
    expect(releasedFor(held, null).taken).toEqual([]);
    expect(expiredAt(held, 20).taken.map((h) => h.item)).toEqual(['b', 'any']);
  });
});
