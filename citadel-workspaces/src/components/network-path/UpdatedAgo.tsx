/** How fresh a network map is: "Updated 4 s ago", ticking each second, its dot pulsing as a snapshot lands (Full motion only). */
import { useEffect, useState } from 'react';
import { cn } from '@/lib/utils';
import { updatedAgo } from '@/lib/network-path/copy';

function useNow(): number {
  const [now, setNow] = useState<number>(Date.now);
  useEffect((): (() => void) => {
    const timer: ReturnType<typeof setInterval> = setInterval((): void => setNow(Date.now()), 1000);
    return (): void => clearInterval(timer);
  }, []);
  return now;
}

/** `live`: whether the agent is still sending, which the caller knows. */
export function UpdatedAgo({ timestamp, seq, live, moving }: { timestamp: number; seq: bigint; live: boolean; moving: boolean }): JSX.Element {
  const now: number = useNow();
  return (
    <>
      {/* Keyed by the snapshot, so a new one restarts the ring. */}
      <span key={seq.toString()} className={cn('relative h-[8px] w-[8px] shrink-0 rounded-full', live ? 'bg-success-emphasis' : 'bg-muted-foreground', live && moving && 'np-pulse')} aria-hidden="true" />
      <span>{updatedAgo(timestamp, now)}</span>{live && <span>· live</span>}
    </>
  );
}
