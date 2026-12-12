/**
 * Settings, Members and roles: people, roles and invitations in one place, as three views of one
 * section. They were three surfaces (a dialog from the sidebar, another from the admin menu, a
 * third from each person's menu), and the roles dialog told you where to find the other.
 *
 * The view is in the address (`?view=roles`), so the workspace menu and a link can open one.
 */
import { useState } from 'react';
import { UserCheck, UserPlus } from 'lucide-react';
import { useSearchParams } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { BlockedReason } from '@/components/shared/BlockedReason';
import { MemberManagementModal } from '@/components/member/MemberManagementModal';
import { PermissionManager } from '@/components/permissions/PermissionManager';
import { INVITE_HOW, InvitePanel } from '@/components/workspace/InvitePanel';
import { addMemberBlockedReason } from '@/components/layout/sidebar/add-member-gate';
import { usePermission } from '@/hooks/use-permission';
import { connectionManager } from '@/lib/connection';
import { WORKSPACE_ROOT_ID } from '@/lib/workspace-constants';
import { cn } from '@/lib/utils';
import { PeopleView } from './PeopleView';

type View = 'people' | 'roles' | 'invitations';
const VIEWS: readonly { id: View; label: string }[] = [{ id: 'people', label: 'People' }, { id: 'roles', label: 'Roles' }, { id: 'invitations', label: 'Invitations' }];
const viewOf = (param: string | null): View => VIEWS.find((v) => v.id === param)?.id ?? 'people';

const ACTION: string = 'min-h-[36px] gap-2 max-md:min-h-[44px] coarse:min-h-[44px]';

/** Add someone who already has an account here, by username: the form the sidebar's person-with-check opens. */
function AddByUsername(): JSX.Element {
  const [adding, setAdding] = useState<boolean>(false);
  const blocked: string | null = addMemberBlockedReason(usePermission(WORKSPACE_ROOT_ID, 'AddUsers'));
  return (
    <div className="setting-row flex items-center justify-between gap-[16px]">
      <div className="min-w-0">
        <p className="text-sm font-medium">Add someone by username</p>
        <p className="text-xs text-muted-foreground">For a person who already has an account on this workspace's server. You choose their role.</p>
      </div>
      <BlockedReason reason={blocked}>
        <Button variant="outline" className={cn(ACTION, 'shrink-0')} disabled={blocked !== null} onClick={(): void => setAdding(true)} data-testid="add-by-username">
          <UserCheck className="h-4 w-4" aria-hidden="true" />Add a member
        </Button>
      </BlockedReason>
      <MemberManagementModal isOpen={adding} onClose={(): void => setAdding(false)} mode="add" />
    </div>
  );
}

export function MembersAndRoles(): JSX.Element {
  const [params, setParams] = useSearchParams();
  const view: View = viewOf(params.get('view'));
  const show = (next: View): void => setParams(next === 'people' ? {} : { view: next }, { replace: true });
  return (
    <div data-testid="members-and-roles" data-view={view}>
      <div className="flex flex-wrap items-center gap-[8px] pb-[10px]">
        {/* Pressed-state buttons, not tabs: they choose what one section shows, as the mock draws it. */}
        <div role="group" aria-label="Show" className="inline-flex flex-wrap rounded-[11px] bg-muted p-[3px]">
          {VIEWS.map((v) => (
            <button
              key={v.id}
              type="button"
              aria-pressed={view === v.id}
              onClick={(): void => show(v.id)}
              data-testid={`members-view-${v.id}`}
              className={cn(
                'min-h-[32px] rounded-[9px] px-[14px] text-[13px] font-medium max-md:min-h-[44px] coarse:min-h-[44px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                view === v.id ? 'bg-background font-semibold text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground',
              )}
            >
              {v.label}
            </button>
          ))}
        </div>
        <span className="flex-1" />
        {view !== 'invitations' && (
          <Button className={ACTION} onClick={(): void => show('invitations')} data-testid="invite-people">
            <UserPlus className="h-4 w-4" aria-hidden="true" />Invite people
          </Button>
        )}
      </div>

      {view === 'people' && <PeopleView />}
      {view === 'roles' && <PermissionManager />}
      {view === 'invitations' && (
        <div data-testid="invitations-view">
          <div className="setting-row space-y-3">
            <div>
              <p className="text-sm font-medium">Invite with a link</p>
              <p className="text-xs text-muted-foreground">{INVITE_HOW}</p>
            </div>
            <InvitePanel active serverAddress={connectionManager.getConnectionInfo()?.serverAddress} />
          </div>
          <AddByUsername />
        </div>
      )}
    </div>
  );
}
