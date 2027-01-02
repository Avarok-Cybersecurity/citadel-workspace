/** `app_stop` through the production worker host (in-process), and how long its answer is waited for. */
import { afterEach, describe, expect, it } from 'vitest';
import type { StopAnswer } from '../../sdk/generated/StopAnswer';
import { encodeCbor } from '../cbor';
import type { Capability } from '../capabilities';
import { inspectArtifact, type LoadVerdict } from '../inspect';
import { launchAppInstance, type AppInstance, type Launch } from '../instance';
import { InstanceSlots } from '../instance-slots';
import { PendingStop, type StopRead } from '../instance-stop';
import { STANDARD_HOST_POLICY } from '../limits';
import { stopAsk } from '../worker-stop';
import type { DispatchClock } from '../dispatch';
import { appModule, callGroup, fixtureContext, FIXTURE_CLOSE_GRACE_MS, type AppModuleOptions } from './app-fixtures';
import { fakeNodes, type Recorder } from './fakes';
import { inProcess, realClock, until, type InProcess } from './in-process';
import { op } from './wasm-builder';

let rigs: InProcess[] = [];
afterEach((): void => { rigs.forEach((r: InProcess): void => r.close()); rigs = []; });

const AT: number = 2048;
const framed = (body: Uint8Array): Uint8Array => { const all: Uint8Array = new Uint8Array(4 + body.byteLength); new DataView(all.buffer).setUint32(0, body.byteLength, true); all.set(body, 4); return all; };
const answers = (a: StopAnswer): AppModuleOptions => ({ stop: op.i32(AT), data: [{ offset: AT, bytes: framed(encodeCbor(a)) }] });

async function started(options: AppModuleOptions, granted: readonly Capability[] = []): Promise<AppInstance> {
  const verdict: LoadVerdict = await inspectArtifact(appModule(options), new Set<Capability>(granted), 16);
  if (!verdict.ok) throw new Error(verdict.reasons.join(', '));
  const rig: InProcess = inProcess();
  rigs.push(rig);
  const rec: Recorder = { calls: [] };
  const l: Launch = launchAppInstance({
    appId: 'com.acme.test', module: verdict.module, granted: new Set<Capability>(granted), context: fixtureContext([...granted], FIXTURE_CLOSE_GRACE_MS),
    closeGraceMs: FIXTURE_CLOSE_GRACE_MS, pageUrl: 'https://work.avarok.net/', memory: { initialPages: 1, maxPages: 16 }, policy: STANDARD_HOST_POLICY, limits: { topics: null, p2p: null },
    ports: { nodes: fakeNodes(rec) }, clock: realClock, slots: new InstanceSlots(8), spawn: rig.spawn,
  });
  if (!l.ok) throw new Error('no slot');
  await until(() => l.instance.state === 'running', 2000);
  l.instance.start();
  return l.instance;
}
const asked = async (options: AppModuleOptions): Promise<StopRead> => (await started(options)).askStop();

describe('an app whose window closes', () => {
  it('is not asked when its module has no app_stop, and closes as it always did', async () => {
    const app: AppInstance = await started({});
    expect(await app.askStop()).toEqual({ kind: 'absent' });
    expect((await app.close('unmount')).ending).toBe('settled');
  });
  it('can go, or hands over what it has', async () => {
    expect(await asked(answers({ clean: true, failed: null, tooltip: '', kept: null }))).toEqual({ kind: 'clean' });
    const left: StopRead = await asked(answers({ clean: false, failed: null, tooltip: '3 lines', kept: { version: 2, bytes: new Uint8Array([1, 2]) } }));
    expect(left).toMatchObject({ kind: 'left', failed: null, tooltip: '3 lines', kept: { version: 2 } });
  });
  it('has lost nothing it does not say so of: an answer that does not read is a failure', async () => {
    expect(await asked({ stop: op.i32(AT), data: [{ offset: AT, bytes: framed(new Uint8Array([0xff, 0x00])) }] })).toMatchObject({ kind: 'left', kept: null, failed: expect.any(String) as string });
  });
  it('that stops by itself on being asked is said to have', async () => {
    expect(await asked({ stop: [...op.i32(-1), ...op.trapIfMinusOne, ...op.i32(0)] })).toEqual({ kind: 'crashed' });
  });
  it('is asked once, and only while it runs', async () => {
    const app: AppInstance = await started(answers({ clean: true, failed: null, tooltip: '', kept: null }));
    await app.close('unmount');
    expect(await app.askStop()).toEqual({ kind: 'not-running' });
  });
  it('is asked even where it waits for something that does not come', async () => {
    const args: Uint8Array = encodeCbor({ node_id: 'n1' });
    const groups: AppModuleOptions = { groups: ['nodes'] };
    const opts: AppModuleOptions = { ...groups, ...answers({ clean: true, failed: null, tooltip: '', kept: null }), event: callGroup(groups, 'nodes', 1, 1024, args.byteLength) };
    const app: AppInstance = await started({ ...opts, data: [...opts.data ?? [], { offset: 1024, bytes: args }] }, ['nodes.read']);
    expect(await app.askStop()).toEqual({ kind: 'clean' });
  });
});

/** Time that passes when told to. */
class Clock implements DispatchClock {
  private at: number = 0;
  private readonly due: { at: number; run: () => void }[] = [];
  now = (): number => this.at;
  after = (ms: number, run: () => void): (() => void) => { const one: { at: number; run: () => void } = { at: this.at + ms, run }; this.due.push(one); return (): void => { const i: number = this.due.indexOf(one); if (i >= 0) this.due.splice(i, 1); }; };
  pass(ms: number): void { this.at += ms; for (const d of this.due.filter((x) => x.at <= this.at)) { this.due.splice(this.due.indexOf(d), 1); d.run(); } }
}

describe('the time it has', () => {
  it('is three quarters of the grace; what is left is the close’s', async () => {
    const clock: Clock = new Clock();
    const stop: PendingStop = new PendingStop(clock, 2000);
    clock.pass(1499);
    expect(stop.left).toBe(501);
    clock.pass(1);
    expect(await stop.read).toEqual({ kind: 'late' });
    stop.end({ kind: 'clean' });
    expect([await stop.read, stop.left]).toEqual([{ kind: 'late' }, 500]);
  });
  it('is not spent waiting once all it asked for has come', () => {
    const clock: Clock = new Clock();
    let [quiet, times]: [boolean, number] = [false, 0];
    const ask: ReturnType<typeof stopAsk> = stopAsk(clock, () => quiet, (): void => { times += 1; });
    ask.check();
    ask.asked(1000);
    expect(times).toBe(0);
    quiet = true;
    ask.check();
    clock.pass(1000);
    expect(times).toBe(1);
  });
});
