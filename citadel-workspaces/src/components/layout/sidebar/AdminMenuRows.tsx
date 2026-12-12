/**
 * The admin rows of the workspace menu: Members and roles, Workspace settings, Plan and billing.
 * They belong to the workspace, so they are under its name. Each leads to its section of the
 * Settings page (lib/settings/sections.ts). Nothing is drawn for someone who administers nothing.
 */
import { Building2, CreditCard, Users } from 'lucide-react';
import { DropdownMenuItem, DropdownMenuSeparator } from '@/components/ui/dropdown-menu';
import { requestSettings } from '@/lib/settings-request';
import type { SettingsSection } from '@/lib/settings/sections';
import { useAdminStanding, type AdminStanding } from './use-admin-standing';

const ROW: string = 'min-h-[44px] cursor-pointer gap-3 pl-3 text-foreground focus:bg-primary-accent/15 focus:text-foreground';
/** As wide as the tiles and pictures in the rows below, so every name in the menu starts at one edge. */
const ICON: string = 'h-4 w-8 shrink-0';

interface AdminRowsProps {
  canEditWorkspace: boolean;
  offersBilling: boolean;
  onAsk: (section: SettingsSection) => void;
}

/** The rows, for a standing already decided. */
export function AdminRows({ canEditWorkspace, offersBilling, onAsk }: AdminRowsProps): JSX.Element {
  return (
    <>
      {/* Who is here, and what each role can do, workspace-wide. */}
      <DropdownMenuItem className={ROW} onSelect={(): void => onAsk('members')} data-testid="open-members-and-roles">
        <Users className={ICON} aria-hidden="true" />Members and roles
      </DropdownMenuItem>
      {canEditWorkspace && (
        <DropdownMenuItem className={ROW} onSelect={(): void => onAsk('general')} data-testid="open-workspace-settings">
          <Building2 className={ICON} aria-hidden="true" />Workspace settings
        </DropdownMenuItem>
      )}
      {offersBilling && (
        <DropdownMenuItem className={ROW} onSelect={(): void => onAsk('billing')} data-testid="open-billing-settings">
          <CreditCard className={ICON} aria-hidden="true" />Plan and billing
        </DropdownMenuItem>
      )}
      <DropdownMenuSeparator />
    </>
  );
}

export function AdminMenuRows(): JSX.Element | null {
  const { isAdmin, canEditWorkspace, billingSlug }: AdminStanding = useAdminStanding();
  if (!isAdmin) return null;
  return <AdminRows canEditWorkspace={canEditWorkspace} offersBilling={billingSlug !== undefined} onAsk={requestSettings} />;
}
