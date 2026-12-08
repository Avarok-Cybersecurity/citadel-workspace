/**
 * Each window's report for idle installs (idle-install.ts): when its member last used it and what
 * keeps it busy, told to every other window of this browser and heard from them, so any one of
 * them can judge whether the app as a whole is in use. The input, the channel, the clock and the
 * busy reasons are ports: the page's are in `pageActivityPorts`.
 */
import type { BusyReason, WindowReport } from './idle-install';

export interface Said extends WindowReport {
  readonly from: string;
}

export interface ActivityPorts {
  readonly now: () => number;
  /** Runs `run` on the member's input in this window; the result stops it. */
  readonly onInput: (run: () => void) => () => void;
  readonly busyNow: () => BusyReason[];
  /** Tells every other window; `listen` hears theirs. */
  readonly post: (said: Said) => void;
  readonly listen: (heard: (said: Said) => void) => () => void;
  readonly every: (ms: number, run: () => void) => () => void;
}

export interface WindowActivity {
  /** Every window's latest report, this one's as of now. */
  readonly reports: () => WindowReport[];
  readonly stop: () => void;
}

/** Whether a message on the channel is a window's report, not something else posted there. */
export const isWindowReport = (v: unknown): v is Said => typeof v === 'object' && v !== null
  && typeof (v as Said).from === 'string' && typeof (v as Said).lastInputMs === 'number'
  && typeof (v as Said).reportedMs === 'number' && Array.isArray((v as Said).busy);

export function startWindowActivity(ports: ActivityPorts, id: string, reportMs: number): WindowActivity {
  const others: Map<string, WindowReport> = new Map();
  let lastInputMs: number = ports.now();
  const own = (): Said => ({ from: id, lastInputMs, busy: ports.busyNow(), reportedMs: ports.now() });
  const stops: Array<() => void> = [
    ports.onInput((): void => { lastInputMs = ports.now(); }),
    ports.listen((said: Said): void => { if (said.from !== id) others.set(said.from, said); }),
    ports.every(reportMs, (): void => ports.post(own())),
  ];
  ports.post(own());
  return {
    reports: (): WindowReport[] => [own(), ...others.values()],
    stop: (): void => { stops.splice(0).forEach((s: () => void): void => s()); },
  };
}
