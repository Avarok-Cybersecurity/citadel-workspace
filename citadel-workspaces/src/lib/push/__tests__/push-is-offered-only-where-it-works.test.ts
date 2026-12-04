/**
 * Where Web Push can work (support.ts), this device's id (device-id.ts) and the server's answers
 * (server-answers.ts).
 */
import { describe, expect, it } from 'vitest';
import { iosVersion, pushSupport, type PushEnvironment } from '../support';
import { DEVICE_ID_KEY, DEVICE_ID_SHAPE, pushDeviceId } from '../device-id';
import { answers, readPushAnswer, type PushRequest } from '../server-answers';

const IPHONE_17: string = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.2 Mobile/15E148 Safari/604.1';
const IPHONE_16_3: string = 'Mozilla/5.0 (iPhone; CPU iPhone OS 16_3 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.3 Mobile/15E148 Safari/604.1';
const IPAD_DESKTOP: string = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.1 Safari/605.1.15';
const CHROME: string = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const full: PushEnvironment = { userAgent: CHROME, maxTouchPoints: 0, standalone: false, hasServiceWorker: true, hasPushManager: true, hasNotification: true, permission: 'default' };

describe('push support', () => {
  it('is there in a desktop or Android browser with the APIs', () => {
    expect(pushSupport(full)).toEqual({ kind: 'supported' });
  });
  it('on iOS 16.4+, needs the Home Screen app, and works from it', () => {
    expect(pushSupport({ ...full, userAgent: IPHONE_17 })).toEqual({ kind: 'ios-needs-home-screen' });
    expect(pushSupport({ ...full, userAgent: IPHONE_17, standalone: true })).toEqual({ kind: 'supported' });
    expect(pushSupport({ ...full, userAgent: IPAD_DESKTOP, maxTouchPoints: 5 })).toEqual({ kind: 'ios-needs-home-screen' });
  });
  it('is absent before iOS 16.4, even installed', () => {
    expect(pushSupport({ ...full, userAgent: IPHONE_16_3, standalone: true })).toEqual({ kind: 'ios-too-old' });
  });
  it('is unsupported without a worker, the Push API or notifications, and blocked once denied', () => {
    expect(pushSupport({ ...full, hasPushManager: false })).toEqual({ kind: 'unsupported' });
    expect(pushSupport({ ...full, hasServiceWorker: false })).toEqual({ kind: 'unsupported' });
    expect(pushSupport({ ...full, hasNotification: false })).toEqual({ kind: 'unsupported' });
    expect(pushSupport({ ...full, permission: 'denied' })).toEqual({ kind: 'denied' });
  });
  it('tells a Mac from an iPad by touch', () => {
    expect(iosVersion(IPAD_DESKTOP, 0)).toBeNull();
    expect(iosVersion(IPAD_DESKTOP, 5)).toEqual([17, 1]);
  });
});

describe('the device id', () => {
  type MemoryStore = { get: (k: string) => Promise<unknown>; put: (k: string, v: string) => Promise<void>; data: Map<string, unknown> };
  const memory = (initial: unknown): MemoryStore => {
    const data: Map<string, unknown> = new Map([[DEVICE_ID_KEY, initial]]);
    return { data, get: async (k: string): Promise<unknown> => data.get(k), put: async (k: string, v: string): Promise<void> => { data.set(k, v); } };
  };
  const random = (b: Uint8Array): Uint8Array => crypto.getRandomValues(b);

  it('is made once, in the server\'s shape, and then kept', async () => {
    const store: MemoryStore = memory(undefined);
    const first: string = await pushDeviceId(store, random);
    expect(first).toMatch(DEVICE_ID_SHAPE);
    expect(await pushDeviceId(store, random)).toBe(first);
  });
  it('replaces a stored value of the wrong shape', async () => {
    const store: MemoryStore = memory('short');
    const id: string = await pushDeviceId(store, random);
    expect(id).not.toBe('short');
    expect(store.data.get(DEVICE_ID_KEY)).toBe(id);
  });
});

describe('the server\'s answers', () => {
  it('are read from their variants, and anything else is not an answer', () => {
    expect(readPushAnswer({ PushKey: { application_server_key: 'BAbc_-' } })).toEqual({ kind: 'key', applicationServerKey: 'BAbc_-' });
    expect(readPushAnswer({ PushTargetRegistered: { device_id: 'd' } })).toEqual({ kind: 'registered', deviceId: 'd' });
    expect(readPushAnswer({ PushTargetUnregistered: { device_id: 'd' } })).toEqual({ kind: 'unregistered', deviceId: 'd' });
    expect(readPushAnswer({ PushUnavailable: { reason: 'no key' } })).toEqual({ kind: 'unavailable', reason: 'no key' });
    for (const other of [null, 'GetPushKey', { IceServers: {} }, { PushKey: { application_server_key: 'not b64!' } }, { PushKey: {} }]) expect(readPushAnswer(other)).toBeNull();
  });
  it('are matched to the request they answer', () => {
    const register: PushRequest = { RegisterPushTarget: { device_id: 'd1', endpoint: 'e', p256dh: 'p', auth: 'a', wake_key: 'w' } };
    expect(answers(register, { kind: 'registered', deviceId: 'd1' })).toBe(true);
    expect(answers(register, { kind: 'registered', deviceId: 'd2' })).toBe(false);
    expect(answers('GetPushKey', { kind: 'registered', deviceId: 'd1' })).toBe(false);
    expect(answers('GetPushKey', { kind: 'unavailable', reason: 'r' })).toBe(true);
  });
});
