/**
 * Where Web Push can work (support.ts), this device's certified id (device-certificate.ts) and the server's answers
 * (server-answers.ts).
 */
import { describe, expect, it } from 'vitest';
import { iosVersion, pushSupport, type PushEnvironment } from '../support';
import { certificateOf } from '../device-certificate';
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
  const ID: string = '0123456789abcdef0123456789abcdef';
  it('is the certificate\'s, as the agent names it', () => {
    expect(certificateOf({ device_id_hex: ID, certificate_b64: 'Y2VydA' })).toEqual({ deviceId: ID, certificate: 'Y2VydA' });
  });
  it('is refused when the agent names none, or not in lowercase hex', () => {
    for (const id of [undefined, '', ID.toUpperCase(), ID.slice(1), `${ID}00`]) {
      expect(() => certificateOf({ device_id_hex: id, certificate_b64: 'Y2VydA' })).toThrow('no device id');
    }
    expect(() => certificateOf({ device_id_hex: ID, certificate_b64: '' })).toThrow('no certificate');
  });
});

describe('the server\'s answers', () => {
  it('are read from their variants, and anything else is not an answer', () => {
    expect(readPushAnswer({ PushKey: { application_server_key: 'BAbc_-' } })).toEqual({ kind: 'key', applicationServerKey: 'BAbc_-', wakeVerifyingKey: null });
    expect(readPushAnswer({ PushTargetRegistered: { device_id: 'd' } })).toEqual({ kind: 'registered', deviceId: 'd' });
    expect(readPushAnswer({ PushTargetUnregistered: { device_id: 'd' } })).toEqual({ kind: 'unregistered', deviceId: 'd' });
    expect(readPushAnswer({ PushUnavailable: { reason: 'no key' } })).toEqual({ kind: 'unavailable', reason: 'no key' });
    for (const other of [null, 'GetPushKey', { IceServers: {} }, { PushKey: { application_server_key: 'not b64!' } }, { PushKey: {} }]) expect(readPushAnswer(other)).toBeNull();
  });
  it('are matched to the request they answer', () => {
    const register: PushRequest = { RegisterPushTarget: { device_id: 'd1', endpoint: 'e', p256dh: 'p', auth: 'a', wake_key: 'w', device_certificate: 'c' } };
    expect(answers(register, { kind: 'registered', deviceId: 'd1' })).toBe(true);
    expect(answers(register, { kind: 'registered', deviceId: 'd2' })).toBe(false);
    expect(answers('GetPushKey', { kind: 'registered', deviceId: 'd1' })).toBe(false);
    expect(answers('GetPushKey', { kind: 'unavailable', reason: 'r' })).toBe(true);
  });
});
