/**
 * The node bar's less-used actions on a phone, behind one "⋯": beside four 44px buttons the node's own
 * name lost its last letters, and while its page was edited it had no width at all. From `md` the bar
 * draws each action itself and this is not there.
 */
import { MoreHorizontal, type LucideIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';

export interface MoreAction {
  key: string;
  /** What the action's button in the bar is called, so it has one name wherever it stands. */
  label: string;
  icon: LucideIcon;
  run: () => void;
}

export function OfficeMoreMenu({ actions }: { actions: readonly MoreAction[] }): JSX.Element {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          className="h-[44px] w-[44px] text-foreground/80 hover:bg-primary-accent/15 hover:text-foreground md:hidden"
          aria-label="More actions"
          title="More actions"
          data-testid="office-more"
        >
          <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-[200px] max-w-[calc(100vw-16px)]">
        {actions.map((action: MoreAction): JSX.Element => (
          <DropdownMenuItem key={action.key} className="min-h-[44px] gap-[12px]" onSelect={action.run} data-testid={`office-more-${action.key}`}>
            <action.icon className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span className="min-w-0 truncate">{action.label}</span>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
