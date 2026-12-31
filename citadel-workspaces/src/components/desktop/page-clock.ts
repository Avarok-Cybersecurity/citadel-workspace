import type { ClockPort } from './desk-ports';

/** The wall clock and the page's timers. */
export const deskClock: ClockPort = {
  now: (): number => Date.now(),
  after: (ms: number, run: () => void): (() => void) => { const timer: ReturnType<typeof setTimeout> = setTimeout(run, ms); return (): void => clearTimeout(timer); },
  every: (ms: number, run: () => void): (() => void) => { const timer: ReturnType<typeof setInterval> = setInterval(run, ms); return (): void => clearInterval(timer); },
};
