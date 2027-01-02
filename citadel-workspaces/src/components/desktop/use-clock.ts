/** The time of day as the taskbar shows it, in the reader's own format, kept current to the minute. */
import { useEffect, useState } from 'react';
import { timeOfDay } from '@/lib/desktop/time-of-day';
import type { ClockPort } from './desk-ports';

export function useClock(clock: ClockPort): string {
  const [shown, setShown] = useState<string>((): string => timeOfDay(clock.now()));
  // Checked more often than it changes, so the minute turns over within a few seconds of the wall clock's.
  useEffect((): (() => void) => {
    return clock.every(5_000, (): void => setShown(timeOfDay(clock.now())));
  }, [clock]);
  return shown;
}
