/** The committed Notepad in the production mount and worker host: it is measured under the name of its place, for as long as it runs. */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import type { AppManifest } from 'citadel-workspace-client-ts';
import type { AppZoneHandle } from '@/components/office/app-zone/app-zone-environment';
import type { AppUse } from '../../host/app-meters';
import { until } from '../../host/__tests__/in-process';
import { FakeRuntimeKernel, hostOf, release, rig, slotsOf, tabOf, type Rig } from './runtime-rig';

const HERE: string = join(import.meta.dirname, '../../../../../../apps/first-party/notepad');
const MANIFEST: Pick<AppManifest, 'surfaces' | 'limits'> & { opens: { extensions: string[]; surface: 'desktop_window'; max_bytes: number } } = JSON.parse(readFileSync(join(HERE, 'manifest.json'), 'utf8'));
const PAGE: number = 65_536;
let made: Rig | null = null;
afterEach((): void => { made?.close(); made = null; document.body.innerHTML = ''; });

it('an app in a window is measured by its worker until it closes', async () => {
  const kernel: FakeRuntimeKernel = new FakeRuntimeKernel(release(new Uint8Array(readFileSync(join(HERE, 'wasm/notepad.wasm'))), ['ui.text', 'files.opened'], {
    surfaces: MANIFEST.surfaces, limits: MANIFEST.limits, opens: { ...MANIFEST.opens, max_bytes: BigInt(MANIFEST.opens.max_bytes) },
    capabilities: [{ cap: 'ui.text', why: 'The text.', optional: false }, { cap: 'files.opened', why: 'Saving.', optional: false }],
  } as Parameters<typeof release>[2]));
  const r: Rig = rig(kernel);
  made = r;
  const zone: AppZoneHandle = r.runtime.mountPane(slotsOf(hostOf(320, 400)), { ...tabOf(kernel.rel), tabId: 'desktop:room/1', placed: 'window' });
  await until((): boolean => r.spawned() === 1, 3000);
  expect(r.sent.some((m) => m.kind === 'measure')).toBe(false);
  const use: AppUse | undefined = (await r.meters.read(['desktop:room/1'])).get('desktop:room/1');
  expect(use?.memory).toBeGreaterThanOrEqual(PAGE);
  expect((use?.memory ?? 1) % PAGE).toBe(0);
  await zone.close('unmount');
  expect((await r.meters.read(['desktop:room/1'])).size).toBe(0);
});
