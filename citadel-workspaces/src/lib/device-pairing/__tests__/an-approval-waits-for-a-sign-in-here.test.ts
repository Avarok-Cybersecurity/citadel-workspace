/**
 * An agent that wants the person to have signed in on this page before a device is given the
 * account answers a step with `SignInNeeded`, and keeps the pairing. The approval waits for the
 * sign-in and goes on with the pairing already begun.
 *
 * The agent under test answers on the wire, through the page's own request code (pairing-agent.ts);
 * only the port to it is a stand-in, since no agent runs in a unit test.
 */
import { describe, expect, it } from 'vitest';
import { ApproveFlow, type ApproveState } from '../approve-flow';
import { JoinFlow, type JoinState } from '../join-flow';
import { approvingAgent, pairingRefusalKind, type ApprovingAgent } from '../pairing-agent';
import type { PairingTiming } from '../flow-common';
import type { AgentPort } from '@/lib/recovery/recovery-ports';
import { fromBase64Url, toBase64Url } from '@/lib/passkey/bytes';
import { fakeApprovingAgent, fakeJoiningAgent, memoryDropBox, type FakeApprovingAgent, type MemoryDropBox } from '@/test-utils/device-pairing-fakes';

type Fields = Record<string, unknown>;
type Asks = 'nothing' | 'at-begin' | 'at-confirm';
const ORIGIN: string = 'https://acme.example';
const CID: bigint = 42n;

interface Rig {
  flow: ApproveFlow; join: JoinFlow; box: MemoryDropBox; wire: string[]; agent: FakeApprovingAgent;
  quiet: { answers: boolean; tries: number; meanwhile: () => void }; signIn: () => void;
}

const settle: () => Promise<void> = async (): Promise<void> => { for (let i: number = 0; i < 30; i++) await Promise.resolve(); };

function rig(asks: Asks, quietly: boolean = false): Rig {
  const agent: FakeApprovingAgent = fakeApprovingAgent('laptop', 'Phone');
  const box: MemoryDropBox = memoryDropBox();
  const wire: string[] = [];
  let signedIn: boolean = asks === 'nothing';
  let hear: (message: unknown) => void = (): void => undefined;
  const port: AgentPort = {
    listen: (listener: (message: unknown) => void): (() => void) => { hear = listener; return (): void => undefined; },
    send: async (request: Fields): Promise<void> => {
      const [variant, body]: [string, Fields] = Object.entries(request)[0] as [string, Fields];
      wire.push(variant === 'DeviceApproveConfirm' ? `${variant} ${String(body.codes_match)}` : variant);
      const answerWith = (name: string, fields: Fields): void => { const to: typeof hear = hear; queueMicrotask((): void => to({ [name]: { request_id: body.request_id, cid: CID, ...fields } })); };
      const handsOut: boolean = variant === 'DeviceApproveBegin' ? asks === 'at-begin' : asks === 'at-confirm' && body.codes_match === true;
      if (handsOut && !signedIn) return answerWith('DevicePairingFailure', { message: 'sign in again here first', reason: 'SignInNeeded' });
      if (variant === 'DeviceApproveBegin') {
        const a: Awaited<ReturnType<typeof agent.begin>> = await agent.begin(String(body.qr_text), fromBase64Url(String(body.offer_b64)) as Uint8Array, body.handover === true);
        return answerWith('DeviceApproveShortCode', { pairing_id: a.pairingId, short_code: a.shortCode, hello_b64: toBase64Url(a.hello), device_label: a.deviceLabel });
      }
      if (body.codes_match !== true) return agent.decline(String(body.pairing_id));
      const g: Awaited<ReturnType<typeof agent.confirm>> = await agent.confirm(String(body.pairing_id));
      return answerWith('DeviceApproveGrant', { grant_b64: toBase64Url(g.grant), device_id_hex: g.deviceIdHex });
    },
  };
  let t: number = 0;
  const timing: PairingTiming = { pollMs: 2000, deadlineMs: 600_000, offlineMs: 30_000, now: (): number => t, wait: (ms: number): Promise<void> => new Promise<void>((r: () => void): void => { t += ms; setTimeout(r, 0); }) };
  const quiet: Rig['quiet'] = { answers: quietly, tries: 0, meanwhile: (): void => undefined };
  const approving: ApprovingAgent = approvingAgent({ port, timeoutMs: 1000, kindOf: pairingRefusalKind }, CID);
  const flow: ApproveFlow = new ApproveFlow({
    agent: approving, dropBox: box, ownOrigin: ORIGIN, handover: false, seenDigests: new Set<string>(), timing,
    signedInQuietly: async (): Promise<boolean> => { quiet.tries += 1; quiet.meanwhile(); signedIn ||= quiet.answers; return quiet.answers; },
  }, (): void => undefined);
  const join: JoinFlow = new JoinFlow({ agent: fakeJoiningAgent('phone', { cid: CID, username: 'alice', serverAddress: 'acme.example:443', primary: false }), dropBox: box, timing }, (): void => undefined);
  return { flow, join, box, wire, agent, quiet, signIn: (): void => { signedIn = true; } };
}

async function scanned(r: Rig): Promise<void> {
  const _joining: Promise<void> = r.join.start('Phone', ORIGIN);
  await settle();
  const shown: JoinState = r.join.state;
  if (shown.step !== 'showing') throw new Error(`no code shown: ${shown.step}`);
  const _scan: Promise<boolean> = r.flow.scan(shown.qrText);
  await settle();
}

const step = (r: Rig): ApproveState['step'] => r.flow.state.step;

describe('an approval the agent wants a sign-in for', () => {
  it('asks when the code is read, and goes on with the same code once the person signed in', async () => {
    const r: Rig = rig('at-begin');
    await scanned(r);
    expect(r.flow.state).toEqual({ step: 'sign-in-needed', compared: null });
    r.signIn();
    r.flow.signedIn();
    await settle();
    expect(step(r)).toBe('comparing');
    expect(r.wire).toEqual(['DeviceApproveBegin', 'DeviceApproveBegin']);
    expect(r.box.calls.filter((c) => c.method === 'PUT').map((c) => c.slot)).toEqual(['offer', 'hello']);
  });

  it('asks after "Match", and seals the pairing already begun once the person signed in', async () => {
    const r: Rig = rig('at-confirm');
    await scanned(r);
    const _answered: Promise<void> = r.flow.answer(true);
    await settle();
    expect(step(r)).toBe('sign-in-needed');
    expect(r.agent.sealed).toBe(0);
    r.signIn();
    r.flow.signedIn();
    await settle();
    expect(step(r)).toBe('sent');
    expect(r.agent.sealed).toBe(1);
  });

  it('goes back to the digits, with the pairing kept, when the person would rather not sign in yet', async () => {
    const r: Rig = rig('at-confirm');
    await scanned(r);
    const before: ApproveState = r.flow.state;
    const answered: Promise<void> = r.flow.answer(true);
    await settle();
    r.flow.backToDigits();
    await answered;
    expect(r.flow.state).toEqual(before);
    expect(r.wire).not.toContain('DeviceApproveConfirm false');
    r.signIn();
    await r.flow.answer(true);
    expect(step(r)).toBe('sent');
  });

  it('asks nobody when this browser is already allowed into the account', async () => {
    const r: Rig = rig('at-begin', true);
    await scanned(r);
    expect(step(r)).toBe('comparing');
    expect(r.quiet.tries).toBe(1);
  });

  it('asks nothing, and tries nothing, of an agent that does not want a sign-in', async () => {
    const r: Rig = rig('nothing');
    await scanned(r);
    await r.flow.answer(true);
    expect(step(r)).toBe('sent');
    expect(r.quiet.tries).toBe(0);
  });

  it('ends the pairing at the agent when the dialog is closed at the question', async () => {
    const r: Rig = rig('at-confirm');
    await scanned(r);
    const answered: Promise<void> = r.flow.answer(true);
    await settle();
    r.flow.cancel();
    await answered;
    await settle();
    expect(r.flow.state).toMatchObject({ step: 'stopped', stop: 'cancelled' });
    expect(r.wire.at(-1)).toBe('DeviceApproveConfirm false');
    expect(r.agent.sealed).toBe(0);
  });

  it('seals nothing when the dialog is closed while the browser signs in quietly', async () => {
    const r: Rig = rig('at-confirm', true);
    await scanned(r);
    r.quiet.meanwhile = (): void => r.flow.cancel();
    await r.flow.answer(true);
    expect(r.flow.state).toMatchObject({ step: 'stopped', stop: 'cancelled' });
    expect(r.agent.sealed).toBe(0);
  });

  it('stops, rather than asking for ever, when the agent still wants a sign-in after one', async () => {
    const r: Rig = rig('at-begin');
    await scanned(r);
    r.flow.signedIn();
    await settle();
    expect(r.flow.state).toMatchObject({ step: 'stopped', stop: 'agent' });
  });
});
