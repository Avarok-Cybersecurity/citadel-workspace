/** The committed Compute Pool in the production mount and worker host, with nobody else in its pool: what it reports of a job reaches the meters, unit by unit. */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import type { AppManifest } from 'citadel-workspace-client-ts';
import type { ZoneHost } from '@/components/office/app-zone/app-zone-environment';
import type { Work } from '../../host/work-ledger';
import { until } from '../../host/__tests__/in-process';
import { FakeRuntimeKernel, hostOf, release, rig, slotsOf, tabOf, type Rig } from './runtime-rig';

const HERE: string = join(import.meta.dirname, '../../../../../../apps/first-party/compute-pool');
const MANIFEST: Pick<AppManifest, 'surfaces' | 'limits' | 'capabilities'> = JSON.parse(readFileSync(join(HERE, 'manifest.json'), 'utf8'));
const KEY: string = 'desktop:room/1';
/** The pool cuts every job into this many (core/src/pool.rs). */
const CHUNKS: number = 8;
/** For how long it waits for somebody to claim some (core/src/limits.rs). */
const CLAIM_WINDOW_MS: number = 1500;
let made: Rig | null = null;
afterEach((): void => { made?.close(); made = null; document.body.innerHTML = ''; });

it('a job nobody helps with is eight units, all done here', async () => {
  const kernel: FakeRuntimeKernel = new FakeRuntimeKernel(release(new Uint8Array(readFileSync(join(HERE, 'wasm/compute-pool.wasm'))), ['canvas', 'storage.user', 'storage.scope', 'ihttp.p2p.call'], {
    surfaces: [...MANIFEST.surfaces, 'desktop_window'], limits: MANIFEST.limits, capabilities: MANIFEST.capabilities,
  } as Parameters<typeof release>[2]));
  /** Lets time pass in the app. */
  let passes: (dtMs: number) => void = (): void => undefined;
  const r: Rig = rig(kernel, { frames: (frame: (dtMs: number) => void): (() => void) => { passes = frame; return (): void => undefined; } });
  made = r;
  const slots: ZoneHost = slotsOf(hostOf(320, 400));
  r.runtime.mountPane(slots, { ...tabOf(kernel.rel), tabId: KEY, placed: 'window' });
  const button = (): HTMLButtonElement | undefined => [...(slots.toolbar?.querySelectorAll('button') ?? [])].find((b: HTMLButtonElement): boolean => b.textContent === 'Run: count primes');
  await until((): boolean => button() !== undefined, 6000);
  const work = async (): Promise<Work | null | undefined> => (await r.meters.read([KEY])).get(KEY)?.work;
  expect(await work()).toBeNull();
  button()?.click();
  let now: Work | null | undefined = null;
  await expect.poll(async (): Promise<number | undefined> => { now = await work(); return now?.waiting; }).toBe(CHUNKS);
  expect(now).toEqual({ waiting: CHUNKS, here: 0, hosts: [] });
  passes(CLAIM_WINDOW_MS);
  await expect.poll(work, { timeout: 15_000 }).toEqual({ waiting: 0, here: CHUNKS, hosts: [] });
}, 30_000);
