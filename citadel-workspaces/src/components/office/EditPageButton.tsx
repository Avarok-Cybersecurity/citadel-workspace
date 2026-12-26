/**
 * "Edit Page", at the right end of the space's tab row while its page is on screen.
 *
 * To someone who may not edit it stays in sight, greyed, and says why: on hover, on keyboard focus,
 * and on a press, because a finger can do neither of the first two. So it is `aria-disabled` and
 * never `disabled`, which would take the focus and the press away from it. On a phone it is the
 * pencil alone; the words would take the tabs' room.
 */
import { useState, type MouseEvent } from 'react';
import { Pencil } from 'lucide-react';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';
import type { PageEdit } from './office-header-slot';

/** The whole 44px is the target, as a tab's is; what is drawn in it is PILL. */
const TARGET: string = 'group/edit flex h-[44px] min-w-[44px] shrink-0 items-center justify-center focus-visible:outline-none';
const PILL: string = 'flex h-[32px] items-center justify-center gap-[7px] rounded-[9px] border px-[11px] text-sm font-medium transition-colors max-md:h-[40px] max-md:w-[40px] max-md:px-0 group-focus-visible/edit:ring-2 group-focus-visible/edit:ring-ring';
const READY: string = 'border-primary-accent/50 text-primary-accent group-hover/edit:border-primary-accent group-hover/edit:bg-primary-accent/15 group-hover/edit:text-foreground';
const BLOCKED: string = 'border-border text-muted-foreground opacity-75';

export function EditPageButton({ edit }: { edit: PageEdit }): JSX.Element {
  const [explained, setExplained] = useState<boolean>(false);
  const blocked: boolean = edit.blocked !== null;
  const press = (event: MouseEvent<HTMLButtonElement>): void => {
    if (!blocked) { edit.start(); return; }
    // Radix closes a tooltip on a press; this one is what the press asked for.
    event.preventDefault();
    setExplained(true);
  };
  return (
    <TooltipProvider>
      <Tooltip delayDuration={200} open={blocked && explained} onOpenChange={setExplained}>
        <TooltipTrigger asChild>
          <button type="button" aria-label="Edit Page" aria-disabled={blocked || undefined} onClick={press} className={cn(TARGET, blocked && 'cursor-not-allowed')} data-testid="office-edit-content">
            <span className={cn(PILL, blocked ? BLOCKED : READY)}>
              <Pencil aria-hidden className="h-[16px] w-[16px] shrink-0" />
              <span className="max-md:hidden">Edit Page</span>
            </span>
          </button>
        </TooltipTrigger>
        <TooltipContent side="bottom" align="end" className="max-w-[min(280px,calc(100vw-16px))]" data-testid="office-edit-reason">{edit.blocked}</TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}
