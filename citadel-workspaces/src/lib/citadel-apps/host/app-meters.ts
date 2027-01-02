/**
 * What the apps running in this page take, asked of each one's own worker: one question, one answer,
 * and nothing at all while nobody asks. A worker does one thing at a time, so one that does not
 * answer is busy inside a call: what it said before stands, with for how long it has been silent.
 */
import { PAGE_BYTES } from '../sdk/generated/AbiConstants';
import type { DispatchClock } from './dispatch';
import type { Work, WorkLedger } from './work-ledger';
import { isFromWorker, type FromWorker, type HostChannel, type ToWorker } from './worker-protocol';

/** Where an app runs, and as which installed app. */
export interface Metered {
  readonly key: string;
  readonly installId: string;
  /** What it says of the work it hands to other computers. */
  readonly work: WorkLedger;
  /** Whether it may reach other computers at all. */
  readonly handsOut: boolean;
  /** Asks it to take these units back. */
  readonly takeBack: (units: number[]) => void;
}

export interface AppUse {
  /** The installed app it is: what the agent counts by. */
  readonly installId: string;
  /** The WebAssembly memory it holds, in bytes, which never shrinks while it runs; null until it has answered. */
  readonly memory: number | null;
  /** The time spent in its calls since it opened, in ms; null until it has answered. */
  readonly busyMs: number | null;
  /** The share of one core its calls took between its last two answers, in percent; null without two near enough to each other. */
  readonly cpu: number | null;
  /** For how long the question now open has had no answer, in ms; 0 when it answered. */
  readonly silentMs: number;
  /** The work it hands to other computers, as it reports it; null when it has reported none. */
  readonly work: Work | null;
  readonly handsOut: boolean;
}
export type AppUses = ReadonlyMap<string, AppUse>;

/** How long a reading waits for the answers: a later one is in the next. */
export const WORKERS_ANSWER_WITHIN_MS: number = 150;

/** Two answers further apart than this say nothing of now. */
const APART_MS: number = 12_000;
type Measured = Extract<FromWorker, { kind: 'measured' }>;

class Meter {
  private last: Measured | null = null;
  private cpu: number | null = null;
  private askedAt: number | null = null;
  private told: (() => void)[] = [];

  constructor(private readonly app: Metered, private readonly channel: HostChannel, private readonly clock: DispatchClock) {
    channel.addEventListener('message', ({ data }: MessageEvent<unknown>): void => {
      if (!isFromWorker(data) || data.kind !== 'measured') return;
      const ms: number = this.last === null ? 0 : data.atMs - this.last.atMs;
      this.cpu = this.last === null || ms <= 0 || ms > APART_MS ? null : Math.min(100, ((data.busyMs - this.last.busyMs) / ms) * 100);
      this.last = data;
      this.askedAt = null;
      for (const tell of this.told.splice(0)) tell();
    });
  }

  ask(): Promise<void> {
    if (this.askedAt === null) { this.askedAt = this.clock.now(); this.channel.postMessage({ kind: 'measure' }, []); }
    return new Promise<void>((resolve: () => void): void => {
      const cancel: () => void = this.clock.after(WORKERS_ANSWER_WITHIN_MS, resolve);
      this.told.push((): void => { cancel(); resolve(); });
    });
  }

  stopWork(hosts: readonly string[]): void {
    const units: number[] = hosts.flatMap((host: string): number[] => this.app.work.take(host));
    if (units.length > 0) this.app.takeBack(units);
  }

  get use(): AppUse { return { installId: this.app.installId, work: this.app.work.read(), handsOut: this.app.handsOut, memory: this.last === null ? null : this.last.memoryPages * PAGE_BYTES, busyMs: this.last?.busyMs ?? null, cpu: this.cpu, silentMs: this.askedAt === null ? 0 : this.clock.now() - this.askedAt }; }
}

export class AppMeters {
  private readonly meters: Map<string, Meter> = new Map<string, Meter>();

  constructor(private readonly clock: DispatchClock) {}

  /** The worker of the app placed as `key`, to be asked until it is ended. */
  of(app: Metered, channel: HostChannel): HostChannel {
    const { key }: Metered = app;
    const meter: Meter = new Meter(app, channel, this.clock);
    this.meters.set(key, meter);
    return {
      postMessage: (message: ToWorker, transfer: Transferable[]): void => channel.postMessage(message, transfer),
      addEventListener: (type: 'message', listener: (event: MessageEvent<unknown>) => void): void => channel.addEventListener(type, listener),
      terminate: (): void => {
        if (this.meters.get(key) === meter) this.meters.delete(key);
        channel.terminate();
      },
    };
  }

  /** Takes back what the app drawn as `key` has running on the computers `hosts` (work-ledger.ts). */
  stopWork(key: string, hosts: readonly string[]): void { this.meters.get(key)?.stopWork(hosts); }

  /** What each of `keys` takes now; one that runs in no worker of this page is left out. */
  async read(keys: readonly string[]): Promise<AppUses> {
    const here: readonly (readonly [string, Meter])[] = keys.flatMap((key: string): readonly (readonly [string, Meter])[] => { const m: Meter | undefined = this.meters.get(key); return m === undefined ? [] : [[key, m]]; });
    await Promise.all(here.map(([, m]: readonly [string, Meter]): Promise<void> => m.ask()));
    return new Map<string, AppUse>(here.map(([key, m]: readonly [string, Meter]): [string, AppUse] => [key, m.use]));
  }
}
