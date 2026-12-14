/**
 * A sign-in window (pq-oauth's consent pop-up) pairs as a window, not a device: its join names the
 * app (`sign_in_window`, which its version-2 code commits to), the approver reads that app back
 * (`DeviceApproveShortCode.sign_in_window`), and its standing is a role of its own. The port is a
 * fake agent answering as the Rust one does.
 */
import { describe, expect, it } from 'vitest';
import type { AgentPort } from '@/lib/recovery/recovery-ports';
import { toBase64Url } from '@/lib/passkey/bytes';
import { getDefaultSecuritySettings } from '@/lib/security-utils';
import { approvingAgent, joiningAgent, pairingRefusalKind, type ApproveAnswer } from '../pairing-agent';
import { accountDevices } from '../account-devices';
import { PairingCodeRefusal, readPairingCode } from '../pairing-code';

type Fields = Record<string, unknown>;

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

const noWakeKey = async (): Promise<null> => null;
const offered = (_v: string, b: Fields): Fields[] => [{ DeviceJoinOffer: { cid: 0n, pairing_id: 'p', qr_text: 'q', offer_b64: 'AQ', digest_hex: 'ab', request_id: b.request_id } }];
const shortCode = (signInWindow: unknown) => (_v: string, b: Fields): Fields[] => [{ DeviceApproveShortCode: {
  cid: 5n, pairing_id: 'p', short_code: '123456', hello_b64: 'AQ', device_label: 'Sign-in for notes.example', sign_in_window: signInWindow, request_id: b.request_id,
} }];

describe('a sign-in window\'s join', () => {
  it('names the app it signs in for', async () => {
    const port: AgentPort & { sent: Fields[] } = fakePort(offered);
    await joiningAgent({ port, timeoutMs: 1000, kindOf: pairingRefusalKind }, getDefaultSecuritySettings(), noWakeKey, 'notes.example').begin('Sign-in for notes.example', 'https://work.avarok.net');
    expect(port.sent[0]).toMatchObject({ DeviceJoinBegin: { sign_in_window: 'notes.example', tenant_origin: 'https://work.avarok.net' } });
  });

  it('is never named for a device', async () => {
    const port: AgentPort & { sent: Fields[] } = fakePort(offered);
    await joiningAgent({ port, timeoutMs: 1000, kindOf: pairingRefusalKind }, getDefaultSecuritySettings(), noWakeKey, null).begin('Phone', 'https://work.avarok.net');
    expect((port.sent[0].DeviceJoinBegin as Fields).sign_in_window).toBeNull();
  });
});

describe('the approver\'s answer', () => {
  it('reads the app a window signs in for', async () => {
    const port: AgentPort & { sent: Fields[] } = fakePort(shortCode('notes.example'));
    const answer: ApproveAnswer = await approvingAgent({ port, timeoutMs: 1000, kindOf: pairingRefusalKind }, 5n).begin('q', new Uint8Array([1]), false);
    expect(answer.signInWindow).toBe('notes.example');
  });

  it.each([null, undefined])('reads a device when the agent names no app (%s)', async (none: null | undefined) => {
    const port: AgentPort & { sent: Fields[] } = fakePort(shortCode(none));
    const answer: ApproveAnswer = await approvingAgent({ port, timeoutMs: 1000, kindOf: pairingRefusalKind }, 5n).begin('q', new Uint8Array([1]), false);
    expect(answer.signInWindow).toBeNull();
  });
});

describe('a window\'s pairing code', () => {
  const digest: Uint8Array = new Uint8Array(32).fill(7);
  const codeWith = (version: number): string => `citadel-pair:1:${toBase64Url(new Uint8Array([version, ...digest]))}@https://work.avarok.net`;

  it('is read by the approver like a device\'s, its digest the drop box key', () => {
    expect(readPairingCode(codeWith(2), 'https://work.avarok.net').digestHex).toBe('07'.repeat(32));
    expect(readPairingCode(codeWith(1), 'https://work.avarok.net').digestHex).toBe('07'.repeat(32));
  });

  it('refuses a version it does not know', () => {
    expect(() => readPairingCode(codeWith(3), 'https://work.avarok.net')).toThrow(PairingCodeRefusal);
  });
});

describe('a window\'s standing', () => {
  const standingAs = (role: unknown) => (_v: string, b: Fields): Fields[] => [{ DeviceStanding: {
    cid: 3n, role, device_id_hex: 'd1', identity_fingerprint: 'aaaa', is_last_device: false, revocation_epoch: 0n, request_id: b.request_id,
  } }];

  it('is a role of its own', async () => {
    const port: AgentPort & { sent: Fields[] } = fakePort(standingAs('SignInWindow'));
    expect((await accountDevices({ port, timeoutMs: 1000, kindOf: pairingRefusalKind }, 3n).standing()).role).toBe('SignInWindow');
  });

  it('refuses a role the agent never names', async () => {
    const port: AgentPort & { sent: Fields[] } = fakePort(standingAs('toString'));
    await expect(accountDevices({ port, timeoutMs: 1000, kindOf: pairingRefusalKind }, 3n).standing()).rejects.toThrow(/unknown device role/);
  });
});
