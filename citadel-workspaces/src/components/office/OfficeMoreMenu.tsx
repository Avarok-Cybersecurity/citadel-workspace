/**
 * The space bar's one "⋯", at every width: Edit, Share, Settings, then whatever the open
 * tab offers (its order, its removal, the workspace's default tabs). A phone had a menu first, for
 * want of room; a desktop drew four controls of equal weight beside the name and a second "⋯" in the
 * tab row under it.
 */
import { Fragment } from 'react';
import { MoreHorizontal, type LucideIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';

export interface MoreAction {
  key: string;
  /** What the action is called, wherever it stands. */
  label: string;
  icon: LucideIcon;
  run: () => void;
  /** Why it cannot be used now; the row says so and is not pressable. Absent when it can. */
  blocked?: string;
  /** The row's own address, where specs already know the control by one; else `office-more-<key>`. */
  address?: { 'data-testid': string };
  /** Shown only below md: on a desktop the same action is a button in the bar. */
  phoneOnly?: true;
}

export function OfficeMoreMenu({ groups }: { groups: readonly (readonly MoreAction[])[] }): JSX.Element {
  const shown: readonly (readonly MoreAction[])[] = groups.filter((group: readonly MoreAction[]): boolean => group.length > 0);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          className="h-[44px] w-[44px] text-foreground/80 hover:bg-primary-accent/15 hover:text-foreground"
          aria-label="More actions"
          title="More actions"
          data-testid="office-more"
        >
          <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-[220px] max-w-[min(320px,calc(100vw-16px))]">
        {shown.map((group: readonly MoreAction[], index: number): JSX.Element => (
          <Fragment key={group[0].key}>
            {index > 0 && <DropdownMenuSeparator className={group.every((a: MoreAction): boolean => a.phoneOnly === true) ? 'md:hidden' : undefined} />}
            {group.map((action: MoreAction): JSX.Element => (
              <DropdownMenuItem key={action.key} className={`min-h-[44px] gap-[12px]${action.phoneOnly === true ? ' md:hidden' : ''}`} disabled={action.blocked !== undefined} onSelect={action.run} {...(action.address ?? { 'data-testid': `office-more-${action.key}` })}>
                <action.icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span className="flex min-w-0 flex-col">
                  <span className="truncate">{action.label}</span>
                  {action.blocked !== undefined && <span className="whitespace-normal text-xs text-muted-foreground">{action.blocked}</span>}
                </span>
              </DropdownMenuItem>
            ))}
          </Fragment>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
