/**
 * One member's role, as a picker of the roles you may hand out. Which roles it lists, and whether
 * it can be used at all, is the ladder's (member-row-rules); this draws that decision.
 *
 * Shared by the space's Members tab (MemberRow) and Settings, Members and roles (PersonRow), so a
 * role is changed by one control with one set of rules wherever a member is listed.
 */
import type { RoleDefinition } from 'citadel-workspace-client-ts';
import { Loader2 } from 'lucide-react';
import { BlockedReason } from '@/components/shared/BlockedReason';
import { RoleDot } from '@/components/permissions/RoleDot';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { grantsPermission } from '@/lib/workspace-roles/role-ladder';
import type { MemberData } from '../types';
import type { MemberRowRules } from './MemberRow';

interface MemberRoleSelectProps {
  member: MemberData;
  rules: MemberRowRules;
  isUpdating: boolean;
  onRoleChange: (userId: string, newRole: RoleDefinition) => void;
  /** The trigger's size and surface, which differ between the two lists. */
  className: string;
}

export function MemberRoleSelect({ member, rules, isUpdating, onRoleChange, className }: MemberRoleSelectProps): JSX.Element {
  const offered = (role: RoleDefinition): boolean => role.id === member.roleId || rules.assignable.has(role.id);
  return (
    <BlockedReason reason={rules.actOnBlocked}>
      <Select
        value={member.roleId}
        onValueChange={(value: string): void => {
          const chosen: RoleDefinition | undefined = rules.roles?.find((r: RoleDefinition): boolean => r.id === value);
          if (chosen) onRoleChange(member.userId, chosen);
        }}
        disabled={isUpdating || rules.roles === null || rules.actOnBlocked !== null}
      >
        <SelectTrigger aria-label={`Role for ${member.username}`} className={className} data-testid={`member-role-select-${member.userId}`}>
          {isUpdating || rules.roles === null ? <Loader2 className="h-4 w-4 animate-spin" aria-label="Loading roles" /> : <SelectValue />}
        </SelectTrigger>
        <SelectContent className="bg-card border-border">
          {(rules.roles ?? []).filter(offered).map((role: RoleDefinition) => (
            <SelectItem
              key={role.id}
              value={role.id}
              // A role that cannot manage roles demotes the last member who can, and the
              // server refuses it. Their current role stays selectable to keep it visible.
              disabled={rules.isOnlyManager && !grantsPermission(role, 'ManageRoles')}
              data-testid={`member-role-option-${role.id}`}
            >
              <div className="flex items-center gap-2">
                <RoleDot color={role.color} />
                {role.name}
              </div>
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </BlockedReason>
  );
}
