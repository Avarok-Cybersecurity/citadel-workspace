/**
 * "Network path", and how fresh the graph is: "Updated 4 s ago · live", ticking each second, with
 * the dot pulsing when a new snapshot lands (Full motion only).
 */
import { useEffect, useState } from 'react';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import { cn } from '@/lib/utils';
import { updatedAgo } from '@/lib/network-path/copy';

interface NetworkPathHeaderProps {
  timestamp: number | null;
  seq: bigint | null;
  phone: boolean;
  moving: boolean;
}

function useNow(running: boolean): number {
  const [now, setNow] = useState<number>(Date.now);
  useEffect((): (() => void) | undefined => {
    if (!running) return undefined;
    const timer: ReturnType<typeof setInterval> = setInterval((): void => setNow(Date.now()), 1000);
    return (): void => clearInterval(timer);
  }, [running]);
  return now;
}

export function NetworkPathHeader({ timestamp, seq, phone, moving }: NetworkPathHeaderProps): JSX.Element {
  const now: number = useNow(timestamp !== null);
  return (
    <div className={cn('flex items-center gap-[12px] border-b border-border', phone ? 'py-[6px] pl-[14px] pr-[60px]' : 'py-[12px] pl-[18px] pr-[60px]')}>
      <div className="min-w-0 flex-1">
        <DialogPrimitive.Title className="m-0 text-[16px] font-semibold text-foreground">Network path</DialogPrimitive.Title>
        <div className="flex items-center gap-[6px] text-[12px] text-muted-foreground" data-testid="np-updated">
          {timestamp === null ? <span>Waiting for the agent</span> : (
            <>
              {/* Keyed by the snapshot, so a new one restarts the ring. */}
              <span key={seq?.toString()} className={cn('relative h-[8px] w-[8px] rounded-full bg-success-emphasis', moving && 'np-pulse')} aria-hidden="true" />
              <span>{updatedAgo(timestamp, now)}</span><span>· live</span>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
