// @vitest-environment node
/**
 * public/push-sw.js, the real file, in a fake ServiceWorkerGlobalScope (sw-harness.ts): a wake
 * sealed to this device shows one generic notification under one tag, and a click focuses the app
 * and hands it the opened notice, or opens the app at the wake address.
 */
import { describe, expect, it } from 'vitest';
import { WAKE_MESSAGE_TYPE, WAKE_PARAM, WAKE_PARAM_VALUE } from '../wake';
import { appWindow, ORIGIN, tenantSeal, textPayload, toBase64url, worker, type FakeWindow, type FakeWorker, type Fired, type Shown, type WakeSeal } from './sw-harness';

type Click = Fired & { closed: () => number };

// Notice { Fetch { up_to: 7 } } in the multipath crate's wire encoding; base64url "AYGCAIEH".
const FETCH_7: Uint8Array = Uint8Array.of(0x01, 0x81, 0x82, 0x00, 0x81, 0x07);
const FETCH_9: Uint8Array = Uint8Array.of(0x01, 0x81, 0x82, 0x00, 0x81, 0x09);

/** A push as the tenant sends it to `sw`'s device: the notice sealed to its wake key, as base64url text. */
async function sealedFor(sw: FakeWorker, notice: Uint8Array): Promise<Fired> {
  const seal: WakeSeal = await tenantSeal();
  const { publicKey } = (await sw.askWakeKey()) as { publicKey: Uint8Array };
  return { data: textPayload(toBase64url(seal.seal(publicKey, notice, crypto.getRandomValues(new Uint8Array(seal.SEAL_RANDOM_LEN))))) };
}

describe('a wake sealed to this device', () => {
  it('shows one generic notification under one tag, carrying the opened notice for the page', async () => {
    const sw: FakeWorker = worker();
    await sw.fire('push', await sealedFor(sw, FETCH_7));
    expect(sw.shown).toHaveLength(1);
    expect(sw.shown[0].title).toBe('Citadel Workspaces');
    expect(sw.shown[0].options).toMatchObject({ body: 'Something new is waiting', tag: 'citadel-wake', renotify: true, data: { notice: 'AYGCAIEH' } });
  });

  it('shows the same text for every notice, under the one tag', async () => {
    const sw: FakeWorker = worker();
    await sw.fire('push', await sealedFor(sw, FETCH_7));
    await sw.fire('push', await sealedFor(sw, FETCH_9));
    expect(sw.shown.map((s: Shown) => [s.title, s.options.body, s.options.tag])).toEqual([
      ['Citadel Workspaces', 'Something new is waiting', 'citadel-wake'],
      ['Citadel Workspaces', 'Something new is waiting', 'citadel-wake'],
    ]);
  });
});

// Owner, 2026-12-14: one push per message the server holds, and the phone shows one notification
// that updates. Control: give each push a tag of its own (push-sw.js TAG) and three are visible.
describe('three pushes for messages held while signed out', () => {
  it('leave one visible notification, updated and alerting again', async () => {
    const sw: FakeWorker = worker();
    for (const notice of [FETCH_7, FETCH_9, FETCH_9]) await sw.fire('push', await sealedFor(sw, notice));
    expect(sw.shown).toHaveLength(3);
    const visible: Map<unknown, Shown> = new Map(sw.shown.map((s: Shown): [unknown, Shown] => [s.options.tag, s]));
    expect(visible.size).toBe(1);
    expect(sw.shown.every((s: Shown): boolean => s.options.renotify === true)).toBe(true);
  });
});

describe('clicking the notification', () => {
  const click = (notice: string | null): Click => {
    let closed: number = 0;
    return { notification: { data: { notice }, close: (): void => { closed += 1; } }, closed: (): number => closed };
  };

  it('focuses an open app window and posts it the wake, without opening another', async () => {
    const app: FakeWindow = appWindow(`${ORIGIN}/workspace`);
    const other: FakeWindow = appWindow('https://elsewhere.example/');
    const sw: FakeWorker = worker([other, app]);
    const event: Click = click('AYGCAIEH');
    await sw.fire('notificationclick', event);
    expect(event.closed()).toBe(1);
    expect(app.posted).toEqual([{ type: WAKE_MESSAGE_TYPE, notice: 'AYGCAIEH' }]);
    expect(app.focused).toBe(1);
    expect(other.posted).toEqual([]);
    expect(sw.opened).toEqual([]);
  });

  it('opens the app at the wake address when no window is open', async () => {
    const sw: FakeWorker = worker();
    await sw.fire('notificationclick', click('AYGCAIEH'));
    await sw.fire('notificationclick', click(null));
    expect(sw.opened).toEqual([`/?${WAKE_PARAM}=${WAKE_PARAM_VALUE}&notice=AYGCAIEH`, `/?${WAKE_PARAM}=${WAKE_PARAM_VALUE}`]);
  });
});
