/**
 * The pop-up's pairing is the main sign-in's (JoinFlow against ApproveFlow, one drop box), with
 * its one wrapper: this window, which forgets everything when it closes, never takes the identity
 * from the device that approved it, and a pairing whose own sign-in was refused still ends paired
 * (the pop-up signs in afresh after it). The agents are the deterministic stand-ins.
 */
import { describe, expect, it } from 'vitest';
import { ApproveFlow } from '@/lib/device-pairing/approve-flow';
import { JoinFlow, type JoinState } from '@/lib/device-pairing/join-flow';
import type { PairingTiming } from '@/lib/device-pairing/flow-common';
import { AgentRefusal } from '@/lib/device-pairing/agent-ask';
import type { Enrolled, Joined, JoiningAgent } from '@/lib/device-pairing/pairing-agent';
import { fakeApprovingAgent, fakeJoiningAgent, memoryDropBox, noSignInHere, type FakeApprovingAgent, type MemoryDropBox } from '@/test-utils/device-pairing-fakes';
import { forThisWindowOnly } from '../consent-pairing';

const ORIGIN: string = 'https://acme.work.avarok.net';

function clock(): PairingTiming {
  let t: number = 0;
  return { pollMs: 2000, deadlineMs: 600_000, offlineMs: 30_000, now: (): number => t, wait: async (ms: number): Promise<void> => { t += ms; await Promise.resolve(); } };
}

/** The approving device hands over the identity when `handover`; the new one is this window. */
interface Paired { join: JoinFlow; approving: FakeApprovingAgent; box: MemoryDropBox; approve: ApproveFlow }

async function paired(joining: JoiningAgent, handover: boolean): Promise<Paired> {
  const box: MemoryDropBox = memoryDropBox();
  const timing: PairingTiming = clock();
  const approving: FakeApprovingAgent = fakeApprovingAgent('laptop', 'Phone');
  const join: JoinFlow = new JoinFlow({ agent: joining, dropBox: box, timing }, (): void => undefined);
  const approve: ApproveFlow = new ApproveFlow({ signedInQuietly: (): Promise<boolean> => noSignInHere.quietly(0n), agent: approving, dropBox: box, ownOrigin: ORIGIN, handover, seenDigests: new Set<string>(), timing }, (): void => undefined);
  const started: Promise<void> = join.start('Consent window', ORIGIN);
  await Promise.resolve(); await Promise.resolve(); await Promise.resolve();
  const shown: JoinState = join.state;
  if (shown.step !== 'showing') throw new Error(`no code shown: ${shown.step}`);
  expect(await approve.scan(shown.qrText)).toBe(true);
  await started;
  const answered: Promise<void> = approve.answer(true);
  await join.answer(true);
  await answered;
  return { join, approving, box, approve };
}

/** The cases that look at the identity, not at what the session hears. */
const NOT_HEARD = (): void => undefined;
const ACCOUNT: Omit<Joined, 'handoverProof' | 'primary'> = { cid: 42n, username: 'ana.ruiz', serverAddress: 'acme.work.avarok.net' };

describe('a pairing in the consent window', () => {
  it('never takes the identity: the proof is withheld and the root stays on the approving device', async () => {
    const { join, approving, box, approve } = await paired(forThisWindowOnly(fakeJoiningAgent('popup', { ...ACCOUNT, primary: true }), NOT_HEARD), true);
    expect(join.state).toMatchObject({ step: 'joined', joined: { username: 'ana.ruiz', handoverProof: null }, proof: 'none' });
    expect(box.calls.filter((c) => c.method === 'PUT').map((c) => c.slot)).not.toContain('done');
    expect(approving.asked).not.toContain('handover');
    expect(approving.rootHere).toBe(true);
    expect(approve.state.step).toBe('kept');
  });

  it('control: without the wrapper the same pairing hands the identity over', async () => {
    const { join, approving } = await paired(fakeJoiningAgent('popup', { ...ACCOUNT, primary: true }), true);
    expect(join.state).toMatchObject({ step: 'joined', proof: 'delivered' });
    expect(approving.rootHere).toBe(false);
  });

  it('ends paired when the pairing\'s own sign-in was refused, so the pop-up can sign in afresh', async () => {
    const refusing = (inner: JoiningAgent): JoiningAgent => ({
      ...inner,
      grant: async (id: string, grant: Uint8Array): Promise<Enrolled> => {
        const enrolled: Enrolled = await inner.grant(id, grant);
        return { ...enrolled, signedIn: Promise.reject(new AgentRefusal('a human check is required', 'refused')) };
      },
    });
    const { join } = await paired(forThisWindowOnly(refusing(fakeJoiningAgent('popup', { ...ACCOUNT, primary: false })), NOT_HEARD), false);
    expect(join.state).toMatchObject({ step: 'joined', joined: { cid: 42n, username: 'ana.ruiz' } });
    const control: Paired = await paired(refusing(fakeJoiningAgent('popup', { ...ACCOUNT, primary: false })), false);
    expect(control.join.state).toMatchObject({ step: 'stopped' });
  });

  it('tells the session the account it was signed in as, so a window closed now still withdraws', async () => {
    const heard: bigint[] = [];
    await paired(forThisWindowOnly(fakeJoiningAgent('popup', { ...ACCOUNT, primary: false }), (cid: bigint): void => { heard.push(cid); }), false);
    expect(heard).toEqual([42n]);
  });
});
