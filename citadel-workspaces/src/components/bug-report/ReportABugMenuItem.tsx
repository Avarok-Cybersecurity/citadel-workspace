/**
 * The account menu's "Report a Bug". Absent where the page names no control plane to send to (a
 * self-hosted server), since a report has nowhere to go there.
 */
import { Bug } from 'lucide-react';
import { DropdownMenuItem } from '@/components/ui/dropdown-menu';
import { MENU_SURFACE, requestBugReport } from '@/lib/bug-report/request';
import { readControlPlaneBase } from '@/lib/onboarding/control-plane-config';

/** The button of the menu `item` is in: the item itself is gone once the form is open. */
function menuButtonOf(item: HTMLElement): HTMLElement | undefined {
  const button: string | null | undefined = item.closest('[role="menu"]')?.getAttribute('aria-labelledby');
  return document.getElementById(button ?? '') ?? undefined;
}

export function ReportABugMenuItem(): JSX.Element | null {
  if (readControlPlaneBase(document) === undefined) return null;
  return (
    <DropdownMenuItem
      className="text-foreground cursor-pointer gap-2 focus:bg-primary-accent/15 focus:text-foreground"
      onClick={(event: React.MouseEvent<HTMLElement>): void => requestBugReport(MENU_SURFACE, menuButtonOf(event.currentTarget))}
      data-testid="account-menu-report-a-bug"
    >
      <Bug className="h-4 w-4" aria-hidden="true" />
      Report a bug
    </DropdownMenuItem>
  );
}
