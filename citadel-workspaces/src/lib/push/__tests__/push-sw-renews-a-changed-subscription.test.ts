// @vitest-environment node
/**
 * public/push-sw.js, the real file, in a fake ServiceWorkerGlobalScope (sw-harness.ts): when the
 * push service or the browser replaces the subscription (`pushsubscriptionchange`), the worker
 * subscribes again with the same server key, marks the renewal where the page reads it
 * (lifecycle-store.ts) and tells every open app window, whose page registers the new subscription.
 */
import { describe, expect, it } from 'vitest';
import { RESUBSCRIBED_RECORD, SERVER_KEY_RECORD, SUBSCRIPTION_CHANGED_MESSAGE_TYPE } from '../lifecycle-store';
import { appWindow, ORIGIN, worker, type FakeWindow, type FakeWorker } from './sw-harness';

const KEY: Uint8Array = Uint8Array.of(4, 1, 2, 3);
const keyBytes = (sw: FakeWorker): number[][] => sw.subscribed.map((s) => Array.from(new Uint8Array(s.applicationServerKey)));

describe('a subscription the push service replaced', () => {
  it('is renewed with the old subscription\'s key, marked for the page, and announced to open app windows only', async () => {
    const app: FakeWindow = appWindow(`${ORIGIN}/workspace`);
    const other: FakeWindow = appWindow('https://elsewhere.example/');
    const sw: FakeWorker = worker([app, other]);
    await sw.fire('pushsubscriptionchange', { oldSubscription: { options: { applicationServerKey: KEY.slice().buffer } } });
    expect(keyBytes(sw)).toEqual([Array.from(KEY)]);
    expect(sw.subscribed[0].userVisibleOnly).toBe(true);
    expect(sw.lifecycle.get(RESUBSCRIBED_RECORD)).toBe(true);
    expect(app.posted).toEqual([{ type: SUBSCRIPTION_CHANGED_MESSAGE_TYPE }]);
    expect(other.posted).toEqual([]);
  });

  it('uses the key the page subscribed with when the event carries no old subscription (Firefox)', async () => {
    const sw: FakeWorker = worker([], new Map(), new Map<string, unknown>([[SERVER_KEY_RECORD, KEY]]));
    await sw.fire('pushsubscriptionchange', { oldSubscription: null });
    expect(keyBytes(sw)).toEqual([Array.from(KEY)]);
    expect(sw.lifecycle.get(RESUBSCRIBED_RECORD)).toBe(true);
  });

  it('subscribes nothing when the browser already made the new subscription, and still tells the page', async () => {
    const app: FakeWindow = appWindow(`${ORIGIN}/`);
    const sw: FakeWorker = worker([app]);
    await sw.fire('pushsubscriptionchange', { oldSubscription: null, newSubscription: { endpoint: 'https://push.example/new' } });
    expect(sw.subscribed).toEqual([]);
    expect(sw.lifecycle.get(RESUBSCRIBED_RECORD)).toBe(true);
    expect(app.posted).toEqual([{ type: SUBSCRIPTION_CHANGED_MESSAGE_TYPE }]);
  });

  it('with no key known, says so and still marks the renewal, so the page subscribes again at its next open', async () => {
    const sw: FakeWorker = worker();
    await sw.fire('pushsubscriptionchange', {});
    expect(sw.subscribed).toEqual([]);
    expect(sw.warnings.join('\n')).toMatch(/subscription changed/);
    expect(sw.lifecycle.get(RESUBSCRIBED_RECORD)).toBe(true);
  });
});
