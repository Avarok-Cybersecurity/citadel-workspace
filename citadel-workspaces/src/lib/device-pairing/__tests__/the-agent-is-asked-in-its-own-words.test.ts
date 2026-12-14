/**
 * The pairing and device requests on the agent's wire: each variant name and field as the
 * agent's types declare them (device_pairing.rs, account_devices.rs), blobs as base64url, an
 * answer taken only under its own request id, and a refusal in the agent's own words.
 * The port is a fake agent that answers as the Rust one does.
 */
import { describe, it, expect } from 'vitest';
import type { AgentPort } from '@/lib/recovery/recovery-ports';
import { approvingAgent, joiningAgent, pairingRefusalKind, type ApprovingAgent, type Enrolled, type JoinOffer } from '../pairing-agent';
import { accountDevices, type AccountDevices } from '../account-devices';
import { AgentRefusal } from '../agent-ask';
import { stopOf } from '../flow-common';
import { getDefaultSecuritySettings, type SessionSecuritySettings } from '@/lib/security-utils';

type Fields = Record<string, unknown>;
type FakePort = AgentPort & { sent: Fields[] };

function fakePort(answer: (variant: string, body: Fields) => Fields[]): AgentPort & { sent: Fields[] } {
  const listeners: Set<(m: unknown) => void> = new Set();
  const sent: Fields[] = [];
  return {
    sent,
    send: async (request: Fields): Promise<void> => {
      sent.push(request);
      const [variant, body] = Object.entries(request)[0] as [string, Fields];
      queueMicrotask((): void => { for (const m of answer(variant, body)) for (const l of listeners) l(m); });
    },
    listen: (handler: (m: unknown) => void): (() => void) => { listeners.add(handler); return (): void => { listeners.delete(handler); }; },
  };
}

const ID: string = '0e3c2f4a-2b1d-4c55-9a77-0f1e2d3c4b5a';
/** A browser no push reaches: the join offers no wake key (a-joining-device-offers-its-wake-key.test.ts has the key). */
const noWakeKey = async (): Promise<null> => null;

describe('the pairing requests', () => {
  it('begins a join with the label and origin, and reads the offer as bytes', async () => {
    const port: FakePort = fakePort((_v: string, b: Fields): Fields[] => [
      { DeviceJoinOffer: { cid: 0n, pairing_id: ID, qr_text: 'citadel-pair:1:x@o', offer_b64: 'AQID', digest_hex: 'ab', request_id: 'someone-else' } },
      { Response: { DeviceJoinOffer: { cid: 0n, pairing_id: ID, qr_text: 'citadel-pair:1:AQ@o', offer_b64: 'BAUG', digest_hex: 'cd', request_id: b.request_id } } },
    ]);
    const offer: JoinOffer = await joiningAgent({ port, timeoutMs: 1000, kindOf: pairingRefusalKind }, getDefaultSecuritySettings(), noWakeKey, null).begin('Phone', 'https://acme.example');
    expect(port.sent).toEqual([{ DeviceJoinBegin: { request_id: expect.any(String), label: 'Phone', tenant_origin: 'https://acme.example', wake_key_b64: null, sign_in_window: null } }]);
    expect(offer).toEqual({ pairingId: ID, qrText: 'citadel-pair:1:AQ@o', offer: new Uint8Array([4, 5, 6]), digestHex: 'cd' });
  });

  it('hands the grant over as base64url with the sign-in settings, and reads the account it joined', async () => {
    const settings: SessionSecuritySettings = getDefaultSecuritySettings();
    const port: FakePort = fakePort((_v: string, b: Fields): Fields[] => [
      { DeviceJoined: { cid: 9n, username: 'alice', server_addr: 's:1', primary: true, handover_proof_b64: 'BwgJ', request_id: b.request_id } },
      { ConnectSuccess: { cid: 9n, request_id: b.request_id } },
    ]);
    const enrolled: Enrolled = await joiningAgent({ port, timeoutMs: 1000, kindOf: pairingRefusalKind }, settings, noWakeKey, null).grant(ID, new Uint8Array([251, 255]));
    expect(port.sent[0]).toEqual({ DeviceJoinGrant: { request_id: expect.any(String), pairing_id: ID, grant_b64: '-_8', session_security_settings: settings, server_password: null } });
    expect(enrolled.joined).toEqual({ cid: 9n, username: 'alice', serverAddress: 's:1', primary: true, handoverProof: new Uint8Array([7, 8, 9]) });
    await expect(enrolled.signedIn).resolves.toBeUndefined();
  });

  it('says yes and no with codes_match, and only a yes waits for the sealed grant', async () => {
    const port: FakePort = fakePort((v: string, b: Fields): Fields[] => (v === 'DeviceApproveConfirm' && b.codes_match === true
      ? [{ DeviceApproveGrant: { cid: 5n, pairing_id: ID, grant_b64: 'AQ', device_id_hex: 'ff', request_id: b.request_id } }] : []));
    const agent: ApprovingAgent = approvingAgent({ port, timeoutMs: 1000, kindOf: pairingRefusalKind }, 5n);
    await agent.decline(ID);
    expect(await agent.confirm(ID)).toEqual({ grant: new Uint8Array([1]), deviceIdHex: 'ff' });
    expect(port.sent.map((r: Fields) => r.DeviceApproveConfirm)).toEqual([
      { request_id: expect.any(String), cid: 5n, pairing_id: ID, codes_match: false },
      { request_id: expect.any(String), cid: 5n, pairing_id: ID, codes_match: true },
    ]);
  });

  it('is signed in only once the agent\'s own sign-in succeeds, and names the one-device refusal', async () => {
    const refusedSignIn: FakePort = fakePort((_v: string, b: Fields): Fields[] => [
      { DeviceJoined: { cid: 9n, username: 'alice', server_addr: 's:1', primary: false, request_id: b.request_id } },
      { ConnectFailure: { cid: 9n, message: 'Session Already Connected, or, is in the process of disconnection', request_id: b.request_id } },
    ]);
    const enrolled: Enrolled = await joiningAgent({ port: refusedSignIn, timeoutMs: 1000, kindOf: pairingRefusalKind }, getDefaultSecuritySettings(), noWakeKey, null)
      .grant(ID, new Uint8Array([1]));
    expect(enrolled.joined.handoverProof).toBeNull();
    const refused: unknown = await enrolled.signedIn.catch((e: unknown) => e);
    expect(refused).toBeInstanceOf(AgentRefusal);
    expect((refused as AgentRefusal).kind).toBe('signed-in-elsewhere');
    expect(stopOf(refused).stop).toBe('signed-in-elsewhere');
  });

  it('names the sign-in policy that forbids adding a device (694)', async () => {
    const port: FakePort = fakePort((_v: string, b: Fields): Fields[] => [{ DevicePairingFailure: { cid: 5n, pairing_id: ID, message: "the server issued no enrolment: This account's sign-in policy needs its password and a security key; a device alone cannot sign in", request_id: b.request_id } }]);
    const refused: unknown = await approvingAgent({ port, timeoutMs: 1000, kindOf: pairingRefusalKind }, 5n).confirm(ID).catch((e: unknown) => e);
    expect(stopOf(refused).stop).toBe('policy-needs-key');
    expect(pairingRefusalKind('error 694')).toBe('policy-needs-key');
    expect(pairingRefusalKind('the grant does not open')).toBe('refused');
  });

  it('names an account of that name already held on this device', async () => {
    const port: FakePort = fakePort((_v: string, b: Fields): Fields[] => [{ DevicePairingFailure: { cid: 0n, pairing_id: ID, message: 'this device already holds an account named alice', request_id: b.request_id } }]);
    const refused: unknown = await joiningAgent({ port, timeoutMs: 1000, kindOf: pairingRefusalKind }, getDefaultSecuritySettings(), noWakeKey, null)
      .grant(ID, new Uint8Array([1])).catch((e: unknown) => e);
    expect(stopOf(refused).stop).toBe('account-already-here');
  });

  it('hands the root over with the new primary\'s proof, and reads the device this one becomes', async () => {
    const port: FakePort = fakePort((_v: string, b: Fields): Fields[] => [{ DeviceHandedOver: { cid: 5n, pairing_id: ID, device_id_hex: 'ab'.repeat(16), request_id: b.request_id } }]);
    expect(await approvingAgent({ port, timeoutMs: 1000, kindOf: pairingRefusalKind }, 5n).handoverComplete(ID, new Uint8Array([7, 8, 9]))).toBe('ab'.repeat(16));
    expect(port.sent[0]).toEqual({ DeviceHandoverComplete: { request_id: expect.any(String), cid: 5n, pairing_id: ID, proof_b64: 'BwgJ' } });
  });

  it('refuses a primary the agent made with no proof for the old one', async () => {
    const port: FakePort = fakePort((_v: string, b: Fields): Fields[] => [
      { DeviceJoined: { cid: 9n, username: 'alice', server_addr: 's:1', primary: true, handover_proof_b64: null, request_id: b.request_id } },
      { ConnectSuccess: { cid: 9n, request_id: b.request_id } },
    ]);
    const refused: unknown = await joiningAgent({ port, timeoutMs: 1000, kindOf: pairingRefusalKind }, getDefaultSecuritySettings(), noWakeKey, null)
      .grant(ID, new Uint8Array([1])).catch((e: unknown) => e);
    expect(refused).toBeInstanceOf(AgentRefusal);
  });

  it('reports the agent\'s refusal in its own words', async () => {
    const port: FakePort = fakePort((_v: string, b: Fields): Fields[] => [{ DevicePairingFailure: { cid: 5n, pairing_id: null, message: 'this offer was already answered', request_id: b.request_id } }]);
    const refused: unknown = await approvingAgent({ port, timeoutMs: 1000, kindOf: pairingRefusalKind }, 5n).begin('q', new Uint8Array([1]), false).catch((e: unknown) => e);
    expect(refused).toBeInstanceOf(AgentRefusal);
    expect((refused as Error).message).toBe('this offer was already answered');
    expect(port.sent[0]).toEqual({ DeviceApproveBegin: { request_id: expect.any(String), cid: 5n, qr_text: 'q', offer_b64: 'AQ', handover: false } });
  });
});

describe('the device requests', () => {
  it('reads standing, the list and a revoke', async () => {
    const port: FakePort = fakePort((v: string, b: Fields): Fields[] => {
      if (v === 'GetDeviceStanding') return [{ DeviceStanding: { cid: 3n, role: 'Primary', device_id_hex: undefined, identity_fingerprint: 'aaaa', is_last_device: true, revocation_epoch: 0n, request_id: b.request_id } }];
      if (v === 'ListAccountDevices') return [{ AccountDevices: { cid: 3n, role: 'Primary', devices: [{ device_id_hex: 'd1', label: 'Phone', fingerprint: 'f', certified_at_s: 10n, revoked: false }], request_id: b.request_id } }];
      return [{ AccountDeviceRevoked: { cid: 3n, device_id_hex: b.device_id_hex, revocation_epoch: 2n, published: false, not_published: 'older server', request_id: b.request_id } }];
    });
    const devices: AccountDevices = accountDevices({ port, timeoutMs: 1000, kindOf: pairingRefusalKind }, 3n);
    expect(await devices.standing()).toEqual({ role: 'Primary', deviceIdHex: null, identityFingerprint: 'aaaa', isLastDevice: true });
    expect((await devices.list()).devices).toEqual([{ device_id_hex: 'd1', label: 'Phone', fingerprint: 'f', certified_at_s: 10n, revoked: false }]);
    expect(await devices.revoke('d1')).toEqual({ revocationEpoch: 2n, published: false, notPublished: 'older server' });
    expect(port.sent[2]).toEqual({ RevokeAccountDevice: { request_id: expect.any(String), cid: 3n, device_id_hex: 'd1' } });
  });
});
