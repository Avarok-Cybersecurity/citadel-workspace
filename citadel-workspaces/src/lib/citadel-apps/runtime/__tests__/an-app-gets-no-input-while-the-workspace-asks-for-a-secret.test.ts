/**
 * While the workspace's identity dialog is open (input-hold.ts), a running app is given nothing the
 * person presses, points at or types: on the shipped path, from the canvas and its region's element
 * to the messages the page posts to the app's worker. Dispatched straight at the app's own elements,
 * so what is proved does not rest on the dialog being over them. The doubles are runtime-rig.ts's.
 *
 * Negative control (applied, seen red, reverted): `allows` answering true lets every one through.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { createEvent, fireEvent, findByRole } from '@testing-library/dom';
import { appModule, callGroup, type AppModuleOptions } from '../../host/__tests__/app-fixtures';
import { until } from '../../host/__tests__/in-process';
import { recordingSurface } from '../../host/__tests__/recording-surface';
import { decodeCbor, encodeCbor, type Decoded } from '../../host/cbor';
import type { ToWorker } from '../../host/worker-protocol';
import type { AppEvent } from '../../sdk/generated/AppEvent';
import { InputHold } from '../input-hold';
import { zoneInput, type ZoneInput } from '../zone-input';
import { FakeRuntimeKernel, hostOf, release, rig, slotsOf, zoneOf, type Rig } from './runtime-rig';

let rigs: Rig[] = [];
afterEach(() => {
  rigs.forEach((r: Rig) => r.close());
  rigs = [];
  document.body.innerHTML = '';
});

const DRAW_AT: number = 1024;
const DRAW: Uint8Array = encodeCbor({ commands: [{ clear: { color: 0 } }, { region: { id: 'node-a', x: 0, y: 0, w: 16, h: 16, label: 'Ann, lead', role: 'button' } }] });
function regionApp(): Uint8Array {
  const base: AppModuleOptions = { groups: ['canvas'] };
  return appModule({ ...base, event: callGroup(base, 'canvas', 2, DRAW_AT, DRAW.byteLength), data: [{ offset: DRAW_AT, bytes: DRAW }] });
}
const kindsSent = (r: Rig): string[] => r.sent.flatMap((m: ToWorker): string[] => {
  if (m.kind !== 'event') return [];
  const d: Decoded = decodeCbor(m.event);
  return d.ok && typeof d.value === 'object' && d.value !== null ? Object.keys(d.value) : [];
});

describe('while the workspace asks for a secret', () => {
  it('a running app is not told of a press on what it drew, and is again once it is over', async () => {
    const hold: InputHold = new InputHold();
    const kernel: FakeRuntimeKernel = new FakeRuntimeKernel(release(regionApp(), []));
    const r: Rig = rig(kernel, { inputHold: hold }, undefined, () => recordingSurface());
    rigs.push(r);
    const host: HTMLDivElement = hostOf(320);
    r.runtime.mount(slotsOf(host), zoneOf(kernel.rel));
    await until(() => host.dataset.appState === 'running', 4000);
    const region: HTMLElement = await findByRole(host, 'button', { name: 'Ann, lead' }, { timeout: 4000 });
    const canvas: HTMLCanvasElement = host.querySelector('canvas') as HTMLCanvasElement;
    const press = (): void => {
      fireEvent.keyDown(region, { key: 'Enter' });
      fireEvent.click(canvas, { clientX: 8, clientY: 8 });
    };
    const release1: () => void = hold.hold();
    const release2: () => void = hold.hold();
    press();
    release1();
    press();
    expect(kindsSent(r)).not.toContain('activate');
    release2();
    press();
    expect(kindsSent(r).filter((k: string): boolean => k === 'activate')).toHaveLength(2);
  });

  it('keys, pointers and the wheel on the canvas are held and never told later; a paste is no event at all', () => {
    const hold: InputHold = new InputHold();
    const got: AppEvent[] = [];
    const input: ZoneInput = zoneInput(() => (): void => undefined);
    void input.port.Subscribe({ kinds: ['pointer', 'wheel', 'key', 'focus', 'visibility'] });
    const canvas: HTMLCanvasElement = document.body.appendChild(document.createElement('canvas'));
    canvas.tabIndex = 0;
    const detach: () => void = input.attach(canvas, (e: AppEvent): void => { if (hold.allows(e)) got.push(e); }, (): void => undefined);
    const everything = (): void => {
      fireEvent.keyDown(canvas, { key: 's' });
      fireEvent.keyUp(canvas, { key: 's' });
      fireEvent.pointerDown(canvas);
      fireEvent.pointerMove(canvas);
      fireEvent.wheel(canvas, { deltaY: 1 });
      fireEvent(canvas, createEvent.paste(canvas));
    };
    const release: () => void = hold.hold();
    everything();
    release();
    expect(got).toEqual([]);
    everything();
    expect(got.map((e: AppEvent): string => Object.keys(e)[0])).toEqual(['key', 'key', 'pointer', 'pointer', 'wheel']);
    detach();
  });

  it('what is not the person’s input goes on', () => {
    const hold: InputHold = new InputHold();
    hold.hold();
    expect(hold.allows('resume')).toBe(true);
    expect(hold.allows({ resize: { width: 1, height: 1, dpr: 1 } })).toBe(true);
    expect(hold.allows({ ui_action: { id: 'x' } })).toBe(false);
  });
});
