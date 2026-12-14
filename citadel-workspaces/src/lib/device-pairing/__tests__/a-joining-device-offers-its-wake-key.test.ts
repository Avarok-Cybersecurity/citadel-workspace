/**
 * A new device offers its service worker's wake key when it is paired (DeviceJoinBegin's
 * wake_key_b64), so the certificate it is given names that key; turning push on later registers
 * the very same key (subscribe.ts), which is what lets the server accept it. Where no push can
 * ever reach the browser none is offered, and a worker that cannot hand its key over stops the join.
 */
import { describe, expect, it } from 'vitest';
import type { AgentPort } from '@/lib/recovery/recovery-ports';
import { getDefaultSecuritySettings } from '@/lib/security-utils';
import { joiningAgent, pairingRefusalKind, type JoiningAgent } from '../pairing-agent';
import { canEverTakePush, pairingWakeKey } from '@/lib/push/pairing-wake-key';
import { enablePush } from '@/lib/push/subscribe';
import type { PushRequest } from '@/lib/push/server-answers';
import type { PushSupport } from '@/lib/push/support';
import { device, KEY, type RecordingDevice } from '@/lib/push/__tests__/push-device-fake';

type Fields = Record<string, unknown>;

/** An agent that answers DeviceJoinBegin with an offer, under the request's own id. */
function offeringAgent(): AgentPort & { sent: Fields[] } {
  const listeners: Set<(m: unknown) => void> = new Set();
  const sent: Fields[] = [];
  return {
    sent,
    send: async (request: Fields): Promise<void> => {
      sent.push(request);
      const body: Fields = request.DeviceJoinBegin as Fields;
      const offer: Fields = { DeviceJoinOffer: { cid: 0n, pairing_id: 'p', qr_text: 'citadel-pair:1:AQ@o', offer_b64: 'AQ', digest_hex: 'ab', request_id: body.request_id } };
      queueMicrotask((): void => { for (const l of listeners) l(offer); });
    },
    listen: (handler: (m: unknown) => void): (() => void) => { listeners.add(handler); return (): void => { listeners.delete(handler); }; },
  };
}

async function joinBegun(io: RecordingDevice): Promise<{ sent: Fields[]; begun: Promise<unknown> }> {
  const port: AgentPort & { sent: Fields[] } = offeringAgent();
  const agent: JoiningAgent = joiningAgent({ port, timeoutMs: 1000, kindOf: pairingRefusalKind }, getDefaultSecuritySettings(), (): Promise<Uint8Array | null> => pairingWakeKey(io), null);
  const begun: Promise<unknown> = agent.begin('Phone', 'https://acme.example');
  await begun.catch((): void => undefined);
  return { sent: port.sent, begun };
}

const offeredKey = (sent: Fields[]): unknown => (sent[0].DeviceJoinBegin as Fields).wake_key_b64;

describe('a joining device and its wake key', () => {
  it('offers the key the service worker holds, and push later registers that same key', async () => {
    const io: RecordingDevice = device();
    const { sent } = await joinBegun(io);
    expect(offeredKey(sent)).toHaveLength(1579);
    await enablePush(7n, KEY, io);
    const registered: PushRequest | undefined = io.asked.find((r: PushRequest) => typeof r !== 'string' && 'RegisterPushTarget' in r);
    if (registered === undefined || typeof registered === 'string' || !('RegisterPushTarget' in registered)) throw new Error('nothing registered');
    expect(registered.RegisterPushTarget.wake_key).toBe(offeredKey(sent));
  });

  it('offers none where no push can ever reach the browser, and still joins', async () => {
    for (const kind of ['unsupported', 'ios-too-old'] as const) {
      const io: RecordingDevice = device({ support: { kind } });
      const { sent, begun } = await joinBegun(io);
      await expect(begun).resolves.toMatchObject({ pairingId: 'p' });
      expect(offeredKey(sent)).toBeNull();
      expect(io.log).not.toContain('wake-key');
    }
  });

  it('offers it wherever push could work, once the person allows or installs', () => {
    const kinds: PushSupport['kind'][] = ['supported', 'denied', 'ios-needs-home-screen'];
    expect(kinds.map((kind: PushSupport['kind']): boolean => canEverTakePush({ kind }))).toEqual([true, true, true]);
  });

  it('stops the join, asking the agent nothing, when the worker cannot hand its key over', async () => {
    const io: RecordingDevice = device({ wakeKeyFails: true });
    const { sent, begun } = await joinBegun(io);
    await expect(begun).rejects.toThrow(/wake key/);
    expect(sent).toEqual([]);
  });
});
