/**
 * Settings, Members and roles, People: everyone in the workspace in one table, each with their
 * role and the spaces they were added to. A role is changed in its row; the rest (one person's
 * permissions, a ban, removal) is under the row's "more".
 *
 * The roster, the writes and the rules are the ones the workspace's own Members tab has always
 * used (use-admin-members, use-member-admin-actions, use-member-row-rules); this is another view of
 * them, not another copy. On a phone it is a list: the Spaces column is left out and nothing
 * scrolls sideways.
 */
import { useState } from 'react';
import { Loader2 } from 'lucide-react';
import { ConfirmDeleteDialog } from '@/components/shared/ConfirmDeleteDialog';
import { RecoveryNotice } from '@/components/recovery-route/RecoveryNotice';
import { recovery } from '@/lib/recovery-route/recovery';
import { MemberPermissionsDialog } from '@/components/permissions/MemberPermissionsDialog';
import { BannedSection } from '@/components/admin/tabs/BannedSection';
import { MembersFilter } from '@/components/admin/tabs/MembersFilter';
import { guestCount, membersShown, type MembersFilterChoice } from '@/components/admin/tabs/members-filter';
import { asPermissionSubject } from '@/components/admin/tabs/member-data';
import { useAdminMembers, type AdminMembers } from '@/components/admin/tabs/use-admin-members';
import { useMemberAdminActions } from '@/components/admin/tabs/use-member-admin-actions';
import { useMemberRowRules, type MemberRules } from '@/components/admin/tabs/use-member-row-rules';
import type { MemberData } from '@/components/admin/types';
import { useMemberActionBlocks } from '@/components/layout/sidebar/use-member-action-blocks';
import type { MemberActionBlocks } from '@/components/layout/sidebar/member-actions-gate';
import { useWorkspace } from '@/contexts/WorkspaceContext';
import { usePermission } from '@/hooks/use-permission';
import { confirms } from '@/hooks/use-permission-result';
import { listedSpaces, spacesSummary } from '@/lib/members/listed-spaces';
import { WORKSPACE_ROOT_ID } from '@/lib/workspace-constants';
import { PERSON_GRID, PERSON_TABLE_BOX, PersonRow, ROLE_HEADING, SPACES_COLUMN, type PersonAction } from './PersonRow';

export function PeopleView(): JSX.Element {
  const { state } = useWorkspace();
  const self: string | undefined = state.currentUser?.username;
  const workspaceName: string = state.workspace?.name || 'the workspace';
  const { members, setMembers, loading, loadFailure, reload }: AdminMembers = useAdminMembers(WORKSPACE_ROOT_ID);
  const { updatingRoles, changeRole, removeMember, setBanned } = useMemberAdminActions(WORKSPACE_ROOT_ID, setMembers);
  const rulesFor: MemberRules = useMemberRowRules();
  const blocks: MemberActionBlocks = useMemberActionBlocks(WORKSPACE_ROOT_ID);
  const liftsBans: boolean = confirms(usePermission(WORKSPACE_ROOT_ID, 'RemoveUsers'));
  const [filter, setFilter] = useState<MembersFilterChoice>('everyone');
  const [asked, setAsked] = useState<{ member: MemberData; action: 'permissions' | 'ban' | 'remove' } | null>(null);

  // Lifting a ban needs no confirmation; imposing one does, as removal does.
  const act = (member: MemberData, action: PersonAction): void => {
    if (action === 'unban') void setBanned(member, false);
    else setAsked({ member, action });
  };
  const done = (): void => setAsked(null);
  const who: string = asked === null ? '' : asked.member.name || asked.member.username;

  if (loading) {
    return <p role="status" className="flex items-center gap-2 py-[14px] text-[14px] text-muted-foreground" data-testid="people-loading"><Loader2 className="h-[16px] w-[16px] animate-spin" aria-hidden="true" />Loading members…</p>;
  }
  if (loadFailure !== null) {
    return <RecoveryNotice className="py-6" recovery={recovery('list.load-failed', { retry: reload })} title="Members could not be loaded" message={loadFailure} />;
  }

  const shown: MemberData[] = membersShown(members, filter);
  return (
    <div data-testid="people-view">
      {/* Guests are accounts from outside that a booking link let in: offered as a filter only when there are any. */}
      {guestCount(members) > 0 && <div className="pb-[10px]"><MembersFilter members={members} value={filter} onChange={setFilter} /></div>}
      <div role="table" aria-label={`People in ${workspaceName}`} id="members-tab-list" data-testid="people-table" className={PERSON_TABLE_BOX}>
        <div role="row" className={`${PERSON_GRID} min-h-[32px] text-[12px] font-semibold text-muted-foreground`}>
          <span role="columnheader">Person</span>
          <span role="columnheader" className={ROLE_HEADING}>Role</span>
          <span role="columnheader" className={SPACES_COLUMN}>Spaces</span>
          <span role="columnheader"><span className="sr-only">More</span></span>
        </div>
        {shown.map((member: MemberData) => (
          <PersonRow
            key={member.userId}
            member={member}
            isSelf={member.username === self || member.userId === self}
            title={state.members[member.userId]?.title}
            spaces={spacesSummary(listedSpaces(member.userId, state.nodes, WORKSPACE_ROOT_ID))}
            rules={rulesFor(member)}
            blocks={blocks}
            isUpdatingRole={updatingRoles.has(member.userId)}
            onRoleChange={(userId, role): void => { void changeRole(userId, role); }}
            onAction={act}
          />
        ))}
        {shown.length === 0 && <p className="border-t border-border py-[18px] text-[14px] text-muted-foreground">{filter === 'guests' ? 'No guests here.' : 'Nobody is listed yet.'}</p>}
      </div>

      <div className="mt-[18px] empty:hidden"><BannedSection allowed={liftsBans} onUnban={(member: MemberData): void => { void setBanned(member, false); }} /></div>

      {asked?.action === 'permissions' && (
        <MemberPermissionsDialog open onClose={done} member={asPermissionSubject(asked.member)} domainId={WORKSPACE_ROOT_ID} />
      )}
      <ConfirmDeleteDialog
        open={asked?.action === 'remove'}
        onOpenChange={done}
        title="Remove member"
        description={`Remove ${who} from ${workspaceName}? They will lose access to all of it.`}
        onConfirm={async (): Promise<void> => { if (asked !== null) await removeMember(asked.member); done(); }}
        confirmLabel="Remove"
      />
      <ConfirmDeleteDialog
        open={asked?.action === 'ban'}
        onOpenChange={done}
        title="Ban member"
        description={`Ban ${who}? They lose their role and every permission, and cannot rejoin until unbanned.`}
        onConfirm={async (): Promise<void> => { if (asked !== null) await setBanned(asked.member, true); done(); }}
        confirmLabel="Ban"
      />
    </div>
  );
}
