/**
 * This call's health, read once a second while it is live; null before the first reading.
 */
import { useEffect, useState } from 'react';
import { useCall } from '@/lib/call/call-context';
import type { CallHealth, CallHealthReading } from '@/lib/call/call-health';

const READ_EVERY_MS: number = 1_000;

export function useCallHealthReading(live: boolean): CallHealthReading | null {
  const { health } = useCall();
  const [reading, setReading] = useState<CallHealthReading | null>(null);
  useEffect(() => {
    if (!live) {
      setReading(null);
      return;
    }
    const read = (): void => {
      const current: CallHealth | null = health();
      setReading(current === null ? null : current.read());
    };
    read();
    const id: number = window.setInterval(read, READ_EVERY_MS);
    return (): void => window.clearInterval(id);
  }, [live, health]);
  return reading;
}
