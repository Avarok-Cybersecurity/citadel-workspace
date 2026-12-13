/**
 * A window signed in with a pairing's key withdraws its device before it signs out
 * (consent-withdraw.ts), and a typed sign-in withdraws nothing. Best effort: a refusal or silence
 * is reported and the sign-out still happens. The link is a fake agent answering as the Rust one does.
 */
import { describe, expect, it, vi } from 'vitest';
import type { AgentLink } from '../consent-sign-in';
import { connectionToEnd, signOutWindow, withdrawAnswerOf } from '../consent-withdraw';

type Fields = Record<string, unknown>;

/** Answers each request with what `respond` returns; silence (null) is a timeout. */
function fakeLink(respond: (request: Fields) => Fields | null): AgentLink & { sent: Fields[] } {
  const sent: Fields[] = [];
  return {
    sent,
    exchange: async <T,>(request: Fields, answerOf: (m: unknown) => T | undefined): Promise<T> => {
      sent.push(request);
      const reply: Fields | null = respond(request);
      const answer: T | undefined = reply === null ? undefined : answerOf(reply);
      if (answer === undefined) throw new Error('the agent did not answer');
      return answer;
    },
  };
}

const idOf = (request: Fields): unknown => (request.WithdrawOwnDevice as Fields).request_id;
const withdrawn = (request: Fields): Fields => ({ AccountDeviceWithdrawn: { cid: 7n, device_id_hex: 'ab12', request_id: idOf(request) } });
const refused = (request: Fields): Fields => ({ AccountDevicesFailure: { cid: 7n, message: 'a primary device cannot withdraw itself', request_id: idOf(request) } });

describe('signing a paired window out', () => {
  it('withdraws its device first, on the connection that names it, then signs out', async () => {
    const order: string[] = [];
    const link: AgentLink & { sent: Fields[] } = fakeLink((r: Fields): Fields => { order.push('withdraw'); return withdrawn(r); });
    const warn = vi.fn<(m: string) => void>();
    await signOutWindow(link, 7n, true, async (): Promise<void> => { order.push('disconnect'); }, warn, 1000);
    expect(link.sent).toEqual([{ WithdrawOwnDevice: { request_id: expect.any(String), cid: 7n } }]);
    expect(order).toEqual(['withdraw', 'disconnect']);
    expect(warn).not.toHaveBeenCalled();
  });

  it('reports a refusal in the agent\'s words and still signs out', async () => {
    const disconnect = vi.fn<() => Promise<void>>(async () => undefined);
    const warn = vi.fn<(m: string) => void>();
    await signOutWindow(fakeLink(refused), 7n, true, disconnect, warn, 1000);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('a primary device cannot withdraw itself'));
    expect(disconnect).toHaveBeenCalledTimes(1);
  });

  it('reports silence and still signs out', async () => {
    const disconnect = vi.fn<() => Promise<void>>(async () => undefined);
    const warn = vi.fn<(m: string) => void>();
    await signOutWindow(fakeLink((): null => null), 7n, true, disconnect, warn, 1000);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('did not answer'));
    expect(disconnect).toHaveBeenCalledTimes(1);
  });

  it('withdraws nothing for a typed sign-in, which is the account\'s own device', async () => {
    const link: AgentLink & { sent: Fields[] } = fakeLink(withdrawn);
    const disconnect = vi.fn<() => Promise<void>>(async () => undefined);
    await signOutWindow(link, 7n, false, disconnect, vi.fn<(m: string) => void>(), 1000);
    expect(link.sent).toEqual([]);
    expect(disconnect).toHaveBeenCalledTimes(1);
  });
});

describe('the withdrawal\'s answer', () => {
  it('is taken only under its own request id', () => {
    expect(withdrawAnswerOf({ AccountDeviceWithdrawn: { cid: 7n, device_id_hex: 'ab12', request_id: 'other' } }, 'mine')).toBeUndefined();
    expect(withdrawAnswerOf({ AccountDevicesFailure: { cid: 7n, message: 'no', request_id: 'other' } }, 'mine')).toBeUndefined();
    expect(withdrawAnswerOf({ AccountDeviceWithdrawn: { cid: 7n, device_id_hex: 'ab12', request_id: 'mine' } }, 'mine')).toEqual({ withdrawn: true, deviceIdHex: 'ab12' });
    expect(withdrawAnswerOf({ AccountDevicesFailure: { cid: 7n, message: 'no', request_id: 'mine' } }, 'mine')).toEqual({ withdrawn: false, message: 'no' });
  });
});

describe('the connection a closing window ends', () => {
  it('is the consent sign-in, withdrawn only when it used a pairing\'s key', () => {
    expect(connectionToEnd({ signedIn: 7n, pairedDevice: true, pairingSession: null })).toEqual({ cid: 7n, pairedDevice: true });
    expect(connectionToEnd({ signedIn: 7n, pairedDevice: false, pairingSession: null })).toEqual({ cid: 7n, pairedDevice: false });
  });

  it('is the pairing\'s own connection, withdrawn, when the window closes before its consent sign-in', () => {
    expect(connectionToEnd({ signedIn: null, pairedDevice: false, pairingSession: 42n })).toEqual({ cid: 42n, pairedDevice: true });
  });

  it('is nothing when the window never connected', () => {
    expect(connectionToEnd({ signedIn: null, pairedDevice: false, pairingSession: null })).toBeNull();
  });
});
