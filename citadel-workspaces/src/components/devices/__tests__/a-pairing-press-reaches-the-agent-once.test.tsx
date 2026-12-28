/**
 * The device screens' presses that ask the agent go through useAgentAction, as sign-in and
 * register do: pending from the press until the agent answers, and a second press meanwhile is
 * refused rather than sent again. Driven through the screens' own hooks over the pairing fakes
 * (test-utils/device-pairing-fakes.ts), whose agents record every ask; the agent's answer is held
 * open so the second press lands while the first is still out.
 */
import { describe, expect, it } from 'vitest';
import { act, renderHook, type RenderHookResult } from '@testing-library/react';
import { getDefaultSecuritySettings } from '@/lib/security-utils';
import { ApproveFlow } from '@/lib/device-pairing/approve-flow';
import type { PairingTiming } from '@/lib/device-pairing/flow-common';
import type { AccountDevice } from '@/lib/device-pairing/account-devices';
import type { AccountDevices, DeviceRole, DeviceStanding, Revoked } from '@/lib/device-pairing/account-devices';
import type { Joined } from '@/lib/device-pairing/pairing-agent';
import { fakeApprovingAgent, fakeJoiningAgent, memoryDropBox, noSignInHere, type FakeApprovingAgent, type FakeJoiningAgent, type MemoryDropBox } from '@/test-utils/device-pairing-fakes';
import { JoinFlow, type JoinState } from '@/lib/device-pairing/join-flow';
import type { PairingPorts } from '../pairing-ports';
import { useJoinFlow, type JoinView } from '../use-join-flow';
import { useApproveFlow, type ApproveView } from '../use-approve-flow';
import { useAccountDevices, type AccountDevicesView } from '../use-account-devices';

const ORIGIN: string = 'https://acme.example';
const JOINED: Omit<Joined, 'handoverProof'> = { cid: 42n, username: 'alice', serverAddress: 'acme.example:443', primary: false };
const PHONE: AccountDevice = { device_id_hex: 'aa', label: 'Phone', fingerprint: 'fp', certified_at_s: 1n, revoked: false };

/**
 * A clock that moves only when a flow waits, one task per wait: a flow polling the drop box takes
 * a turn per poll, rather than running to its deadline inside one act().
 */
const TIMING: PairingTiming = ((): PairingTiming => {
  let t: number = 0;
  return {
    pollMs: 2000, deadlineMs: 600_000, offlineMs: 30_000, now: (): number => t,
    wait: (ms: number): Promise<void> => new Promise<void>((resolve: () => void): void => { t += ms; setTimeout(resolve, 0); }),
  };
})();

/** An answer the test releases: the press it answers stays pending until then. */
interface Held { promise: Promise<void>; release: () => void }
function held(): Held {
  let release: () => void = (): void => undefined;
  const promise: Promise<void> = new Promise<void>((resolve: () => void): void => { release = resolve; });
  return { promise, release };
}

const settle: () => Promise<void> = async (): Promise<void> => { for (let i: number = 0; i < 5; i++) await new Promise<void>((resolve: () => void): void => { setTimeout(resolve, 0); }); };

function ports(box: MemoryDropBox, joining: FakeJoiningAgent, devices: AccountDevices, approving: FakeApprovingAgent | null): PairingPorts {
  return {
    origin: ORIGIN, dropBox: box, timing: TIMING, seenDigests: new Set<string>(), scanIntervalMs: 250, getUserMedia: null,
    signInHere: noSignInHere,
    approvingAgent: (): FakeApprovingAgent => { if (approving === null) throw new Error('this device only joins'); return approving; },
    joiningAgent: (): FakeJoiningAgent => joining,
    accountDevices: (): AccountDevices => devices,
    decoder: (): never => { throw new Error('no camera here'); },
  };
}

const noDevices: AccountDevices = {
  standing: async (): Promise<DeviceStanding> => ({ role: 'Primary', deviceIdHex: null, identityFingerprint: 'fp', isLastDevice: false }),
  list: async (): Promise<{ role: DeviceRole; devices: AccountDevice[] }> => ({ role: 'Primary', devices: [PHONE] }),
  revoke: async (): Promise<Revoked> => { throw new Error('not asked here'); },
};

describe('a press on the device screens reaches the agent once', () => {
  it('confirms matching codes once, however often "they match" is pressed while the agent answers', async () => {
    const box: MemoryDropBox = memoryDropBox();
    const joining: FakeJoiningAgent = fakeJoiningAgent('phone', JOINED);
    const answer: Held = held();
    const confirm: FakeJoiningAgent['confirm'] = joining.confirm;
    joining.confirm = async (id: string): Promise<void> => { await answer.promise; return confirm(id); };
    const phone: PairingPorts = ports(box, joining, noDevices, null);
    const view: RenderHookResult<JoinView, unknown> = renderHook(() => useJoinFlow(phone, getDefaultSecuritySettings(), (): void => undefined));

    // As the flow tests do: the code is shown after a few turns, before the first wait for a hello.
    await act(async (): Promise<void> => { view.result.current.start('Phone'); await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); });
    const shown: JoinState | null = view.result.current.state;
    if (shown?.step !== 'showing') throw new Error(`no code shown: ${shown?.step}`);
    const laptop: ApproveFlow = new ApproveFlow({ signedInQuietly: (): Promise<boolean> => noSignInHere.quietly(0n), agent: fakeApprovingAgent('laptop', 'Phone'), dropBox: box, ownOrigin: ORIGIN, handover: false, seenDigests: new Set<string>(), timing: TIMING }, (): void => undefined);
    await act(async (): Promise<void> => { await laptop.scan(shown.qrText); await settle(); });
    expect(view.result.current.state?.step).toBe('comparing');

    act((): void => { view.result.current.answer(true); view.result.current.answer(true); });
    expect(view.result.current.answering).toBe(true);
    await act(async (): Promise<void> => { answer.release(); await settle(); });
    expect(joining.asked.filter((a: string): boolean => a === 'confirm')).toHaveLength(1);
    // The answer goes on to wait for the grant; the compare buttons are gone by then.
    expect(view.result.current.state?.step).not.toBe('comparing');
  });

  it('seals once on the approving device, however often "they match" is pressed while the agent answers', async () => {
    const box: MemoryDropBox = memoryDropBox();
    const approving: FakeApprovingAgent = fakeApprovingAgent('laptop', 'Phone');
    const answer: Held = held();
    const confirm: FakeApprovingAgent['confirm'] = approving.confirm;
    approving.confirm = async (id: string): ReturnType<FakeApprovingAgent['confirm']> => { await answer.promise; return confirm(id); };
    const laptop: PairingPorts = ports(box, fakeJoiningAgent('phone', JOINED), noDevices, approving);
    const view: RenderHookResult<ApproveView, unknown> = renderHook(() => useApproveFlow(laptop, 42n, false));
    const phone: JoinFlow = new JoinFlow({ agent: fakeJoiningAgent('phone', JOINED), dropBox: box, timing: TIMING }, (): void => undefined);

    const started: Promise<void> = phone.start('Phone', ORIGIN);
    await Promise.resolve(); await Promise.resolve(); await Promise.resolve();
    const shown: JoinState = phone.state;
    if (shown.step !== 'showing') throw new Error(`no code shown: ${shown.step}`);
    await act(async (): Promise<void> => { await view.result.current.scan(shown.qrText); await started; await settle(); });
    expect(view.result.current.state.step).toBe('comparing');

    act((): void => { view.result.current.answer(true); view.result.current.answer(true); });
    expect(view.result.current.answering).toBe(true);
    await act(async (): Promise<void> => { answer.release(); await settle(); });
    expect(approving.asked.filter((a: string): boolean => a === 'confirm')).toHaveLength(1);
    expect(view.result.current.answering).toBe(false);
  });

  it('revokes a device once, however often "remove" is pressed while the agent answers', async () => {
    const answer: Held = held();
    const revoked: string[] = [];
    const devices: AccountDevices = {
      ...noDevices,
      revoke: async (id: string): Promise<Revoked> => { revoked.push(id); await answer.promise; return { revocationEpoch: 1n, published: true, notPublished: null }; },
    };
    const laptop: PairingPorts = ports(memoryDropBox(), fakeJoiningAgent('phone', JOINED), devices, null);
    const view: RenderHookResult<AccountDevicesView, unknown> = renderHook(() => useAccountDevices(laptop, 42n));
    await act(async (): Promise<void> => { await settle(); });
    expect(view.result.current.busy).toBe(false);

    act((): void => { void view.result.current.revoke(PHONE); void view.result.current.revoke(PHONE); });
    expect(view.result.current.busy).toBe(true);
    await act(async (): Promise<void> => { answer.release(); await settle(); });
    expect(revoked).toEqual(['aa']);
    expect(view.result.current.busy).toBe(false);
  });
});
