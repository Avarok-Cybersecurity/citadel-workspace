/**
 * The workspace's roles and what each may do, everywhere in the workspace: the Roles view of
 * Settings, Members and roles (MembersAndRoles).
 *
 * The table is the server's, read live (hooks/use-workspace-roles): there is no copy of any
 * role's permissions in the UI. Until it arrives this says it is loading, never that there are
 * no roles; a failed read says so in the server's words and offers to ask again. Who may change
 * what is the ladder's (RoleEditor): anyone shown this may read the table, and editing needs
 * Manage roles.
 *
 * Its box has a height of its own, so the matrix keeps its header row and permission column in
 * place while the roles scroll under them.
 */
import { Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { retryRoles, useWorkspaceRoles } from '@/hooks/use-workspace-roles';
import type { RolesState } from '@/lib/workspace-roles/roles-store';
import { RoleEditor } from './RoleEditor';

function Unloaded({ state }: { state: RolesState }): JSX.Element {
  return state.status === 'failed' ? (
    <div role="alert" className="flex-1 px-6 py-6 text-sm text-destructive-emphasis" data-testid="roles-failed">
      <p>The roles could not be read: {state.reason}</p>
      <Button variant="outline" onClick={retryRoles} className="mt-3 min-h-[36px] text-sm max-md:min-h-[44px]">Try again</Button>
    </div>
  ) : (
    <p role="status" className="flex flex-1 items-center gap-2 px-6 py-6 text-sm text-muted-foreground" data-testid="roles-loading">
      <Loader2 className="h-[16px] w-[16px] animate-spin" aria-hidden="true" /> Loading roles…
    </p>
  );
}

export function PermissionManager(): JSX.Element {
  const roles: RolesState = useWorkspaceRoles();
  return (
    <section
      aria-label="Role permissions"
      data-testid="role-permissions"
      className="flex max-h-[max(360px,calc(var(--app-height,100dvh)-240px))] min-w-0 flex-col overflow-hidden rounded-xl border border-border bg-background"
    >
      {roles.status === 'loaded' ? <RoleEditor table={roles.table} /> : <Unloaded state={roles} />}
    </section>
  );
}
