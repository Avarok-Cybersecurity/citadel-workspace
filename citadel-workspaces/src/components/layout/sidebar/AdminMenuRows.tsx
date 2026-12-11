/**
 * The admin rows of the workspace menu: Workspace settings, Role permissions, Plan & billing. They
 * stood in a section of their own at the bottom of the sidebar, under a heading in capitals; they
 * belong to the workspace, so they are under its name. Each opens its dialog in the shell
 * (AdminSettingsSection). Nothing is drawn for someone who administers nothing.
 */
import { Building2, CreditCard, Shield } from 'lucide-react';
import { DropdownMenuItem, DropdownMenuSeparator } from '@/components/ui/dropdown-menu';
import { adminDialog, useAdminStanding, type AdminDialog, type AdminStanding } from './use-admin-standing';

const ROW: string = 'min-h-[44px] cursor-pointer gap-3 pl-3 text-foreground focus:bg-primary-accent/15 focus:text-foreground';

interface AdminRowsProps {
  canEditWorkspace: boolean;
  offersBilling: boolean;
  onAsk: (dialog: AdminDialog) => void;
}

/** The rows, for a standing already decided. */
export function AdminRows({ canEditWorkspace, offersBilling, onAsk }: AdminRowsProps): JSX.Element {
  return (
    <>
      {canEditWorkspace && (
        <DropdownMenuItem className={ROW} onSelect={(): void => onAsk('workspace')} data-testid="open-workspace-settings">
          <Building2 className="h-4 w-4 shrink-0" aria-hidden="true" />Workspace settings
        </DropdownMenuItem>
      )}
      {/* What each ROLE can do, workspace-wide. One person's permissions are on their own row's menu. */}
      <DropdownMenuItem className={ROW} onSelect={(): void => onAsk('roles')} data-testid="open-role-permissions">
        <Shield className="h-4 w-4 shrink-0" aria-hidden="true" />Role permissions
      </DropdownMenuItem>
      {offersBilling && (
        <DropdownMenuItem className={ROW} onSelect={(): void => onAsk('billing')} data-testid="open-plan-and-billing">
          <CreditCard className="h-4 w-4 shrink-0" aria-hidden="true" />Plan & billing
        </DropdownMenuItem>
      )}
      <DropdownMenuSeparator />
    </>
  );
}

export function AdminMenuRows(): JSX.Element | null {
  const { isAdmin, canEditWorkspace, billingSlug }: AdminStanding = useAdminStanding();
  if (!isAdmin) return null;
  return <AdminRows canEditWorkspace={canEditWorkspace} offersBilling={billingSlug !== undefined} onAsk={adminDialog.set} />;
}
