/** The wall clock to the minute, kept current: what the bars write the time and the day from. */
import { useEffect, useState } from 'react';
import type { ClockPort } from './desk-ports';

const MINUTE: number = 60_000;
const minuteOf = (at: number): number => Math.floor(at / MINUTE) * MINUTE;

export function useClock(clock: ClockPort): number {
  const [shown, setShown] = useState<number>((): number => minuteOf(clock.now()));
  // Checked more often than it changes, so the minute turns over within a few seconds of the wall clock's.
  useEffect((): (() => void) => clock.every(5_000, (): void => setShown(minuteOf(clock.now()))), [clock]);
  return shown;
}
