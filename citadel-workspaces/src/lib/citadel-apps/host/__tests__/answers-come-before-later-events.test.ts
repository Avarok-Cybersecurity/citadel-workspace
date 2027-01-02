/**
 * The order an app is told things in: what it asked and was answered comes before what happened
 * after the answer. An app told of a keystroke before "your field is shown" has to guess.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { decodeCbor, encodeCbor, isCborMap, type Decoded } from '../cbor';
import type { Capability } from '../capabilities';
import { inspectArtifact, type LoadVerdict } from '../inspect';
import { launchAppInstance, type AppInstance, type Launch } from '../instance';
import { InstanceSlots } from '../instance-slots';
import { STANDARD_HOST_POLICY } from '../limits';
import type { HostPorts, PortAnswer } from '../ports';
import type * as WorkerGuest from '../worker-guest';
import { appModule, callGroup, fixtureContext, FIXTURE_CLOSE_GRACE_MS, type AppModuleOptions } from './app-fixtures';
import { fakeNodes } from './fakes';
import { inProcess, realClock, until, type InProcess } from './in-process';
import { op } from './wasm-builder';

const { told } = vi.hoisted(() => ({ told: [] as string[] }));
// Only listens to what reaches the guest; the host and the guest are the real ones.
vi.mock('../worker-guest', async (original) => {
  const real: typeof WorkerGuest = await original();
  const withBytes: typeof real.withBytes = (guest, bytes, call) => {
    const event: Decoded = decodeCbor(bytes);
    if (call === guest.event && event.ok) told.push(typeof event.value === 'string' ? event.value : isCborMap(event.value) ? Object.keys(event.value)[0] : '?');
    return real.withBytes(guest, bytes, call);
  };
  const askStop: typeof real.askStop = (guest) => { told.push('stop?'); return real.askStop(guest); };
  return { ...real, withBytes, askStop };
});

const ARGS: Uint8Array = encodeCbor({ node_id: 'n1' });
const AT: number = 2048;
const CAN_GO: Uint8Array = encodeCbor({ clean: true, failed: null, tooltip: '', kept: null });
const GROUPS: AppModuleOptions = { groups: ['nodes'] };
let rig: InProcess;
beforeEach((): void => { told.length = 0; rig = inProcess(); });
afterEach((): void => rig.close());

/** An app that asks for a node on every event, and the answer to its first question. */
async function asking(): Promise<{ app: AppInstance; answer: () => Promise<void> }> {
  const module: Uint8Array = appModule({ ...GROUPS, data: [{ offset: 1024, bytes: ARGS }, { offset: AT, bytes: new Uint8Array([CAN_GO.byteLength, 0, 0, 0, ...CAN_GO]) }], stop: op.i32(AT), event: callGroup(GROUPS, 'nodes', 1, 1024, ARGS.byteLength) });
  const granted: ReadonlySet<Capability> = new Set<Capability>(['nodes.read']);
  const verdict: LoadVerdict = await inspectArtifact(module, granted, 16);
  if (!verdict.ok) throw new Error(verdict.reasons.join(', '));
  const open: ((a: PortAnswer) => void)[] = [];
  const nodes: NonNullable<HostPorts['nodes']> = { ...fakeNodes({ calls: [] }), NodeGet: () => new Promise((resolve) => { open.push(resolve as (a: PortAnswer) => void); }) };
  const l: Launch = launchAppInstance({
    appId: 'com.acme.test', module: verdict.module, granted, context: fixtureContext([...granted], FIXTURE_CLOSE_GRACE_MS),
    closeGraceMs: FIXTURE_CLOSE_GRACE_MS, pageUrl: 'https://work.avarok.net/', memory: { initialPages: 1, maxPages: 16 }, policy: STANDARD_HOST_POLICY, limits: { topics: null, p2p: null },
    ports: { nodes }, clock: realClock, slots: new InstanceSlots(8), spawn: rig.spawn,
  });
  if (!l.ok) throw new Error('no slot');
  await until(() => l.instance.state === 'running', 2000);
  l.instance.start();
  await until(() => open.length === 1, 2000);
  return { app: l.instance, answer: async (): Promise<void> => { open[0]({ refused: { policy: 'x' } }); for (let i: number = 0; i < 5; i += 1) await Promise.resolve(); } };
}

describe('what an app is told', () => {
  it('is an answer first, then what happened after it', async () => {
    const { app, answer } = await asking();
    await answer();
    app.postEvent({ focus: { focused: false } });
    await until(() => told.length === 3, 2000);
    expect(told).toEqual(['init', 'reply_ready', 'focus']);
  });

  it('control: what happened before the answer comes before it', async () => {
    const { app, answer } = await asking();
    app.postEvent({ focus: { focused: false } });
    await answer();
    await until(() => told.length === 3, 2000);
    expect(told).toEqual(['init', 'focus', 'reply_ready']);
  });

  it('is a keystroke before the question whether it can close, right behind it', async () => {
    const { app, answer } = await asking();
    await answer();
    app.postEvent({ key: { down: true, key: 'a', code: 'KeyA', repeat: false, modifiers: { shift: false, ctrl: false, alt: false, meta: false } } });
    expect(await app.askStop()).toEqual({ kind: 'clean' });
    expect(told).toEqual(['init', 'reply_ready', 'key', 'stop?']);
  });
});
