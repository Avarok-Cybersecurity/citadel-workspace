import { PanelLoader } from '@/components/loading/PanelLoader';
import { useState } from 'react';
import type { RoleDefinition } from 'citadel-workspace-client-ts';
import { useMemberAdminActions } from './use-member-admin-actions';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { ScrollArea } from '@/components/ui/scroll-area';
import { ConfirmDeleteDialog } from '@/components/shared/ConfirmDeleteDialog';
import { RecoveryNotice } from '@/components/recovery-route/RecoveryNotice';
import { recovery } from '@/lib/recovery-route/recovery';
import type { AdminTabProps, MemberData } from '../types';
import { MemberPermissionsDialog } from '@/components/permissions/MemberPermissionsDialog';
import { asPermissionSubject } from './member-data';
import { useAdminMembers, type AdminMembers } from './use-admin-members';
import { BannedSection } from './BannedSection';
import { usePermission } from '@/hooks/use-permission';
import { confirms } from '@/hooks/use-permission-result';
import { Shield } from 'lucide-react';
import { MemberRow } from './MemberRow';
import { useMemberRowRules, type MemberRules } from './use-member-row-rules';
import { RoleLegend } from './RoleLegend';
import { MembersVisibilitySwitch } from './MembersVisibilitySwitch';
import { MembersFilter } from './MembersFilter';
import { membersShown, type MembersFilterChoice } from './members-filter';
import { WORKSPACE_ROOT_ID } from '@/lib/workspace-constants';
import { adminLevel } from '../admin-level';
import { midSentence } from '@/lib/level-text';

export function MembersTab({ entityType, entityId, onClose: _onClose }: AdminTabProps): JSX.Element {
  const { members, setMembers, loading, loadFailure, reload: loadMembers }: AdminMembers = useAdminMembers(entityId);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [selectedMember, setSelectedMember] = useState<MemberData | null>(null);
  const [memberToRemove, setMemberToRemove] = useState<MemberData | null>(null);
  const [filter, setFilter] = useState<MembersFilterChoice>('everyone');
  const { updatingRoles, changeRole, removeMember, setBanned } = useMemberAdminActions(entityId, setMembers);
  const [memberToBan, setMemberToBan] = useState<MemberData | null>(null);
  // A ban is workspace-wide, so it is offered on the workspace's own roster. Lifting one needs no
  // confirmation; imposing one does, as removal does.
  const handleSetBanned: ((member: MemberData, banned: boolean) => void) | undefined = entityId === WORKSPACE_ROOT_ID
    ? (member: MemberData, banned: boolean): void => { if (banned) setMemberToBan(member); else void setBanned(member, false); }
    : undefined;

  const liftsBans: boolean = confirms(usePermission(WORKSPACE_ROOT_ID, 'RemoveUsers'));

  const handleRoleChange: (userId: string, newRole: RoleDefinition) => Promise<void> = changeRole;
  const rulesFor: MemberRules = useMemberRowRules();

  const handleRemoveMember = async (): Promise<void> => {
    if (!memberToRemove) return;
    try {
      await removeMember(memberToRemove);
    } finally {
      setMemberToRemove(null);
    }
  };

  const handleAdvancedPermissions = (member: MemberData): void => {
    setSelectedMember(member);
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center py-8" data-testid="members-tab-loading">
        <PanelLoader says="Loading the members" />
      </div>
    );
  }

  if (loadFailure !== null) {
    return <RecoveryNotice className="py-6" recovery={recovery('list.load-failed', { retry: loadMembers })} title="Members could not be loaded" message={loadFailure} />;
  }

  const shown: MemberData[] = membersShown(members, filter);
  return (
    <div className="space-y-4" data-testid="members-tab-content">
      <MembersVisibilitySwitch entityType={entityType} entityId={entityId} />
      {/* Advanced Toggle */}
      <div className="flex items-center justify-between gap-4 p-3 bg-background rounded-lg">
        <div className="flex items-center gap-2">
          <Shield className="h-4 w-4 text-primary-accent" />
          <Label htmlFor="advanced-toggle" className="text-foreground cursor-pointer">
            Show advanced permissions
          </Label>
        </div>
        <Switch
          id="advanced-toggle"
          checked={showAdvanced}
          onCheckedChange={setShowAdvanced}
          data-testid="members-advanced-toggle"
        />
      </div>

      <MembersFilter members={members} value={filter} onChange={setFilter} />
      {/* Members List */}
      <ScrollArea className="h-[300px] pr-4">
        <div className="space-y-2" id="members-tab-list">
          {shown.length === 0 ? (
            <div className="text-center py-8 text-muted-foreground">
              {filter === 'guests' ? 'No guests here' : 'No members found'}
            </div>
          ) : (
            shown.map((member) => (
              <MemberRow
                key={member.userId}
                member={member}
                showAdvanced={showAdvanced}
                rules={rulesFor(member)}
                isUpdatingRole={updatingRoles.has(member.userId)}
                onRoleChange={handleRoleChange}
                onAdvancedPermissions={handleAdvancedPermissions}
                onRemove={setMemberToRemove}
                onSetBanned={handleSetBanned}
              />
            ))
          )}
        </div>
      </ScrollArea>

      {entityId === WORKSPACE_ROOT_ID && (
        <BannedSection allowed={liftsBans} onUnban={(member: MemberData): void => { void setBanned(member, false); }} />
      )}

      <RoleLegend />

      {/* One member's permissions at THIS tab's level -- the view about them, not the role matrix,
          which answered a question about one person with four role columns. */}
      {selectedMember && (
        <MemberPermissionsDialog
          open
          onClose={() => setSelectedMember(null)}
          member={asPermissionSubject(selectedMember)}
          domainId={entityId}
        />
      )}

      {/* Remove Member Confirmation */}
      <ConfirmDeleteDialog
        open={!!memberToRemove}
        onOpenChange={() => setMemberToRemove(null)}
        title="Remove member"
        description={`Are you sure you want to remove ${memberToRemove?.name || memberToRemove?.username} from this ${midSentence(adminLevel(entityType).label)}? They will lose access to all content.`}
        onConfirm={handleRemoveMember}
        confirmLabel="Remove"
      />

      <ConfirmDeleteDialog
        open={!!memberToBan}
        onOpenChange={() => setMemberToBan(null)}
        title="Ban member"
        description={`Ban ${memberToBan?.name || memberToBan?.username}? They lose their role and every permission, and cannot rejoin until unbanned.`}
        onConfirm={async (): Promise<void> => { if (memberToBan) await setBanned(memberToBan, true); setMemberToBan(null); }}
        confirmLabel="Ban"
      />
    </div>
  );
}
