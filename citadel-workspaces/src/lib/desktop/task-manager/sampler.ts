/**
 * The Task Manager's one timer. While its window is on screen each source is asked at the pace a
 * person chose, a source still answering is not asked again, and what there is by then is told once,
 * so one round is one change of the window. Hidden, closed or paused, nothing runs.
 */
import type { BooleanSignal } from '@/lib/browser-signals';
import type { Pace } from './view-state';

/** Each answers with what it knows, or with why it knows nothing: none of them rejects. */
export type Sources<S> = { readonly [K in keyof S]: () => Promise<S[K]> };
export interface SamplerPorts {
  readonly now: () => number;
  /** Runs `run` once, `ms` from now; returns the cancel. */
  readonly after: (ms: number, run: () => void) => () => void;
}
/** How long a round waits for its answers: a later one is told in the next. */
export const ANSWERS_WITHIN_MS: number = 250;

export interface Asked<S> {
  readonly ports: SamplerPorts;
  readonly sources: Sources<S>;
  readonly shown: BooleanSignal;
  readonly pace: () => Pace;
  readonly say: (at: number, known: Partial<S>) => void;
}
export interface Sampler { /** The pace is another one. */ readonly changed: () => void; readonly stop: () => void }

export function sample<S>({ ports, sources, shown, pace, say }: Asked<S>): Sampler {
  const out: Set<keyof S> = new Set();
  let known: Partial<S> = {};
  let cancel: (() => void) | null = null;
  let live: boolean = true;

  const rest = (): void => { cancel?.(); cancel = null; };
  const ask = <K extends keyof S>(name: K): void => {
    if (out.has(name)) return;
    out.add(name);
    void sources[name]().then((answer: S[K]): void => { known = { ...known, [name]: answer }; }).finally((): void => { out.delete(name); });
  };
  const round = (): void => {
    rest();
    const every: Pace = pace();
    if (!live || every === null || !shown.read()) return;
    (Object.keys(sources) as (keyof S)[]).forEach(ask);
    cancel = ports.after(ANSWERS_WITHIN_MS, (): void => {
      say(ports.now(), known);
      cancel = ports.after(every * 1000 - ANSWERS_WITHIN_MS, round);
    });
  };
  const off: () => void = shown.subscribe((): void => { if (!shown.read()) rest(); else if (cancel === null) round(); });
  round();
  return { changed: round, stop: (): void => { live = false; rest(); off(); } };
}
