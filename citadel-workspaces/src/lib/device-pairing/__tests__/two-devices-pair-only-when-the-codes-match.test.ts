/**
 * The two pairing flows against each other, through one drop box with the real one's rules.
 * The agents are deterministic stand-ins (test-utils/device-pairing-fakes.ts): the short code
 * comes from the offer and hello each saw, and a grant opens only over the same pair.
 */
import { describe, it, expect } from 'vitest';
import { ApproveFlow, approveStep, type ApproveState } from '../approve-flow';
import { JoinFlow, type JoinState } from '../join-flow';
import type { PairingTiming } from '../flow-common';
import type { JoinOffer, Joined } from '../pairing-agent';
import { fakeApprovingAgent, fakeJoiningAgent, memoryDropBox, noSignInHere, type FakeApprovingAgent, type FakeJoiningAgent, type MemoryDropBox } from '@/test-utils/device-pairing-fakes';

type Clock = PairingTiming & { waited: number[] };
interface Pair {
  box: MemoryDropBox; joining: FakeJoiningAgent; approving: FakeApprovingAgent; join: JoinFlow; approve: ApproveFlow;
  joinStates: JoinState[]; approveStates: ApproveState[]; timing: Clock; seenDigests: Set<string>;
}

const ORIGIN: string = 'https://acme.example';
const JOINED: Omit<Joined, 'handoverProof'> = { cid: 42n, username: 'alice', serverAddress: 'acme.example:443', primary: false };

/** A clock that moves only when the flow waits; 2s polls, the drop box's 10 minutes. */
function fakeTiming(): Clock {
  let t: number = 0;
  const waited: number[] = [];
  return {
    waited, pollMs: 2000, deadlineMs: 600_000, offlineMs: 30_000, now: (): number => t,
    wait: async (ms: number): Promise<void> => { waited.push(ms); t += ms; await Promise.resolve(); },
  };
}

function pair(box: MemoryDropBox = memoryDropBox()): Pair {
  const joining: FakeJoiningAgent = fakeJoiningAgent('phone', JOINED);
  const approving: FakeApprovingAgent = fakeApprovingAgent('laptop', 'Phone');
  const joinStates: JoinState[] = [];
  const approveStates: ApproveState[] = [];
  const timing: Clock = fakeTiming();
  const join: JoinFlow = new JoinFlow({ agent: joining, dropBox: box, timing }, (s: JoinState): void => { joinStates.push(s); });
  const seenDigests: Set<string> = new Set();
  const approve: ApproveFlow = new ApproveFlow({ signedInQuietly: (): Promise<boolean> => noSignInHere.quietly(0n), agent: approving, dropBox: box, ownOrigin: ORIGIN, handover: false, seenDigests, timing },
    (s: ApproveState): void => { approveStates.push(s); });
  return { box, joining, approving, join, approve, joinStates, approveStates, timing, seenDigests };
}

const qrOf = (join: JoinFlow): string => {
  const s: JoinState = join.state;
  if (s.step !== 'showing') throw new Error(`no code shown: ${s.step}`);
  return s.qrText;
};
const codeOf = (state: JoinState | ApproveState): string => {
  if (state.step !== 'comparing') throw new Error(`no code shown: ${state.step}`);
  return state.shortCode;
};

/** Starts the new device and lets it show its code; resolves when it has the hello. */
async function untilComparing(p: Pair): Promise<void> {
  const started: Promise<void> = p.join.start('Phone', ORIGIN);
  await Promise.resolve(); await Promise.resolve(); await Promise.resolve();
  expect(await p.approve.scan(qrOf(p.join))).toBe(true);
  await started;
}

describe('pairing a new device', () => {
  it('pairs when both screens show the same six digits and both say so', async () => {
    const p: Pair = pair();
    await untilComparing(p);
    expect(codeOf(p.join.state)).toMatch(/^\d{6}$/);
    expect(codeOf(p.join.state)).toBe(codeOf(p.approve.state));
    await p.approve.answer(true);
    await p.join.answer(true);
    expect(p.approve.state.step).toBe('sent');
    expect(p.join.state).toEqual({ step: 'joined', joined: { ...JOINED, handoverProof: null }, proof: 'none' });
    expect(p.box.calls.filter((c) => c.method === 'PUT').map((c) => c.slot)).toEqual(['offer', 'hello', 'grant']);
  });

  it('seals nothing when the person says the codes differ', async () => {
    const p: Pair = pair();
    await untilComparing(p);
    await p.approve.answer(false);
    expect(p.approve.state).toMatchObject({ step: 'stopped', stop: 'codes-differ' });
    expect(p.approving.sealed).toBe(0);
    expect(p.approving.asked).toEqual(['begin', 'decline']);
    expect(p.box.calls.some((c) => c.slot === 'grant' && c.method === 'PUT')).toBe(false);
  });

  it('shows different codes when the hello is changed in transit, and the "no" ends both sides', async () => {
    const p: Pair = pair();
    const started: Promise<void> = p.join.start('Phone', ORIGIN);
    await Promise.resolve(); await Promise.resolve(); await Promise.resolve();
    const realPut: MemoryDropBox['put'] = p.box.put;
    p.box.put = async (d: string, slot, body: Uint8Array): Promise<void> => realPut(d, slot, slot === 'hello' ? body.map((b: number) => b ^ 1) : body);
    await p.approve.scan(qrOf(p.join));
    await started;
    expect(codeOf(p.join.state)).not.toBe(codeOf(p.approve.state));
    await p.join.answer(false);
    await p.approve.answer(false);
    expect(p.joining.asked).toEqual(['begin Phone', 'hello', 'decline']);
    expect(p.approving.sealed).toBe(0);
  });

  it('cannot seal before the codes are shown: a confirm out of turn changes nothing', async () => {
    expect(approveStep({ step: 'scanning' }, { kind: 'codes-match' })).toBeNull();
    expect(approveStep({ step: 'fetching' }, { kind: 'codes-match' })).toBeNull();
    expect(approveStep({ step: 'stopped', stop: 'codes-differ', detail: '' }, { kind: 'codes-match' })).toBeNull();
    const p: Pair = pair();
    await p.approve.answer(true);
    expect(p.approve.state).toEqual({ step: 'scanning' });
    expect(p.approving.asked).toEqual([]);
    await untilComparing(p);
    await p.approve.answer(false);
    await p.approve.answer(true);
    expect(p.approving.sealed).toBe(0);
  });

  it('refuses a second scan, and the same code scanned again on this page', async () => {
    const p: Pair = pair();
    await untilComparing(p);
    const qr: string = (p.joinStates.find((s) => s.step === 'showing') as { qrText: string }).qrText;
    expect(await p.approve.scan(qr)).toBe(false);
    const other: JoinOffer = await fakeJoiningAgent('tablet', JOINED).begin('Tablet', ORIGIN);
    await p.box.put(other.digestHex, 'offer', other.offer);
    expect(await p.approve.scan(other.qrText)).toBe(false);
    expect(p.approve.state.step).toBe('comparing');
    expect(p.box.calls.filter((c) => c.method === 'GET' && c.slot === 'offer')).toHaveLength(1);
    const again: ApproveFlow = new ApproveFlow({ signedInQuietly: (): Promise<boolean> => noSignInHere.quietly(0n), agent: p.approving, dropBox: p.box, ownOrigin: ORIGIN, handover: false, seenDigests: p.seenDigests, timing: p.timing }, (): void => {});
    expect(await again.scan(qr)).toBe(false);
    expect(again.state).toMatchObject({ step: 'stopped', stop: 'already-used' });
    expect(p.approving.asked).toEqual(['begin']);
  });

  it('the join side never waits for a grant after its own "no"', async () => {
    const p: Pair = pair();
    await untilComparing(p);
    await p.join.answer(false);
    await p.join.answer(true);
    expect(p.join.state).toMatchObject({ step: 'stopped', stop: 'codes-differ' });
    expect(p.box.calls.some((c) => c.slot === 'grant')).toBe(false);
    expect(p.joining.asked).not.toContain('confirm');
  });
});
