/**
 * The device screens get their ports from browserPairingPorts(), the composition root the app
 * uses (DevicesSettings, LoginWithDevice). This drives a join through that very value: the wake
 * key the service worker holds must reach the agent's DeviceJoinBegin, the agent must be reached
 * over the page's socket and answered over the app's bus, and the drop box must be this site's.
 *
 * Only the browser's own I/O is stood in for, each at its outermost edge:
 * - the page's socket (websocketService.sendRequest): there is no agent in a unit test; the stand-in
 *   answers as the Rust agent does, on the app's real event bus;
 * - the service worker registration (navigator.serviceWorker, PushManager, Notification): jsdom has
 *   none; the stand-in worker answers the real wake-key message over a real MessageChannel;
 * - fetch: there is no drop box server here; the stand-in records the request and answers 201.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getDefaultSecuritySettings } from '@/lib/security-utils';
import { toBase64Url } from '@/lib/passkey/bytes';
import { WAKE_KEY_LENGTH, WAKE_KEY_MESSAGE_TYPE } from '@/lib/push/wake-key';
import type { JoinOffer } from '@/lib/device-pairing/pairing-agent';
import { browserPairingPorts } from '../browser-pairing-ports';
import type { PairingPorts } from '../pairing-ports';

type Fields = Record<string, unknown>;

const sentToAgent: Fields[] = vi.hoisted((): Fields[] => []);

vi.mock('@/lib/websocket-service', async () => {
  const { eventEmitter: bus } = await import('@/lib/event-emitter');
  const answer = (request: Fields): void => {
    const begin: Fields | undefined = request.DeviceJoinBegin as Fields | undefined;
    if (begin === undefined) return;
    const offer: Fields = { DeviceJoinOffer: { cid: 0n, pairing_id: 'p1', qr_text: 'citadel-pair:1:AQ@o', offer_b64: 'AQ', digest_hex: 'ab', request_id: begin.request_id } };
    queueMicrotask((): void => { bus.emit('websocket-message', offer); });
  };
  return {
    websocketService: {
      sendRequest: async (request: Fields): Promise<void> => { sentToAgent.push(request); answer(request); },
      sendWorkspaceRequest: async (): Promise<void> => { throw new Error('no workspace request is part of a join'); },
    },
  };
});

const WORKER_KEY: Uint8Array = new Uint8Array(WAKE_KEY_LENGTH).map((_: number, i: number): number => (i * 7) & 0xff);

/** A service worker that answers the wake-key message as public/push-sw.js does. */
function installServiceWorker(asked: string[]): void {
  const active: Pick<ServiceWorker, 'postMessage'> = {
    postMessage: (message: { type: string }, transfer: Transferable[] | StructuredSerializeOptions = []): void => {
      asked.push(message.type);
      const port: MessagePort = (transfer as Transferable[])[0] as MessagePort;
      if (message.type === WAKE_KEY_MESSAGE_TYPE) port.postMessage({ publicKey: WORKER_KEY });
    },
  };
  Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: { getRegistration: async () => ({ active }) } });
  Object.defineProperty(window, 'PushManager', { configurable: true, value: function PushManager(): void {} });
  Object.defineProperty(window, 'Notification', { configurable: true, value: { permission: 'default' } });
}

function removeServiceWorker(): void {
  for (const [target, name] of [[navigator, 'serviceWorker'], [window, 'PushManager'], [window, 'Notification']] as const) {
    Reflect.deleteProperty(target, name);
  }
}

describe('the app pairs through its own ports', () => {
  const asked: string[] = [];
  const fetched: { url: string; method: string }[] = [];

  beforeEach((): void => {
    sentToAgent.length = 0;
    asked.length = 0;
    fetched.length = 0;
    installServiceWorker(asked);
    vi.stubGlobal('fetch', async (url: string, init: RequestInit): Promise<Response> => {
      fetched.push({ url, method: String(init.method) });
      return new Response(null, { status: 201 });
    });
  });

  afterEach((): void => {
    vi.unstubAllGlobals();
    removeServiceWorker();
  });

  it('a join offers the service worker\'s wake key to the agent, over the page\'s socket', async () => {
    const ports: PairingPorts = browserPairingPorts();
    const offer: JoinOffer = await ports.joiningAgent(getDefaultSecuritySettings()).begin('Phone', ports.origin);

    expect(offer).toMatchObject({ pairingId: 'p1' });
    expect(asked).toEqual([WAKE_KEY_MESSAGE_TYPE]);
    expect(sentToAgent).toHaveLength(1);
    const begin: Fields = sentToAgent[0].DeviceJoinBegin as Fields;
    expect(begin.wake_key_b64).toBe(toBase64Url(WORKER_KEY));
    expect(begin.tenant_origin).toBe(location.origin);
    // The app joins as a device the account keeps, never as a sign-in window.
    expect(begin.sign_in_window).toBeNull();
  });

  it('the drop box it hands the screens is this site\'s', async () => {
    const ports: PairingPorts = browserPairingPorts();
    await ports.dropBox.put('ab', 'offer', new Uint8Array([1]));

    expect(fetched).toEqual([{ url: `${location.origin}/pair/v1/ab/offer`, method: 'PUT' }]);
  });
});
