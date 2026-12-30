/** The time of day as the taskbar shows it, in the reader's own format, kept current to the minute. */
import { useEffect, useState } from 'react';
import type { ClockPort } from './desk-ports';

const format = (at: number): string => new Date(at).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });

export function useClock(clock: ClockPort): string {
  const [shown, setShown] = useState<string>((): string => format(clock.now()));
  // Checked more often than it changes, so the minute turns over within a few seconds of the wall clock's.
  useEffect((): (() => void) => {
    return clock.every(5_000, (): void => setShown(format(clock.now())));
  }, [clock]);
  return shown;
}
