/**
 * Settings -> Add a device, approving pq-oauth's consent pop-up: the agent says the offer is a
 * sign-in window for an app (DeviceApproveShortCode.sign_in_window), so the screen says it signs in
 * a window and adds no device, and shows nothing of a handover. A device's offer keeps its words.
 * Driven through the real AddDeviceDialog and ApproveFlow; the agents and drop box are the
 * deterministic stand-ins (test-utils/device-pairing-fakes.ts) and the code is pasted, as jsdom has no camera.
 */
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { JoinFlow, type JoinState } from '@/lib/device-pairing/join-flow';
import type { PairingTiming } from '@/lib/device-pairing/flow-common';
import { PAIRING_COPY } from '@/lib/device-pairing/pairing-copy';
import { fakeApprovingAgent, fakeJoiningAgent, memoryDropBox, noSignInHere, type MemoryDropBox } from '@/test-utils/device-pairing-fakes';
import { AddDeviceDialog } from '../AddDeviceDialog';
import type { PairingPorts } from '../pairing-ports';

const ORIGIN: string = location.origin;
const TIMING: PairingTiming = {
  pollMs: 50, deadlineMs: 60_000, offlineMs: 5_000, now: (): number => Date.now(),
  wait: (ms: number): Promise<void> => new Promise<void>((resolve: () => void): void => { setTimeout(resolve, ms); }),
};

function portsFor(box: MemoryDropBox, signInWindow: string | null): PairingPorts {
  return {
    origin: ORIGIN, dropBox: box, timing: TIMING, seenDigests: new Set<string>(), scanIntervalMs: 50, getUserMedia: null,
    signInHere: noSignInHere,
    approvingAgent: () => fakeApprovingAgent('laptop', signInWindow === null ? 'Phone' : `Sign-in for ${signInWindow}`, signInWindow),
    joiningAgent: (): never => { throw new Error('the approver joins nothing'); },
    accountDevices: (): never => { throw new Error('not here'); },
    decoder: () => Promise.reject(new Error('no camera here')),
  };
}

/** The other side shows its code: a window's offer waits in the drop box under it. */
async function offerShown(box: MemoryDropBox): Promise<string> {
  const join: JoinFlow = new JoinFlow({ agent: fakeJoiningAgent('popup', { cid: 4n, username: 'ana', serverAddress: 's', primary: false }), dropBox: box, timing: TIMING }, (): void => undefined);
  const _started: Promise<void> = join.start('Sign-in for notes.example', ORIGIN).catch((): void => undefined);
  for (let i: number = 0; i < 20 && join.state.step !== 'showing'; i += 1) await Promise.resolve();
  const s: JoinState = join.state;
  if (s.step !== 'showing') throw new Error(`no code shown: ${s.step}`);
  return s.qrText;
}

async function comparing(signInWindow: string | null, handover: boolean): Promise<void> {
  const box: MemoryDropBox = memoryDropBox();
  const code: string = await offerShown(box);
  render(<AddDeviceDialog ports={portsFor(box, signInWindow)} cid={5n} username="alice" handover={handover} open onOpenChange={(): void => undefined} />);
  // No camera here, so the paste form is open from the first.
  fireEvent.change(await screen.findByTestId('pairing-paste'), { target: { value: code } });
  fireEvent.click(screen.getByTestId('pairing-paste-submit'));
  await screen.findByTestId('pairing-compare');
}

describe('approving a sign-in window', () => {
  it('says it signs in a window for the app and adds no device', async () => {
    await comparing('notes.example', false);
    expect(screen.getByText('This signs in a window for notes.example. It doesn\'t add a device.')).toBeInTheDocument();
    expect(screen.queryByText(/calls itself/)).toBeNull();
  });

  it('shows nothing of a handover, which a window is never given', async () => {
    await comparing('notes.example', true);
    expect(screen.queryByText(PAIRING_COPY.handoverWarning)).toBeNull();
    expect(screen.queryByText(PAIRING_COPY.handoverTitle)).toBeNull();
    expect(screen.getByText(PAIRING_COPY.addTitle)).toBeInTheDocument();
  });
});

describe('approving a device', () => {
  it('keeps the device\'s own words and the handover\'s warning', async () => {
    await comparing(null, true);
    expect(screen.getByText(PAIRING_COPY.asking('Phone'))).toBeInTheDocument();
    expect(screen.queryByText(/signs in a window/)).toBeNull();
    expect(screen.getByText(PAIRING_COPY.handoverWarning)).toBeInTheDocument();
  });
});
