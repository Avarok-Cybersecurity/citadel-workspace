/** "Network path", and how fresh the graph is. */
import * as DialogPrimitive from '@radix-ui/react-dialog';
import { cn } from '@/lib/utils';
import { UpdatedAgo } from './UpdatedAgo';

interface NetworkPathHeaderProps {
  timestamp: number | null;
  seq: bigint | null;
  phone: boolean;
  moving: boolean;
}

export function NetworkPathHeader({ timestamp, seq, phone, moving }: NetworkPathHeaderProps): JSX.Element {
  return (
    <div className={cn('flex items-center gap-[12px] border-b border-border', phone ? 'py-[6px] pl-[14px] pr-[60px]' : 'py-[12px] pl-[18px] pr-[60px]')}>
      <div className="min-w-0 flex-1">
        <DialogPrimitive.Title className="m-0 text-[16px] font-semibold text-foreground">Network path</DialogPrimitive.Title>
        <div className="flex items-center gap-[6px] text-[12px] text-muted-foreground" data-testid="np-updated">
          {timestamp === null || seq === null ? <span>Waiting for the agent</span> : <UpdatedAgo timestamp={timestamp} seq={seq} live moving={moving} />}
        </div>
      </div>
    </div>
  );
}
