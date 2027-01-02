import { afterEach, describe, expect, it } from 'vitest';
import type { AppEvent } from '../../sdk/generated/AppEvent';
import type { Capability } from '../capabilities';
import { AppMeters, WORKERS_ANSWER_WITHIN_MS, type AppUse, type AppUses, type Metered } from '../app-meters';
import { inspectArtifact, type LoadVerdict } from '../inspect';
import { launchAppInstance, type AppInstance, type Launch } from '../instance';
import { InstanceSlots } from '../instance-slots';
import { STANDARD_HOST_POLICY } from '../limits';
import { WorkLedger } from '../work-ledger';
import type { FromWorker } from '../worker-protocol';
import { appModule, FIXTURE_CLOSE_GRACE_MS, fixtureContext, growOrTrap } from './app-fixtures';
import { ManualClock } from './fakes';
import { inProcess, realClock, until, type InProcess } from './in-process';
import { scripted, type Scripted } from './scripted-channel';

const taken: number[][] = [];
const ledger: WorkLedger = new WorkLedger((): number => 0);
const W: Metered = { key: 'w', installId: 'i', work: ledger, handsOut: true, takeBack: (units: number[]): void => { taken.push(units); } };
const PAGE: number = 65_536;
const GROW: AppEvent = { ui_action: { id: 'grow' } };
const said = (memoryPages: number, busyMs: number = 0, atMs: number = 0): FromWorker => ({ kind: 'measured', memoryPages, busyMs, atMs });
let rig: InProcess | null = null;
afterEach(() => { rig?.close(); rig = null; });

it('a real worker says how much memory its app holds, and what it grew by', async () => {
  const verdict: LoadVerdict = await inspectArtifact(appModule({ memory: { min: 1, max: 64 }, event: growOrTrap(3) }), new Set<Capability>(), 8);
  if (!verdict.ok) throw new Error(verdict.reasons.join());
  const [made, meters]: readonly [InProcess, AppMeters] = [inProcess(), new AppMeters(realClock)];
  rig = made;
  const launch: Launch = launchAppInstance({
    appId: 'a.b', module: verdict.module, granted: new Set<Capability>(), context: fixtureContext([], FIXTURE_CLOSE_GRACE_MS), closeGraceMs: FIXTURE_CLOSE_GRACE_MS, pageUrl: 'https://work.example/',
    memory: { initialPages: 1, maxPages: 8 }, policy: STANDARD_HOST_POLICY, limits: { topics: null, p2p: null }, ports: {}, clock: realClock, slots: new InstanceSlots(8), spawn: () => meters.of(W, made.spawn()),
  });
  if (!launch.ok) throw new Error('no slot');
  const app: AppInstance = launch.instance;
  await until(() => app.state === 'running', 2000);
  const first: AppUses = await meters.read(['w', 'elsewhere']);
  expect(first).toEqual(new Map([['w', { installId: 'i', work: null, handsOut: true, memory: PAGE, busyMs: expect.any(Number), cpu: null, silentMs: 0 }]]));
  expect(first.get('w')?.busyMs).toBeGreaterThan(0);
  app.postEvent(GROW);
  const grown: AppUse | undefined = (await meters.read(['w'])).get('w');
  expect(grown?.memory).toBe(4 * PAGE);
  expect(grown?.busyMs).toBeGreaterThan(first.get('w')?.busyMs ?? Infinity);
  expect(grown?.cpu).toBeGreaterThan(0);
  app.terminate();
  expect(await meters.read(['w'])).toEqual(new Map());
});

describe('a worker that is asked', () => {
  const start = (): { clock: ManualClock; worker: Scripted; meters: AppMeters } => {
    const [clock, worker]: readonly [ManualClock, Scripted] = [new ManualClock(), scripted()];
    const meters: AppMeters = new AppMeters(clock);
    meters.of(W, worker.channel);
    return { clock, worker, meters };
  };

  it('is asked nothing until somebody wants to know', () => {
    const { clock, worker } = start();
    clock.advance(60_000);
    expect(worker.sent).toEqual([]);
  });

  it('and is busy keeps what it said before, with how long it has been silent, and is not asked twice', async () => {
    const { clock, worker, meters } = start();
    const first: Promise<AppUses> = meters.read(['w']);
    worker.reply(said(2));
    expect((await first).get('w')).toEqual({ installId: 'i', work: null, handsOut: true, memory: 2 * PAGE, busyMs: 0, cpu: null, silentMs: 0 });
    const second: Promise<AppUses> = meters.read(['w']);
    clock.advance(WORKERS_ANSWER_WITHIN_MS);
    expect((await second).get('w')).toEqual({ installId: 'i', work: null, handsOut: true, memory: 2 * PAGE, busyMs: 0, cpu: null, silentMs: WORKERS_ANSWER_WITHIN_MS });
    clock.advance(1000);
    const third: Promise<AppUses> = meters.read(['w']);
    clock.advance(WORKERS_ANSWER_WITHIN_MS);
    expect((await third).get('w')?.silentMs).toBe(1000 + 2 * WORKERS_ANSWER_WITHIN_MS);
    expect(worker.sent).toHaveLength(2);
    worker.reply(said(3));
    const fourth: Promise<AppUses> = meters.read(['w']);
    worker.reply(said(3));
    expect((await fourth).get('w')).toEqual({ installId: 'i', work: null, handsOut: true, memory: 3 * PAGE, busyMs: 0, cpu: null, silentMs: 0 });
  });

  it('takes of one core what its calls took between two answers, and nothing is said of a long pause', async () => {
    const { worker, meters } = start();
    const after = async (busyMs: number, atMs: number): Promise<number | null | undefined> => { const reading: Promise<AppUses> = meters.read(['w']); worker.reply(said(1, busyMs, atMs)); return (await reading).get('w')?.cpu; };
    expect([await after(100, 1000), await after(350, 2000), await after(350, 3000), await after(4000, 63_000), await after(5100, 64_000)]).toEqual([null, 25, 0, null, 100]);
  });

  it('is forgotten when it ends, but not for one started in its place', async () => {
    const { clock, worker, meters } = start();
    const [old, next]: readonly [Scripted, Scripted] = [worker, scripted()];
    const before: ReturnType<AppMeters['of']> = meters.of(W, old.channel);
    const after: ReturnType<AppMeters['of']> = meters.of(W, next.channel);
    before.terminate();
    const reading: Promise<AppUses> = meters.read(['w']);
    clock.advance(WORKERS_ANSWER_WITHIN_MS);
    expect((await reading).has('w')).toBe(true);
    after.terminate();
    expect((await meters.read(['w'])).size).toBe(0);
    expect([old.terminated, next.terminated]).toEqual([1, 1]);
  });
});
