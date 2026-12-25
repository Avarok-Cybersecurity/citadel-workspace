/**
 * What the agent says about a wake key it will not vouch for yet, on the wire: the refusal's
 * reason reaches the page, a browser that holds the account's token shows it and asks nobody,
 * and a sign-in that comes later finishes what waited.
 *
 * Only the edges are stood in for: the agent (its answers, over the app's real event bus), the
 * browser's push device and IndexedDB. The certificate, join-token and lifecycle code are real.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { eventEmitter } from '@/lib/event-emitter';
import { registerConversationSender } from '@/lib/agent-conversations/sender';
import { rememberJoin, type JoinTokenStorage } from '@/lib/sessions/join-token';
import { deviceCertificate, SignInNeeded } from '../device-certificate';
import { startPushReconcile } from '../browser-lifecycle';
import { waitsForSignIn } from '../lifecycle-store';
import { device, type RecordingDevice } from './push-device-fake';

type Fields = Record<string, unknown>;
const CID: bigint = 7n;
const ID: string = '0123456789abcdef0123456789abcdef';
interface World { asked: string[]; signedIn: boolean; honours: boolean; kept: Map<string, unknown>; io: unknown }
const world: World = vi.hoisted((): World => ({ asked: [], signedIn: false, honours: true, kept: new Map<string, unknown>(), io: null }));

const storage: JoinTokenStorage = {
  get: async (key: string): Promise<unknown> => world.kept.get(key),
  put: async (key: string, value: unknown): Promise<void> => { world.kept.set(key, value); },
  delete: async (key: string): Promise<void> => { world.kept.delete(key); },
};
vi.mock('@/lib/storage-utils', async (original: <T>() => Promise<T>): Promise<object> => ({
  ...(await original<object>()),
  dbGet: async (_db: unknown, key: string): Promise<unknown> => world.kept.get(key),
  dbPut: async (_db: unknown, key: string, value: unknown): Promise<void> => { world.kept.set(key, value); },
  dbDelete: async (_db: unknown, key: string): Promise<void> => { world.kept.delete(key); },
}));
vi.mock('../push-browser', () => ({ get browserPushIO(): unknown { return world.io; } }));
vi.mock('@/lib/websocket-service', () => ({ websocketService: { sendRequest: (request: Fields): Promise<void> => agent(request) } }));
vi.mock('@/lib/connection/service', () => ({ connectionManager: { getTabSelectedSession: async (): Promise<null> => null } }));

async function agent(request: Fields): Promise<void> {
  const [variant, body]: [string, Fields] = Object.entries(request)[0] as [string, Fields];
  const command: Fields | undefined = body.management_command as Fields | undefined;
  world.asked.push(command ? Object.keys(command)[0] : variant);
  const say = (name: string, fields: Fields): void => queueMicrotask((): void => { eventEmitter.emit('websocket-message', { [name]: { request_id: body.request_id, cid: CID, ...fields } }); });
  if (variant === 'GetDeviceStanding') return say('DeviceStanding', { role: 'Primary' });
  if (command) {
    if (!world.honours) return say('ConnectionManagementFailure', { error: 'session token is not valid any more' });
    world.signedIn = true;
    return say('SessionAttached', { role: 'Peer', token: Uint8Array.of(1) });
  }
  if (!world.signedIn) return say('AccountDevicesFailure', { message: 'finished at your next sign-in here', reason: 'SignInNeeded' });
  return say('DeviceCertificate', { device_id_hex: ID, certificate_b64: 'Q0VSVA' });
}

const settle: () => Promise<void> = (): Promise<void> => new Promise<void>((r: () => void): void => { setTimeout(r, 20); });

beforeEach((): void => {
  Object.assign(world, { signedIn: false, honours: true });
  world.asked.length = 0;
  world.kept.clear();
  registerConversationSender(agent);
});

describe('a wake key the agent will not vouch for yet', () => {
  it('is refused with the reason, and nobody is asked, when this browser holds no token', async () => {
    await expect(deviceCertificate(CID, 'BwcH')).rejects.toBeInstanceOf(SignInNeeded);
    expect(world.asked).toEqual(['GetDeviceStanding', 'CertifyWakeKey']);
  });

  it('is vouched for at once when this browser holds the account\'s token', async () => {
    await rememberJoin(storage, CID, Uint8Array.of(5));
    expect(await deviceCertificate(CID, 'BwcH')).toEqual({ deviceId: ID, certificate: 'Q0VSVA' });
    expect(world.asked).toEqual(['GetDeviceStanding', 'CertifyWakeKey', 'AttachSession', 'CertifyWakeKey']);
  });

  it('keeps waiting when the token is no longer honoured', async () => {
    world.honours = false;
    await rememberJoin(storage, CID, Uint8Array.of(5));
    await expect(deviceCertificate(CID, 'BwcH')).rejects.toBeInstanceOf(SignInNeeded);
  });
});

describe('a sign-in with the workspace open', () => {
  let stop: () => void = (): void => undefined;
  afterEach((): void => { stop(); Reflect.deleteProperty(navigator, 'serviceWorker'); });

  it.each(['ConnectSuccess', 'SessionAttached'])('finishes what waited for it (%s), and only until the workspace closes', async (variant: string) => {
    Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: new EventTarget() });
    const io: RecordingDevice = device();
    world.io = io;
    await io.lifecycle.update(waitsForSignIn(CID));
    stop = startPushReconcile();
    await settle();
    expect(io.asked).toEqual([]);
    eventEmitter.emit('websocket-message', { [variant]: { cid: CID, request_id: 'r' } });
    await vi.waitFor((): void => {
      expect(io.lifecycle.recorded()).toMatchObject([{ cid: CID, leaving: false }]);
      expect(io.lifecycle.recorded()[0].waits).toBeUndefined();
    });
    stop();
    await io.lifecycle.update(waitsForSignIn(CID));
    eventEmitter.emit('websocket-message', { [variant]: { cid: CID, request_id: 'r' } });
    await settle();
    expect(io.lifecycle.recorded()[0].waits).toBeDefined();
  });
});
