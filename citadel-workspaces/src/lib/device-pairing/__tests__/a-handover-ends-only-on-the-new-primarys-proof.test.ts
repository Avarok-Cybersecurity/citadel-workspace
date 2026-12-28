/**
 * Making another device the primary: the old primary gives up the identity root only once the
 * new one's proof has come through the drop box's `done` slot and the agent has accepted it. No
 * proof, a proof that does not verify, or a tap of ours, and the root stays where it is.
 */
import { describe, it, expect } from 'vitest';
import { ApproveFlow, approveStep, type ApproveState } from '../approve-flow';
import { JoinFlow, type JoinState } from '../join-flow';
import { AgentRefusal } from '../agent-ask';
import type { PairingTiming } from '../flow-common';
import { fakeApprovingAgent, fakeJoiningAgent, memoryDropBox, noSignInHere, type FakeApprovingAgent, type FakeJoiningAgent, type MemoryDropBox } from '@/test-utils/device-pairing-fakes';

interface Handover { box: MemoryDropBox; joining: FakeJoiningAgent; approving: FakeApprovingAgent; join: JoinFlow; approve: ApproveFlow }

const ORIGIN: string = 'https://acme.example';

/** A clock that moves only when a flow waits: 2s polls, the drop box's ten minutes. */
function fakeTiming(): PairingTiming {
  let t: number = 0;
  return { pollMs: 2000, deadlineMs: 600_000, offlineMs: 30_000, now: (): number => t, wait: async (ms: number): Promise<void> => { t += ms; await Promise.resolve(); } };
}

/**
 * A new device made the primary, and the primary handing over to it, up to both saying "match".
 * `timing` defaults to the moving clock because only the tap test needs to hold a poll still.
 */
async function handover(timing: PairingTiming = fakeTiming()): Promise<Handover> {
  const box: MemoryDropBox = memoryDropBox();
  const joining: FakeJoiningAgent = fakeJoiningAgent('phone', { cid: 42n, username: 'alice', serverAddress: 'acme.example:443', primary: true });
  const approving: FakeApprovingAgent = fakeApprovingAgent('laptop', 'Phone');
  const join: JoinFlow = new JoinFlow({ agent: joining, dropBox: box, timing }, (): void => {});
  const approve: ApproveFlow = new ApproveFlow({ signedInQuietly: (): Promise<boolean> => noSignInHere.quietly(0n), agent: approving, dropBox: box, ownOrigin: ORIGIN, handover: true, seenDigests: new Set(), timing }, (): void => {});
  const started: Promise<void> = join.start('Phone', ORIGIN);
  await Promise.resolve(); await Promise.resolve(); await Promise.resolve();
  const shown: JoinState = join.state;
  if (shown.step !== 'showing') throw new Error(`no code shown: ${shown.step}`);
  expect(await approve.scan(shown.qrText)).toBe(true);
  await started;
  return { box, joining, approving, join, approve };
}

const pairingIdOf = (state: ApproveState): string => {
  if (state.step !== 'awaiting-proof') throw new Error(`not waiting for a proof: ${state.step}`);
  return state.pairingId;
};

describe('handing the primary over', () => {
  it('carries the new primary\'s proof to the old one, which only then gives up the root', async () => {
    const h: Handover = await handover();
    const approved: Promise<void> = h.approve.answer(true);
    await h.join.answer(true);
    await approved;
    expect(h.join.state).toMatchObject({ step: 'joined', proof: 'delivered' });
    expect(h.approve.state.step).toBe('handed-over');
    expect(h.approving.rootHere).toBe(false);
    expect(h.box.calls.filter((c) => c.method === 'PUT').map((c) => c.slot)).toEqual(['offer', 'hello', 'grant', 'done']);
    expect(h.box.calls.filter((c) => c.slot === 'done' && c.method === 'GET' && c.status === 200)).toHaveLength(1);
  });

  it('delivers the proof even when the new device\'s own sign-in is refused', async () => {
    const h: Handover = await handover();
    h.joining.signInRefusal = new AgentRefusal('Session Already Connected', 'signed-in-elsewhere');
    const approved: Promise<void> = h.approve.answer(true);
    await h.join.answer(true);
    await approved;
    expect(h.join.state).toMatchObject({ step: 'stopped', stop: 'signed-in-elsewhere' });
    expect(h.approve.state.step).toBe('handed-over');
  });

  it('keeps the root, and never asks the agent to complete, when no proof comes before expiry', async () => {
    const h: Handover = await handover();
    h.box.refuseNext('PUT', 'done', 500);
    const approved: Promise<void> = h.approve.answer(true);
    await h.join.answer(true);
    await approved;
    expect(h.join.state).toMatchObject({ step: 'joined', proof: { undelivered: 'answered 500' } });
    expect(h.approve.state).toMatchObject({ step: 'kept', stop: 'expired' });
    expect(h.approving.asked).not.toContain('handover');
    expect(h.approving.rootHere).toBe(true);
  });

  it('keeps the root, and the flow out of handed-over, when the agent refuses the proof', async () => {
    const h: Handover = await handover();
    const realPut: MemoryDropBox['put'] = h.box.put;
    h.box.put = async (d: string, slot, body: Uint8Array): Promise<void> => realPut(d, slot, slot === 'done' ? body.map((b: number) => b ^ 1) : body);
    const approved: Promise<void> = h.approve.answer(true);
    await h.join.answer(true);
    await approved;
    expect(h.approve.state).toMatchObject({ step: 'kept', stop: 'proof-refused' });
    expect(h.approving.asked.filter((a: string) => a === 'handover')).toHaveLength(1);
    expect(h.approving.rootHere).toBe(true);
  });

  it('cannot be completed by a tap: nothing but an accepted proof reaches handed-over', async () => {
    const waiting: ApproveState = { step: 'awaiting-proof', pairingId: 'p', deviceIdHex: 'd' };
    for (const kind of ['codes-match', 'scanned'] as const) expect(approveStep(waiting, { kind })).toBeNull();
    expect(approveStep({ step: 'sent', pairingId: 'p', deviceIdHex: 'd' }, { kind: 'proof-accepted' })).toBeNull();
    let release: () => void = (): void => {};
    let holding: boolean = false;
    const moving: PairingTiming = fakeTiming();
    const held: PairingTiming = {
      ...moving,
      wait: (ms: number): Promise<void> => (holding ? new Promise<void>((r: () => void): void => { release = r; }) : moving.wait(ms)),
    };
    const h: Handover = await handover(held);
    holding = true;
    const approved: Promise<void> = h.approve.answer(true);
    for (let i: number = 0; i < 20 && h.approve.state.step !== 'awaiting-proof'; i += 1) await Promise.resolve();
    const pairingId: string = pairingIdOf(h.approve.state);
    await h.approve.answer(true);
    await expect(h.approving.handoverComplete(pairingId, new Uint8Array(32))).rejects.toBeInstanceOf(AgentRefusal);
    expect(h.approving.rootHere).toBe(true);
    h.approve.cancel();
    release();
    await approved;
    expect(h.approve.state).toMatchObject({ step: 'kept', stop: 'cancelled' });
    expect(h.approving.rootHere).toBe(true);
  });
});
