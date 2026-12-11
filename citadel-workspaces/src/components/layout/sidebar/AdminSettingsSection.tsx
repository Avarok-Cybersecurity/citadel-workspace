/**
 * The admin dialogs: Workspace settings, Role permissions, Plan & billing. Their rows are in the
 * workspace menu, under the workspace's name (AdminMenuRows); this stays mounted in the shell so a
 * dialog outlives the menu that asked for it.
 */
import { useSyncExternalStore } from "react";
import { PermissionManagerModal } from "@/components/permissions/PermissionManagerModal";
import { openBrowserPortalTab } from '@/lib/onboarding/browser-portal-tab';
import { ManageSubscriptionDialog } from './ManageSubscriptionDialog';
import { WorkspaceSettingsDialog } from '@/components/admin/workspace-settings/WorkspaceSettingsDialog';
import WorkspaceService from '@/lib/workspace-service';
import { adminDialog, useAdminStanding, type AdminDialog, type AdminStanding } from './use-admin-standing';

export const AdminSettingsSection: () => JSX.Element | null = (): JSX.Element | null => {
  const { isAdmin, billingSlug, api }: AdminStanding = useAdminStanding();
  const open: AdminDialog | null = useSyncExternalStore(adminDialog.subscribe, adminDialog.get);
  const close = (): void => adminDialog.set(null);
  const keep = (dialog: AdminDialog) => (shown: boolean): void => adminDialog.set(shown ? dialog : null);

  if (!isAdmin) {
    return null;
  }

  return (
    <>
      {/* Mounted only while open, so it seeds from the stored record each time. */}
      {open === 'workspace' && <WorkspaceSettingsDialog open onOpenChange={keep('workspace')} />}

      {/* The role table: what each role can do, editable with ManageRoles. */}
      <PermissionManagerModal isOpen={open === 'roles'} onClose={close} />

      {billingSlug !== undefined && api !== undefined && (
        <ManageSubscriptionDialog
          open={open === 'billing'}
          onOpenChange={keep('billing')}
          slug={billingSlug}
          api={api}
          openTab={openBrowserPortalTab}
          openSessionPortal={() => WorkspaceService.openBillingPortal()}
        />
      )}
    </>
  );
};
