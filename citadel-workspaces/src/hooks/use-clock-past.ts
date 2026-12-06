import { useEffect, useState } from 'react';

/**
 * Whether the wall clock has reached `at` (ms since the epoch); re-renders once when it does.
 * `null` is a moment that never comes.
 */
export function useClockPast(at: number | null): boolean {
  const [past, setPast] = useState<boolean>(() => at !== null && Date.now() >= at);
  useEffect(() => {
    if (at === null) {
      setPast(false);
      return undefined;
    }
    const wait: number = at - Date.now();
    if (wait <= 0) {
      setPast(true);
      return undefined;
    }
    setPast(false);
    const timer: ReturnType<typeof setTimeout> = setTimeout(() => setPast(true), wait);
    return () => clearTimeout(timer);
  }, [at]);
  return past;
}
