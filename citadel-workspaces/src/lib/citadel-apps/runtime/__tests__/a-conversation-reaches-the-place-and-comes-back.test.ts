/**
 * The whole page path of `ui.conversation`: a mounted app shows a conversation at init through the
 * real runtime and the in-process worker's dispatcher, the page's store holds it, what the person
 * sends reaches the running app as AppEvent `conversation`, and nothing of it outlives the app.
 */
import { afterEach, describe, expect, it } from 'vitest';
import type { CapabilityRequest } from 'citadel-workspace-client-ts';
import { cap } from '@/test/app-manifests';
import { callGroup, appModule, type AppModuleOptions } from '../../host/__tests__/app-fixtures';
import { until } from '../../host/__tests__/in-process';
import { decodeCbor, encodeCbor, type Decoded } from '../../host/cbor';
import type { ToWorker } from '../../host/worker-protocol';
import { view } from '../../conversation/__tests__/conversation-fixtures';
import type { AppZoneHandle, ZoneHost } from '@/components/office/app-zone/app-zone-environment';
import { FakeRuntimeKernel, hostOf, release, rig, slotsOf, zoneOf, type Rig } from './runtime-rig';

const SHOW_ARGS: Uint8Array = encodeCbor({ face: { view: view() } });
const SHOW_AT: number = 1024;

function showsAtInit(): Uint8Array {
  const base: AppModuleOptions = { groups: ['conversation'] };
  return appModule({ ...base, init: [...callGroup(base, 'conversation', 1, SHOW_AT, SHOW_ARGS.byteLength), 0x41, 0x00], data: [{ offset: SHOW_AT, bytes: SHOW_ARGS }] });
}

const CAPABILITIES: CapabilityRequest[] = [cap('canvas'), { cap: 'ui.conversation', why: 'Shows your machines’ notes', optional: false }];

let rigs: Rig[] = [];
afterEach(() => {
  rigs.forEach((r: Rig) => r.close());
  rigs = [];
  document.body.innerHTML = '';
});

function mounted(granted: Parameters<typeof release>[1]): { r: Rig; host: HTMLDivElement; slots: ZoneHost; handle: AppZoneHandle } {
  const kernel: FakeRuntimeKernel = new FakeRuntimeKernel(release(showsAtInit(), granted, { capabilities: CAPABILITIES }));
  const r: Rig = rig(kernel);
  rigs.push(r);
  const host: HTMLDivElement = hostOf(320);
  const slots: ZoneHost = slotsOf(host);
  return { r, host, slots, handle: r.runtime.mount(slots, zoneOf(kernel.rel)) };
}

const heard = (r: Rig): unknown[] => r.sent.flatMap((m: ToWorker): unknown[] => {
  if (m.kind !== 'event') return [];
  const d: Decoded = decodeCbor(m.event);
  return d.ok && typeof d.value === 'object' && d.value !== null && 'conversation' in d.value ? [d.value] : [];
});

describe('a conversation the mounted app shows', () => {
  it('is in the app’s place, sends back what the person writes, and goes with the app', async () => {
    const { r, host, slots, handle } = mounted(['ui.conversation']);
    await until(() => host.dataset.appState === 'running' && slots.conversation.snapshot().face !== null, 4000);
    expect(slots.conversation.snapshot().face).toEqual({ view: view() });
    slots.conversation.setDraft('take the tests');
    slots.conversation.send(['dgx']);
    expect(heard(r)).toEqual([{ conversation: { send: { send: 1, to: ['dgx'], text: 'take the tests' } } }]);
    await handle.close('unmount');
    expect(slots.conversation.snapshot()).toMatchObject({ face: null, draft: '' });
  });

  it('is not shown for an install that was not granted it', async () => {
    const { host, slots } = mounted([]);
    await until(() => host.dataset.appState === 'running' || host.dataset.appState === 'stopped', 4000);
    expect(slots.conversation.snapshot().face).toBeNull();
  });
});
