/**
 * What the apps running in this page take, asked of each one's own worker: one question, one answer,
 * and nothing at all while nobody asks. A worker does one thing at a time, so one that does not
 * answer is busy inside a call: what it said before stands, with for how long it has been silent.
 */
import { PAGE_BYTES } from '../sdk/generated/AbiConstants';
import type { DispatchClock } from './dispatch';
import { isFromWorker, type HostChannel, type ToWorker } from './worker-protocol';

/** Where an app runs, and as which installed app. */
export interface Metered { readonly key: string; readonly installId: string }

export interface AppUse {
  /** The installed app it is: what the agent counts by. */
  readonly installId: string;
  /** The WebAssembly memory it holds, in bytes, which never shrinks while it runs; null until it has answered. */
  readonly memory: number | null;
  /** For how long the question now open has had no answer, in ms; 0 when it answered. */
  readonly silentMs: number;
}
export type AppUses = ReadonlyMap<string, AppUse>;

/** How long a reading waits for the answers: a later one is in the next. */
export const WORKERS_ANSWER_WITHIN_MS: number = 150;

class Meter {
  private memory: number | null = null;
  private askedAt: number | null = null;
  private told: (() => void)[] = [];

  constructor(private readonly installId: string, private readonly channel: HostChannel, private readonly clock: DispatchClock) {
    channel.addEventListener('message', ({ data }: MessageEvent<unknown>): void => {
      if (!isFromWorker(data) || data.kind !== 'measured') return;
      this.memory = data.memoryPages * PAGE_BYTES;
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

  get use(): AppUse { return { installId: this.installId, memory: this.memory, silentMs: this.askedAt === null ? 0 : this.clock.now() - this.askedAt }; }
}

export class AppMeters {
  private readonly meters: Map<string, Meter> = new Map<string, Meter>();

  constructor(private readonly clock: DispatchClock) {}

  /** The worker of the app placed as `key`, to be asked until it is ended. */
  of({ key, installId }: Metered, channel: HostChannel): HostChannel {
    const meter: Meter = new Meter(installId, channel, this.clock);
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

  /** What each of `keys` takes now; one that runs in no worker of this page is left out. */
  async read(keys: readonly string[]): Promise<AppUses> {
    const here: readonly (readonly [string, Meter])[] = keys.flatMap((key: string): readonly (readonly [string, Meter])[] => { const m: Meter | undefined = this.meters.get(key); return m === undefined ? [] : [[key, m]]; });
    await Promise.all(here.map(([, m]: readonly [string, Meter]): Promise<void> => m.ask()));
    return new Map<string, AppUse>(here.map(([key, m]: readonly [string, Meter]): [string, AppUse] => [key, m.use]));
  }
}
