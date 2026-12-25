/**
 * The dialog an approval is made in asks for the sign-in itself, with the pairing kept under it.
 * The agent and the drop box are the pairing fakes; here the agent wants a sign-in before it
 * seals, as the installed one does on a page that came back by itself.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { AgentRefusal } from '@/lib/device-pairing/agent-ask';
import { JoinFlow, type JoinState } from '@/lib/device-pairing/join-flow';
import { PAIRING_COPY } from '@/lib/device-pairing/pairing-copy';
import type { PairingTiming } from '@/lib/device-pairing/flow-common';
import type { SealedGrant } from '@/lib/device-pairing/pairing-agent';
import type { JoinProof } from '@/lib/sessions/attach-session';
import { fakeApprovingAgent, fakeJoiningAgent, memoryDropBox, type FakeApprovingAgent, type MemoryDropBox } from '@/test-utils/device-pairing-fakes';
import { AddDeviceDialog } from '../AddDeviceDialog';
import type { PairingPorts } from '../pairing-ports';

const ORIGIN: string = 'https://acme.example';
const RIGHT: string = 'right horse';
const TIMING: PairingTiming = { pollMs: 5, deadlineMs: 60_000, offlineMs: 5_000, now: (): number => Date.now(), wait: (ms: number): Promise<void> => new Promise<void>((r: () => void): void => { setTimeout(r, ms); }) };

interface World { agent: FakeApprovingAgent; proofs: JoinProof[] }

async function atTheDigits(): Promise<World> {
  const box: MemoryDropBox = memoryDropBox();
  const agent: FakeApprovingAgent = fakeApprovingAgent('laptop', 'Phone');
  const proofs: JoinProof[] = [];
  let signedIn: boolean = false;
  const seal: FakeApprovingAgent['confirm'] = agent.confirm;
  agent.confirm = async (id: string): Promise<SealedGrant> => { if (!signedIn) throw new AgentRefusal('sign in again here first', 'sign-in-needed'); return seal(id); };
  const ports: PairingPorts = {
    origin: ORIGIN, dropBox: box, timing: TIMING, seenDigests: new Set<string>(), scanIntervalMs: 50, getUserMedia: null,
    signInHere: {
      quietly: async (): Promise<boolean> => false,
      withProof: async (_cid: bigint, proof: JoinProof): Promise<void> => {
        proofs.push(proof);
        if (proof.password !== RIGHT) throw new Error('That password is not right.');
        signedIn = true;
      },
    },
    approvingAgent: () => agent,
    joiningAgent: (): never => { throw new Error('the approver joins nothing'); },
    accountDevices: (): never => { throw new Error('not here'); },
    decoder: () => Promise.reject(new Error('no camera here')),
  };
  const join: JoinFlow = new JoinFlow({ agent: fakeJoiningAgent('phone', { cid: 42n, username: 'alice', serverAddress: 's', primary: false }), dropBox: box, timing: TIMING }, (): void => undefined);
  const _joining: Promise<void> = join.start('Phone', ORIGIN);
  await vi.waitFor((): void => { expect(join.state.step).toBe('showing'); });
  render(<AddDeviceDialog ports={ports} cid={42n} username="alice" handover={false} open onOpenChange={(): void => undefined} />);
  fireEvent.change(await screen.findByLabelText(PAIRING_COPY.pasteLabel), { target: { value: (join.state as Extract<JoinState, { step: 'showing' }>).qrText } });
  fireEvent.click(screen.getByRole('button', { name: PAIRING_COPY.pasteSubmit }));
  fireEvent.click(await screen.findByTestId('pairing-codes-match'));
  await screen.findByTestId('confirm-its-you');
  return { agent, proofs };
}

const enter = async (password: string): Promise<void> => {
  fireEvent.change(screen.getByTestId('open-here-too-password'), { target: { value: password } });
  screen.getByTestId('open-here-too-submit').focus();
  await act(async (): Promise<void> => { fireEvent.click(screen.getByTestId('open-here-too-submit')); });
};

afterEach(cleanup);

describe('an approver the agent wants a sign-in from', () => {
  it('is told why, signs in in the same dialog, and the device is approved with no second "Match"', async () => {
    const w: World = await atTheDigits();
    expect(screen.getByTestId('confirm-its-you')).toHaveTextContent(PAIRING_COPY.signInWhy);
    expect(screen.getByTestId('open-here-too-password')).toHaveFocus();
    await enter(RIGHT);
    expect(await screen.findByTestId('pairing-approved')).toBeInTheDocument();
    expect(w.agent.sealed).toBe(1);
    expect(w.proofs.map((p: JoinProof) => p.password)).toEqual([RIGHT]);
  });

  it('hears that the password was wrong at the field, and can try again with the same pairing', async () => {
    const w: World = await atTheDigits();
    await enter('wrong');
    expect(screen.getByTestId('open-here-too-password')).toHaveFocus();
    expect(screen.getByRole('alert')).toHaveTextContent('That password is not right.');
    expect(w.agent.sealed).toBe(0);
    await enter(RIGHT);
    expect(await screen.findByTestId('pairing-approved')).toBeInTheDocument();
  });

  it('can go back to the same digits, where "Match" can be pressed again', async () => {
    await atTheDigits();
    await act(async (): Promise<void> => { fireEvent.click(screen.getByTestId('pairing-back-to-digits')); });
    expect(screen.getByTestId('pairing-short-code')).toBeInTheDocument();
    expect(screen.getByTestId('pairing-codes-match')).toBeEnabled();
  });
});
