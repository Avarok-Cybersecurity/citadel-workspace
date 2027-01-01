/**
 * public/precache-progress-sw.js, the real file, in a stand-in worker scope, with Workbox's install
 * loop over it (PrecacheController.install: one entry at a time, in order, skipping what the cache
 * holds, by a Request with this cache mode and credentials). The network is the test's: each request
 * is recorded and answered when the test says.
 *
 * Stood in for, and why: there is no ServiceWorkerGlobalScope outside a browser. The check
 * scripts/check-pwa-update-slow-line.mjs runs the built worker with the real Workbox.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';

const SOURCE: string = readFileSync(path.resolve(__dirname, '../../../../public/precache-progress-sw.js'), 'utf8');
export const SCOPE: string = 'https://update.test/';

/** The entry chunk of the build the worker came with, as the build writes it into sw.js (src/build/worker-shell-entry.ts). */
export const SHELL_ENTRY: string = '/assets/index-new.js';

export interface Entry { readonly url: string; readonly revision: string | null; readonly size: number }

export interface Asked {
  readonly url: string;
  readonly cache: string;
  readonly credentials: string;
  readonly integrity: string;
  /** `body`: what it says, instead of `size` bytes of nothing. */
  answer: (status: number, body?: string) => void;
  fail: () => void;
}

export interface PrecacheWorker {
  /** Every precache request that reached the network, in order. */
  readonly asked: Asked[];
  /** Requests on the network now. */
  readonly open: () => Asked[];
  /** URLs stored, in order, with the bytes stored. */
  readonly stored: Array<[string, number]>;
  readonly posted: Array<{ received: number; total: number }>;
  /** Runs the install; settles as it does. */
  install: () => Promise<void>;
}

const absolute = (url: string): string => new URL(url, SCOPE).href;
const keyOf = (e: Entry): string => (e.revision === null ? absolute(e.url) : `${absolute(e.url)}?__WB_REVISION__=${e.revision}`);
/** Lets everything already answered be read and stored. */
export const settled = (): Promise<void> => new Promise<void>((resolve: () => void): void => { setTimeout(resolve, 5); });

/** `downloadsAtOnce` replaces the script's own number, as an edit of that line would. */
export function precacheWorker(entries: readonly Entry[], held: readonly Entry[], downloadsAtOnce?: number): PrecacheWorker {
  const listeners: Map<string, (event: unknown) => void> = new Map<string, (event: unknown) => void>();
  const asked: Asked[] = [];
  const closed: Set<Asked> = new Set<Asked>();
  const cached: Set<string> = new Set<string>(held.map(keyOf));
  const w: PrecacheWorker = {
    asked, stored: [], posted: [],
    open: (): Asked[] => asked.filter((a: Asked): boolean => !closed.has(a)),
    install: async (): Promise<void> => {
      listeners.get('install')?.({});
      for (const e of entries) {
        if (cached.has(keyOf(e))) continue;
        const request: Request = new Request(absolute(e.url), { cache: e.revision === null ? 'default' : 'reload', credentials: 'same-origin' });
        const response: Response = await scope.fetch(request, undefined);
        if (!response.ok) throw new Error(`bad-precaching-response ${e.url}`);
        w.stored.push([e.url, (await response.arrayBuffer()).byteLength]);
      }
    },
  };
  const network = (input: string | Request): Promise<Response> => {
    if (typeof input === 'string') return Promise.resolve(Response.json(entries));
    const entry: Entry | undefined = entries.find((e: Entry): boolean => absolute(e.url) === input.url);
    if (entry === undefined) return Promise.reject(new Error(`nobody serves ${input.url}`));
    return new Promise<Response>((resolve: (r: Response) => void, reject: (why: Error) => void): void => {
      const a: Asked = {
        url: entry.url, cache: input.cache, credentials: input.credentials, integrity: input.integrity,
        answer: (status: number, body?: string): void => { closed.add(a); resolve(new Response(body ?? new Uint8Array(entry.size), { status })); },
        fail: (): void => { closed.add(a); reject(new TypeError('Failed to fetch')); },
      };
      asked.push(a);
    });
  };
  const scope: { fetch: (input: string | Request, init: RequestInit | undefined) => Promise<Response> } & Record<string, unknown> = {
    __CITADEL_SHELL_ENTRY__: SHELL_ENTRY,
    registration: { scope: SCOPE },
    location: { href: `${SCOPE}sw.js` },
    clients: { matchAll: (): Promise<unknown[]> => Promise.resolve([{ postMessage: (m: { received: number; total: number }): void => { w.posted.push(m); } }]) },
    caches: { open: (): Promise<unknown> => Promise.resolve({ keys: (): Promise<unknown[]> => Promise.resolve([...cached].map((url: string): unknown => ({ url }))) }) },
    addEventListener: (type: string, fn: (event: unknown) => void): void => { listeners.set(type, fn); },
    fetch: network,
  };
  let source: string = SOURCE;
  if (downloadsAtOnce !== undefined) {
    source = SOURCE.replace(/var AT_ONCE = \d+;/, `var AT_ONCE = ${downloadsAtOnce};`);
    if (!source.includes(`var AT_ONCE = ${downloadsAtOnce};`)) throw new Error('the script no longer says how many downloads run at once');
  }
  new Function('self', source)(scope);
  return w;
}
