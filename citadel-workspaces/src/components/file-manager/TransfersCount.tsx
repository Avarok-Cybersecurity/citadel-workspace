/** How many transfers are under way, on whichever button leads to them: the bar's own, or a phone's menu. */
import { cn } from '@/lib/utils';

export interface TransfersControl {
  active: number;
  open: boolean;
  onToggle: () => void;
}

export function transfersLabel(active: number): string {
  return active > 0 ? `Transfers, ${active} active` : 'Transfers';
}

export function TransfersCount({ active, className }: { active: number; className?: string }): JSX.Element | null {
  if (active === 0) return null;
  return (
    <span className={cn('absolute grid h-[18px] min-w-[18px] place-items-center rounded-full bg-primary px-[4px] text-xs font-bold text-primary-foreground', className)} aria-hidden="true">
      {active}
    </span>
  );
}
