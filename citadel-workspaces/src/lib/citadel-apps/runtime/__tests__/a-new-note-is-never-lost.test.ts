/**
 * The committed Notepad in the production mount and worker host, in a window and on no file: it
 * opens empty and can be written in, gives its window its menus, and what is not in a file is
 * suspended when the window closes and back when it is taken up again. Only the browser's stores
 * are stood in for (lib/desktop/suspended/__tests__/suspended-rig.ts).
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AppManifest } from 'citadel-workspace-client-ts';
import type { AppZoneHandle, ZoneHost } from '@/components/office/app-zone/app-zone-environment';
import { AppWindow, type SavedFile } from '@/lib/desktop/app-window/app-window';
import { Browser, windowAt } from '@/lib/desktop/suspended/__tests__/suspended-rig';
import type { SuspendedApps } from '@/lib/desktop/suspended/suspended-apps';
import { until } from '../../host/__tests__/in-process';
import { textDrafts } from '../../text/text-drafts';
import { APP_ID, FakeRuntimeKernel, hostOf, release, rig, slotsOf, tabOf, type Rig } from './runtime-rig';

const HERE: string = join(import.meta.dirname, '../../../../../../apps/first-party/notepad');
const WASM: Uint8Array = new Uint8Array(readFileSync(join(HERE, 'wasm/notepad.wasm')));
const MANIFEST: Pick<AppManifest, 'surfaces' | 'limits'> & { opens: { extensions: string[]; surface: 'desktop_window'; max_bytes: number } } = JSON.parse(readFileSync(join(HERE, 'manifest.json'), 'utf8'));
const ME: bigint = 7n;

let browser: Browser;
let apps: SuspendedApps;
const said: string[] = [];
const rigs: Rig[] = [];
beforeEach((): void => { browser = new Browser(); apps = browser.tab(ME); said.length = 0; });
afterEach((): void => { rigs.splice(0).forEach((r: Rig): void => r.close()); document.body.innerHTML = ''; });

interface Open { readonly rig: Rig; readonly own: AppWindow; readonly slots: ZoneHost; readonly zone: AppZoneHandle; readonly closed: () => number }
async function open(id: number): Promise<Open> {
  const kernel: FakeRuntimeKernel = new FakeRuntimeKernel(release(WASM, ['ui.text', 'files.opened'], {
    surfaces: MANIFEST.surfaces, limits: MANIFEST.limits, opens: { ...MANIFEST.opens, max_bytes: BigInt(MANIFEST.opens.max_bytes) },
    capabilities: [{ cap: 'ui.text', why: 'The text.', optional: false }, { cap: 'files.opened', why: 'Saving.', optional: false }],
  } as Parameters<typeof release>[2]));
  const r: Rig = rig(kernel, { textDrafts: async (appId: string) => textDrafts(browser.storage, ME, appId) });
  rigs.push(r);
  let closed: number = 0;
  const own: AppWindow = new AppWindow({ suspended: apps, close: (): void => { closed += 1; }, another: (): void => undefined, say: (text: string): void => { said.push(text); } }, windowAt(id));
  const slots: ZoneHost = slotsOf(hostOf(320, 400));
  const zone: AppZoneHandle = r.runtime.mountPane(slots, { ...tabOf(kernel.rel), placed: 'window', window: own });
  return { rig: r, own, slots, zone, closed: (): number => closed };
}
const shown = async (id: number): Promise<Open> => { const o: Open = await open(id); await until(() => o.slots.text.snapshot().field !== null, 6000); return o; };
const line = (o: Open): string | null => { const { saved } = o.slots.text.snapshot(); return saved.kind === 'new' ? saved.said : saved.kind; };
const menusOf = (o: Open): string[] => o.own.menus.map((m) => m.label);

describe('a new note', () => {
  it('opens empty, can be written in, and names its window and its menus', async () => {
    const o: Open = await shown(1);
    expect(o.slots.text.snapshot().field).toMatchObject({ text: '', readOnly: null });
    await until(() => menusOf(o).length > 0, 6000);
    expect([menusOf(o), o.own.snapshot().title]).toEqual([['File', 'Edit', 'View'], 'Untitled']);
    await until(() => line(o) === 'New note', 6000);
    o.slots.text.typed('milk');
    await until(() => line(o) === 'Not saved yet', 6000);
  });

  it('leaves nothing when it is closed empty', async () => {
    const o: Open = await shown(1);
    await o.zone.close('unmount');
    expect([apps.snapshot().entries, said, o.rig.audits[0]?.reason]).toEqual([[], [], 'unmount']);
  });

  it('is suspended when it is closed with something in it, the last word included, and comes back', async () => {
    const o: Open = await shown(1);
    o.slots.text.typed('milk\nbread');
    await o.zone.close('unmount');
    expect(o.rig.audits[0]?.reason).toBe('suspended');
    expect(apps.snapshot().entries).toMatchObject([{ title: 'milk', tooltip: '2 lines not saved', trouble: null, appVersion: expect.any(String) as string }]);
    expect(apps.snapshot().running.size).toBe(0);
    await apps.put(apps.snapshot().entries[0].id, { desk: 'd1', id: 9 });
    const again: Open = await shown(9);
    expect(again.slots.text.snapshot().field?.text).toBe('milk\nbread');
    again.slots.text.typed('');
    await again.zone.close('unmount');
    expect(apps.snapshot().entries).toEqual([]);
  });

  it('is there when the page comes back after it went without asking', async () => {
    const o: Open = await shown(1);
    o.slots.text.typed('milk');
    await until(() => apps.snapshot().entries.length === 1, 6000);
    await o.zone.close('host_shutdown');
    apps = browser.tab(ME);
    expect((await shown(1)).slots.text.snapshot().field?.text).toBe('milk');
  });

  it('asks for a name when it is saved, and is that file’s note from then on', async () => {
    const o: Open = await shown(1);
    o.slots.text.typed('# Plan for May\nmilk');
    o.own.choose({ kind: 'app', menu: 'file', row: 'save', role: null });
    await until(() => o.own.snapshot().asking !== null, 6000);
    const asked: ReturnType<AppWindow['snapshot']>['asking'] = o.own.snapshot().asking;
    expect([asked?.name, asked?.extension, new TextDecoder().decode(asked?.bytes)]).toEqual(['Plan for May', 'txt', '# Plan for May\nmilk']);
    let [text, n]: [string, number] = ['# Plan for May\nmilk', 1];
    const file: SavedFile = {
      name: () => 'Plan for May.txt', keptAs: 'f1', path: () => '/home/Documents/Plan for May.txt', onMoved: () => () => undefined, onChanged: () => () => undefined,
      read: async () => ({ rev: `v${n}`, bytes: new TextEncoder().encode(text) }),
      save: async (_base: string, bytes: Uint8Array) => { text = new TextDecoder().decode(bytes); n += 1; return { kind: 'saved', rev: `v${n}` }; },
    };
    o.own.saved(file);
    await until(() => line(o) === 'saved', 6000);
    o.own.at = windowAt(1, { file: file.path(), title: 'Plan for May.txt' });
    await until(() => o.own.snapshot().title === null, 6000);
    o.slots.text.typed('# Plan for May\nmilk, bread');
    await until(() => text.endsWith('bread'), 6000);
    await o.zone.close('unmount');
    expect(apps.snapshot().entries).toEqual([]);
  });

  it('is suspended, not waited for, when it closes while a name is asked', async () => {
    const o: Open = await shown(1);
    o.slots.text.typed('milk');
    o.own.choose({ kind: 'app', menu: 'file', row: 'save', role: null });
    await until(() => o.own.snapshot().asking !== null, 6000);
    await o.zone.close('unmount');
    expect(apps.snapshot().entries).toMatchObject([{ tooltip: '1 line not saved', trouble: null }]);
  });

  it('that was kept by a later Notepad stays kept, and the window closes', async () => {
    const held: Awaited<ReturnType<SuspendedApps['claim']>> = await apps.claim({ appId: APP_ID, appName: 'Notepad', appVersion: '9' }, () => windowAt(1));
    await held.keep({ version: 99, bytes: new Uint8Array([1]) }, 'x', null);
    held.release();
    const o: Open = await open(1);
    await until(() => o.closed() === 1, 6000);
    expect(apps.snapshot().entries).toMatchObject([{ trouble: 'unreadable', kept: { version: 99 } }]);
  });
});
