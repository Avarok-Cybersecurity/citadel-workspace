// @vitest-environment node
/**
 * public/push-sw.js, the real file, run in a vm against a fake ServiceWorkerGlobalScope: a push
 * shows one generic notification under one tag whatever it carries, and a click focuses the app
 * and hands it the notice, or opens the app at the wake address.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';
import { WAKE_MESSAGE_TYPE, WAKE_PARAM, WAKE_PARAM_VALUE } from '../wake';

const SOURCE: string = readFileSync(resolve(__dirname, '../../../../public/push-sw.js'), 'utf8');
const ORIGIN: string = 'https://work.avarok.net';

type Handler = (event: FakeEvent) => void;
interface Shown { title: string; options: { body: string; tag: string; renotify: boolean; data: { notice: string | null } } }
interface FakeEvent { data?: { arrayBuffer: () => ArrayBuffer } | null; notification?: { data: unknown; close: () => void }; waitUntil: (p: Promise<unknown>) => void }
interface FakeWindow { url: string; posted: unknown[]; focused: number; postMessage: (m: unknown) => void; focus: () => Promise<void> }

type FakeWorker = { fire: (type: string, event: Omit<FakeEvent, 'waitUntil'>) => Promise<void>; shown: Shown[]; opened: string[] };
type Click = Omit<FakeEvent, 'waitUntil'> & { closed: () => number };

function worker(windows: FakeWindow[]): FakeWorker {
  const handlers: Map<string, Handler> = new Map();
  const shown: Shown[] = [];
  const opened: string[] = [];
  const scope: Record<string, unknown> = {
    btoa: (s: string): string => Buffer.from(s, 'binary').toString('base64'),
    location: { origin: ORIGIN },
    addEventListener: (type: string, handler: Handler): void => { handlers.set(type, handler); },
    registration: { showNotification: async (title: string, options: Shown['options']): Promise<void> => { shown.push({ title, options }); } },
    clients: {
      matchAll: async (): Promise<FakeWindow[]> => windows,
      openWindow: async (url: string): Promise<void> => { opened.push(url); },
    },
  };
  runInNewContext(SOURCE, { self: scope, URL, Uint8Array, String });
  const fire = async (type: string, event: Omit<FakeEvent, 'waitUntil'>): Promise<void> => {
    const pending: Promise<unknown>[] = [];
    const handler: Handler | undefined = handlers.get(type);
    if (!handler) throw new Error(`no ${type} handler`);
    handler({ ...event, waitUntil: (p: Promise<unknown>): void => { pending.push(p); } });
    await Promise.all(pending);
  };
  return { fire, shown, opened };
}

const payload = (bytes: number[]): { arrayBuffer: () => ArrayBuffer } => ({ arrayBuffer: (): ArrayBuffer => Uint8Array.from(bytes).buffer });
const appWindow = (url: string): FakeWindow => {
  const w: FakeWindow = { url, posted: [], focused: 0, postMessage: (m: unknown): void => { w.posted.push(m); }, focus: async (): Promise<void> => { w.focused += 1; } };
  return w;
};
// Notice { Fetch { up_to: 7 } } in the multipath crate's wire encoding.
const FETCH_7: number[] = [0x01, 0x81, 0x82, 0x00, 0x81, 0x07];

describe('a push', () => {
  it('shows one generic notification under one tag, carrying the notice opaque', async () => {
    const sw: FakeWorker = worker([]);
    await sw.fire('push', { data: payload(FETCH_7) });
    expect(sw.shown).toHaveLength(1);
    expect(sw.shown[0].title).toBe('Citadel Workspaces');
    expect(sw.shown[0].options).toMatchObject({ body: 'New message', tag: 'citadel-wake', renotify: false, data: { notice: 'AYGCAIEH' } });
  });

  it('shows the same text whatever the payload holds, and still shows one with no payload', async () => {
    const sw: FakeWorker = worker([]);
    await sw.fire('push', { data: payload([...new TextEncoder().encode('From Mallory: secret plans')]) });
    await sw.fire('push', { data: null });
    expect(sw.shown.map((s: Shown) => [s.title, s.options.body, s.options.tag])).toEqual([
      ['Citadel Workspaces', 'New message', 'citadel-wake'],
      ['Citadel Workspaces', 'New message', 'citadel-wake'],
    ]);
    expect(JSON.stringify(sw.shown)).not.toContain('Mallory');
    expect(sw.shown[1].options.data.notice).toBeNull();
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
    const sw: FakeWorker = worker([]);
    await sw.fire('notificationclick', click('AYGCAIEH'));
    await sw.fire('notificationclick', click(null));
    expect(sw.opened).toEqual([`/?${WAKE_PARAM}=${WAKE_PARAM_VALUE}&notice=AYGCAIEH`, `/?${WAKE_PARAM}=${WAKE_PARAM_VALUE}`]);
  });
});
