/**
 * The app's push worker, the real files (public/push-sw.js and what it imports from
 * public/wake-seal/), run in a vm whose global is a fake ServiceWorkerGlobalScope, with Node's
 * WebCrypto and the real wake seal binary.
 *
 * Mocked, and why: the scope's registration (its PushManager included), clients and caches (no
 * browser here; the Playwright check in scripts/check-pwa-push.mjs runs the same files in Chromium
 * and WebKit), and IndexedDB (Node has none): in-memory stores, one per database name, with the
 * calls the worker makes (get, getAll, getAllKeys, add-if-absent, put, delete), keeping values by reference as
 * structured clone keeps a CryptoKey usable.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createContext, runInContext } from 'node:vm';
import { webcrypto } from 'node:crypto';
import { expect } from 'vitest';
import { WAKE_KEY_MESSAGE_TYPE } from '../wake-key';
import { WAKE_ANCHOR_MESSAGE_TYPE } from '../wake-anchor';
import { PUSH_LIFECYCLE_DB } from '../lifecycle-store';

export const ORIGIN: string = 'https://work.avarok.net';
const PUBLIC: string = resolve(__dirname, '../../../../public');
export const SEAL_BYTES: Uint8Array = readFileSync(resolve(PUBLIC, 'wake-seal/wake_seal.wasm'));

export interface WakeOpen { account: string; server: string; token: string }
export interface Shown { title: string; options: { body: string; tag: string; renotify: boolean; requireInteraction: boolean; data: { notice: string | null; open: WakeOpen | null } } }
export interface FakeEvent {
  data?: { arrayBuffer: () => ArrayBuffer } | { type: string; [field: string]: unknown } | null;
  notification?: { data: unknown; close: () => void };
  ports?: { postMessage: (m: unknown) => void }[];
  /** `pushsubscriptionchange`'s: Firefox gives neither. */
  oldSubscription?: { options: { applicationServerKey: ArrayBuffer | null } } | null;
  newSubscription?: unknown;
  waitUntil: (p: Promise<unknown>) => void;
}
/** What `pushManager.subscribe` was asked with. */
export interface SubscribeOptions { userVisibleOnly: boolean; applicationServerKey: ArrayBuffer | Uint8Array }
export interface FakeWindow { url: string; posted: unknown[]; focused: number; navigated: string[]; postMessage: (m: unknown) => void; focus: () => Promise<void>; navigate: (url: string) => Promise<FakeWindow> }
export type Fired = Omit<FakeEvent, 'waitUntil'>;
export interface StoredRecord { publicKey: Uint8Array; wrapKey: CryptoKey; iv: Uint8Array; wrappedSecret: Uint8Array }
export interface WakeSeal {
  KEYGEN_RANDOM_LEN: number;
  SEAL_RANDOM_LEN: number;
  keypair(random: Uint8Array): { publicKey: Uint8Array; secretKey: Uint8Array };
  seal(publicKey: Uint8Array, notice: Uint8Array, random: Uint8Array): Uint8Array;
}
export interface FakeWorker {
  fire: (type: string, event: Fired) => Promise<void>;
  shown: Shown[];
  opened: string[];
  warnings: string[];
  stored: Map<string, unknown>;
  /** The push lifecycle database (lifecycle-store.ts), which the page writes too. */
  lifecycle: Map<string, unknown>;
  subscribed: SubscribeOptions[];
  /** What the page gets for its wake key request. */
  askWakeKey: () => Promise<unknown>;
  /** The page hands over a server's wake key for one of this browser's devices (wake-anchors.js). */
  trust: (deviceId: string, verifyingKey: Uint8Array) => Promise<unknown>;
  /** The anchor database. */
  anchors: Map<string, unknown>;
  /** The display rules database (wake-display.js). */
  rules: Map<string, unknown>;
  /** Every `setAppBadge` (+1) and `clearAppBadge` (-1), in order. */
  badges: number[];
}

/** An IndexedDB with one store per database, enough for device-wake-key.js, wake-anchors.js and push-sw.js. */
function memoryIndexedDB(databases: Map<string, Map<string, unknown>>): unknown {
  const settle = (r: Record<string, unknown>, run: () => unknown): Record<string, unknown> => {
    queueMicrotask(() => {
      try {
        r.result = run();
        (r.onsuccess as (() => void) | undefined)?.();
      } catch (error: unknown) {
        r.error = error;
        (r.onerror as (() => void) | undefined)?.();
      }
    });
    return r;
  };
  type Store = {
    get: (key: string) => unknown; getAll: () => unknown; getAllKeys: () => unknown;
    add: (value: unknown, key: string) => unknown; put: (value: unknown, key: string) => unknown; delete: (key: string) => unknown;
  };
  const storeOver = (stored: Map<string, unknown>): Store => ({
    get: (key: string): unknown => settle({}, () => stored.get(key)),
    getAll: (): unknown => settle({}, () => [...stored.values()]),
    getAllKeys: (): unknown => settle({}, () => [...stored.keys()]),
    add: (value: unknown, key: string): unknown => settle({}, () => {
      if (stored.has(key)) throw Object.assign(new Error('Key already exists'), { name: 'ConstraintError' });
      stored.set(key, value);
      return key;
    }),
    put: (value: unknown, key: string): unknown => settle({}, () => { stored.set(key, value); return key; }),
    delete: (key: string): unknown => settle({}, () => { stored.delete(key); }),
  });
  return {
    open: (name: string): unknown => {
      const stored: Map<string, unknown> = databases.get(name) ?? new Map();
      databases.set(name, stored);
      const store: Store = storeOver(stored);
      const db: { createObjectStore: () => void; transaction: () => unknown } = { createObjectStore: (): void => undefined, transaction: (): unknown => ({ objectStore: (): unknown => store }) };
      const r: Record<string, unknown> = { result: db };
      queueMicrotask(() => (r.onupgradeneeded as (() => void) | undefined)?.());
      return settle(r, () => db);
    },
  };
}

export function worker(windows: FakeWindow[] = [], stored: Map<string, unknown> = new Map(), lifecycle: Map<string, unknown> = new Map()): FakeWorker {
  const handlers: Map<string, (event: FakeEvent) => void> = new Map();
  const shown: Shown[] = [];
  const opened: string[] = [];
  const warnings: string[] = [];
  const subscribed: SubscribeOptions[] = [];
  const anchors: Map<string, unknown> = new Map();
  const rules: Map<string, unknown> = new Map();
  const badges: number[] = [];
  const databases: Map<string, Map<string, unknown>> = new Map([['citadel-push', stored], [PUSH_LIFECYCLE_DB, lifecycle], ['citadel-wake-anchors', anchors], ['citadel-wake-display', rules]]);
  const scope: Record<string, unknown> = {
    btoa: (s: string): string => Buffer.from(s, 'binary').toString('base64'),
    atob: (s: string): string => Buffer.from(s, 'base64').toString('binary'),
    crypto: webcrypto,
    TextEncoder,
    TextDecoder,
    console: { warn: (m: string): void => { warnings.push(m); } },
    location: { origin: ORIGIN },
    indexedDB: memoryIndexedDB(databases),
    caches: { match: async (): Promise<unknown> => ({ ok: true, arrayBuffer: async (): Promise<ArrayBuffer> => SEAL_BYTES.slice().buffer }) },
    fetch: async (): Promise<never> => { throw new Error('the worker went to the network for the wake seal'); },
    addEventListener: (type: string, handler: (event: FakeEvent) => void): void => { handlers.set(type, handler); },
    registration: {
      showNotification: async (title: string, options: Shown['options']): Promise<void> => { shown.push({ title, options }); },
      pushManager: { subscribe: async (options: SubscribeOptions): Promise<unknown> => { subscribed.push(options); return { endpoint: 'https://push.example/renewed' }; } },
    },
    clients: {
      matchAll: async (): Promise<FakeWindow[]> => windows,
      openWindow: async (url: string): Promise<void> => { opened.push(url); },
    },
    URL,
    URLSearchParams,
    navigator: {
      setAppBadge: async (): Promise<void> => { badges.push(1); },
      clearAppBadge: async (): Promise<void> => { badges.push(-1); },
    },
  };
  scope.self = scope;
  const context: object = createContext(scope);
  scope.importScripts = (...urls: string[]): void => {
    for (const url of urls) runInContext(readFileSync(resolve(PUBLIC, `.${url}`), 'utf8'), context);
  };
  runInContext(readFileSync(resolve(PUBLIC, 'push-sw.js'), 'utf8'), context);
  const fire = async (type: string, event: Fired): Promise<void> => {
    const pending: Promise<unknown>[] = [];
    const handler: ((event: FakeEvent) => void) | undefined = handlers.get(type);
    if (!handler) throw new Error(`no ${type} handler`);
    handler({ ...event, waitUntil: (p: Promise<unknown>): void => { pending.push(p); } });
    await Promise.all(pending);
  };
  const askWakeKey = async (): Promise<unknown> => {
    const answers: unknown[] = [];
    await fire('message', { data: { type: WAKE_KEY_MESSAGE_TYPE }, ports: [{ postMessage: (m: unknown): void => { answers.push(m); } }] });
    return answers[0];
  };
  const trust = async (deviceId: string, verifyingKey: Uint8Array): Promise<unknown> => {
    const answers: unknown[] = [];
    const data: { type: string; [field: string]: unknown } = { type: WAKE_ANCHOR_MESSAGE_TYPE, deviceId, verifyingKey };
    await fire('message', { data, ports: [{ postMessage: (m: unknown): void => { answers.push(m); } }] });
    return answers[0];
  };
  return { fire, shown, opened, warnings, stored, lifecycle, subscribed, askWakeKey, trust, anchors, rules, badges };
}

/** The tenant's half: the same loader and binary, in this realm, to seal test notices. */
export async function tenantSeal(): Promise<WakeSeal> {
  const holder: Record<string, unknown> = {};
  runInContext(readFileSync(resolve(PUBLIC, 'wake-seal/wake-seal.js'), 'utf8'), createContext(Object.assign(holder, { WebAssembly })));
  return (holder.CitadelWakeSeal as { instantiate: (b: Uint8Array) => Promise<WakeSeal> }).instantiate(SEAL_BYTES);
}

export const toBase64url = (bytes: Uint8Array): string => Buffer.from(bytes).toString('base64url');
/** A push's data as the worker reads it: bytes. */
export const payload = (bytes: Uint8Array): { arrayBuffer: () => ArrayBuffer } => ({ arrayBuffer: (): ArrayBuffer => bytes.slice().buffer });

/** Real signed notices (citadel-wake-notice tests/fixture_notices), as bytes. */
type FixtureName = 'verifyingKey' | 'catchUp' | 'wake' | 'forged' | 'unsigned' | 'otherDevice' | 'expired';
const FIXTURE: Record<FixtureName | 'deviceId' | 'otherDeviceId', string> = JSON.parse(readFileSync(resolve(__dirname, 'fixtures/signed-notices.json'), 'utf8'));
export const signed = (name: FixtureName): Uint8Array => Uint8Array.from(Buffer.from(FIXTURE[name], 'hex'));
export const FIXTURE_DEVICE: string = FIXTURE.deviceId;
export const FIXTURE_OTHER_DEVICE: string = FIXTURE.otherDeviceId;

/** `sw` made its wake key and trusts the fixture server for the fixture device: what registering does. */
export async function registered(sw: FakeWorker): Promise<Uint8Array> {
  const publicKey: Uint8Array = (await sw.askWakeKey() as { publicKey: Uint8Array }).publicKey;
  expect(await sw.trust(FIXTURE_DEVICE, signed('verifyingKey'))).toEqual({ ok: true });
  return publicKey;
}

/** A push as the tenant sends it to `sw`'s device (wake key `publicKey`): `notice` sealed, as bytes. */
export async function sealedPush(publicKey: Uint8Array, notice: Uint8Array): Promise<{ data: { arrayBuffer: () => ArrayBuffer } }> {
  const seal: WakeSeal = await tenantSeal();
  return { data: payload(seal.seal(publicKey, notice, crypto.getRandomValues(new Uint8Array(seal.SEAL_RANDOM_LEN)))) };
}
export const appWindow = (url: string): FakeWindow => {
  const w: FakeWindow = {
    url, posted: [], focused: 0, navigated: [],
    postMessage: (m: unknown): void => { w.posted.push(m); },
    focus: async (): Promise<void> => { w.focused += 1; },
    navigate: async (to: string): Promise<FakeWindow> => { w.navigated.push(to); return w; },
  };
  return w;
};
