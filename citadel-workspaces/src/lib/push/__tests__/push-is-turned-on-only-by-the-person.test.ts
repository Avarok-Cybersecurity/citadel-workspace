/**
 * Turning push on and off (subscribe.ts) against a recording device and server: permission is
 * asked before anything else, a refusal at any step leaves nothing subscribed, and the server
 * gets exactly the subscription the browser made.
 */
import { describe, expect, it } from 'vitest';
import { checkPush, disablePush, enablePush, subscribeWithPermission } from '../subscribe';
import { CERTIFIED, device, KEY, SUB, type RecordingDevice } from './push-device-fake';

describe('checking push', () => {
  it('says why it is blocked without asking the server', async () => {
    const io: RecordingDevice = device({ support: { kind: 'ios-needs-home-screen' } });
    expect(await checkPush(1n, io)).toEqual({ status: 'blocked', support: { kind: 'ios-needs-home-screen' } });
    expect(io.asked).toEqual([]);
  });
  it('is unavailable when the server sends no push', async () => {
    expect(await checkPush(1n, device({ answers: { GetPushKey: { kind: 'unavailable', reason: 'no key' } } }))).toEqual({ status: 'unavailable', reason: 'no key' });
  });
  it('is off or on by whether this browser holds a subscription', async () => {
    expect(await checkPush(1n, device())).toEqual({ status: 'off', applicationServerKey: KEY });
    expect(await checkPush(1n, device({ subscribed: true }))).toEqual({ status: 'on', applicationServerKey: KEY });
  });
});

describe('turning push on', () => {
  it('asks permission first, takes the wake key, subscribes with the server key, and registers both', async () => {
    const io: RecordingDevice = device();
    expect(await enablePush(7n, KEY, io)).toEqual({ status: 'on', applicationServerKey: KEY });
    expect(io.log).toEqual(['permission', 'wake-key', 'certificate:the wake key', 'subscribe:4,1,2', 'ask:RegisterPushTarget']);
    const [registered] = io.asked as unknown as [{ RegisterPushTarget: Record<string, string> }];
    expect(registered.RegisterPushTarget).toMatchObject({ device_id: CERTIFIED.deviceId, device_certificate: CERTIFIED.certificate, endpoint: SUB.endpoint, p256dh: 'BAEC', auth: 'CQk' });
    expect(registered.RegisterPushTarget.wake_key).toHaveLength(1579);
    expect(registered.RegisterPushTarget.wake_key.startsWith('BwcH')).toBe(true);
  });
  it('subscribes nothing when the service worker cannot hand over a wake key', async () => {
    const io: RecordingDevice = device({ wakeKeyFails: true });
    await expect(enablePush(7n, KEY, io)).rejects.toThrow(/wake key/);
    expect(io.log).toEqual(['permission', 'wake-key']);
  });
  it('subscribes nothing when the agent shows no certificate for the wake key', async () => {
    const io: RecordingDevice = device({ uncertified: true });
    await expect(enablePush(7n, KEY, io)).rejects.toThrow(/certificate/);
    expect(io.log).toEqual(['permission', 'wake-key', 'certificate:the wake key']);
  });
  it('stops at a refused or dismissed permission, subscribing nothing', async () => {
    for (const permission of ['denied', 'default'] as const) {
      const io: RecordingDevice = device({ permission });
      expect(await enablePush(7n, KEY, io)).toEqual({ status: 'permission-refused', permission });
      expect(io.log).toEqual(['permission']);
    }
  });
  it('drops the browser subscription when the server refuses it', async () => {
    const io: RecordingDevice = device({ answers: { RegisterPushTarget: { kind: 'unavailable', reason: 'too many devices' } } });
    expect(await enablePush(7n, KEY, io)).toEqual({ status: 'unavailable', reason: 'too many devices' });
    expect(io.log.at(-1)).toBe('unsubscribe');
  });
});

describe('turning push off', () => {
  it('tells the server, then unsubscribes', async () => {
    const io: RecordingDevice = device({ subscribed: true });
    await disablePush(7n, io);
    expect(io.log).toEqual(['ask:UnregisterPushTarget', 'unsubscribe']);
  });
  it('keeps the subscription when the server answers something else', async () => {
    const io: RecordingDevice = device({ subscribed: true, answers: { UnregisterPushTarget: { kind: 'key', applicationServerKey: KEY } } });
    await expect(disablePush(7n, io)).rejects.toThrow(/UnregisterPushTarget/);
    expect(io.log).not.toContain('unsubscribe');
  });
});

describe('turning push on from onboarding, whose tap already asked', () => {
  it('is denied without asking the server when permission was not granted', async () => {
    for (const permission of ['denied', 'default'] as const) {
      const io: RecordingDevice = device();
      expect(await subscribeWithPermission(Promise.resolve(permission), 7n, io)).toBe('denied');
      expect(io.log).toEqual([]);
    }
  });
  it('is unsupported where the server sends no push', async () => {
    const io: RecordingDevice = device({ answers: { GetPushKey: { kind: 'unavailable', reason: 'no key' } } });
    expect(await subscribeWithPermission(Promise.resolve('granted'), 7n, io)).toBe('unsupported');
    expect(io.log).toEqual(['ask:GetPushKey']);
  });
  it('subscribes and registers with the wake key, as the settings switch does', async () => {
    const io: RecordingDevice = device();
    expect(await subscribeWithPermission(Promise.resolve('granted'), 7n, io)).toBe('subscribed');
    expect(io.log).toEqual(['ask:GetPushKey', 'wake-key', 'certificate:the wake key', 'subscribe:4,1,2', 'ask:RegisterPushTarget']);
  });
});
