/**
 * One person in Settings, Members and roles: who they are, their role (changed here, in the row),
 * the spaces they were added to, and what else can be done to them.
 *
 * Every rule is the one the space's Members tab uses (member-row-rules, the role ladder) and the
 * sidebar's member menu uses (member-actions-gate): nothing is decided here. A role you cannot
 * change is written as text, with why (an owner's own among them); an action the server would refuse is listed, dimmed, with
 * its reason under the menu, as in the sidebar.
 */
import type { RoleDefinition } from 'citadel-workspace-client-ts';
import { MoreHorizontal } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { MemberAvatar } from '@/components/shared/MemberAvatar';
import { MemberRoleBadge } from '@/components/shared/MemberRoleBadge';
import { MemberRoleSelect } from '@/components/admin/tabs/MemberRoleSelect';
import { LAST_MANAGER_REASON, type MemberRowRules } from '@/components/admin/tabs/MemberRow';
import type { MemberData } from '@/components/admin/types';
import type { MemberActionBlocks } from '@/components/layout/sidebar/member-actions-gate';
import { OWNER_ROLE_ID } from '@/lib/workspace-roles/role-ladder';

export const OWN_OWNER_ROLE_REASON: string = 'You own this workspace. Your own role is not changed from this list.';

/**
 * The columns, shared with the header: person, role, spaces, more. The TABLE's width decides, not the window's:
 * beside the sidebar and the settings list a tablet leaves it about 220px. Below 480px the spaces are left out;
 * below 320px the role goes under the name.
 */
export const PERSON_GRID: string = 'grid grid-cols-[minmax(0,1fr)_128px_44px] items-center gap-x-[10px] [@container(max-width:319px)]:grid-cols-[minmax(0,1fr)_44px] [@container(min-width:480px)]:grid-cols-[minmax(0,1.6fr)_150px_minmax(0,1fr)_36px] [@container(min-width:480px)]:gap-x-[12px]';
export const PERSON_TABLE_BOX: string = '[container-type:inline-size]';
export const SPACES_COLUMN: string = 'hidden [@container(min-width:480px)]:block';
export const ROLE_HEADING: string = '[@container(max-width:319px)]:sr-only';

export type PersonAction = 'permissions' | 'ban' | 'unban' | 'remove';

interface PersonRowProps {
  member: MemberData;
  isSelf: boolean;
  /** Their job title, when they gave one. */
  title: string | undefined;
  /** The spaces that list them, already in words. */
  spaces: string;
  rules: MemberRowRules;
  blocks: MemberActionBlocks;
  isUpdatingRole: boolean;
  onRoleChange: (userId: string, role: RoleDefinition) => void;
  onAction: (member: MemberData, action: PersonAction) => void;
}

export function PersonRow({ member, isSelf, title, spaces, rules, blocks, isUpdatingRole, onRoleChange, onAction }: PersonRowProps): JSX.Element {
  const name: string = member.name || member.username;
  // Why the role cannot be changed from here, or null when it can: no Manage roles, or their role is not below yours.
  // And an owner's own role: the server lets an owner step down while someone else can manage roles, which
  // leaves the workspace without an owner until an admin fills the seat. That is not done by a slip in one's own row.
  const roleFixed: string | null = blocks.changeRole ?? rules.actOnBlocked ?? (isSelf && member.roleId === OWNER_ROLE_ID ? OWN_OWNER_ROLE_REASON : null);
  const roleName: string = rules.roles?.find((role: RoleDefinition): boolean => role.id === member.roleId)?.name ?? member.roleId ?? 'No role';
  const removeBlocked: string | null = blocks.remove ?? rules.actOnBlocked ?? (rules.isOnlyManager ? LAST_MANAGER_REASON : null);
  const reasons: string[] = [...new Set([blocks.managePermissions, rules.banBlocked, removeBlocked].filter((r: string | null): r is string => r !== null))];
  return (
    <div role="row" className={`${PERSON_GRID} min-h-[52px] border-t border-border py-[4px]`} data-testid={`person-row-${member.username}`}>
      <div role="cell" className="flex min-w-0 items-center gap-[10px]">
        <MemberAvatar username={member.username} name={name} className="h-[30px] w-[30px] shrink-0 text-xs" />
        <div className="flex min-w-0 flex-col leading-[1.25]">
          <span className="truncate text-[14px] font-semibold text-foreground" title={name} data-person-name="">{name}</span>
          <span className="truncate text-[12px] text-muted-foreground">
            {isSelf ? 'You' : member.isGuest ? 'Guest from outside' : title ?? `@${member.username}`}
          </span>
        </div>
      </div>
      <div role="cell" className="min-w-0 [@container(max-width:319px)]:col-start-1 [@container(max-width:319px)]:row-start-2 [@container(max-width:319px)]:ml-[40px]">
        {member.banned ? (
          <MemberRoleBadge holder={{ banned: true }} data-testid={`person-banned-${member.username}`} />
        ) : roleFixed !== null ? (
          <span className="block truncate text-[13px] font-medium text-muted-foreground" title={roleFixed} data-testid={`person-role-${member.username}`}>
            {roleName}<span className="sr-only">{`. ${roleFixed}`}</span>
          </span>
        ) : (
          <MemberRoleSelect member={member} rules={rules} isUpdating={isUpdatingRole} onRoleChange={onRoleChange} className="h-[32px] w-full bg-background text-[13px] font-medium text-foreground max-md:h-[44px] coarse:h-[44px]" />
        )}
      </div>
      <div role="cell" className={`${SPACES_COLUMN} min-w-0 truncate text-[13px] text-muted-foreground`} title={spaces} data-testid={`person-spaces-${member.username}`}>{spaces}</div>
      <div role="cell" className="flex justify-end [@container(max-width:319px)]:col-start-2 [@container(max-width:319px)]:row-span-2 [@container(max-width:319px)]:row-start-1">
        {!isSelf && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon" className="h-[32px] w-[32px] shrink-0 max-md:h-[44px] max-md:w-[44px] coarse:h-[44px] coarse:w-[44px]" aria-label={`More for ${name}`} data-testid={`person-more-${member.username}`}>
                <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="max-md:[&_[role=menuitem]]:min-h-[44px]">
              <DropdownMenuItem disabled={blocks.managePermissions !== null} onSelect={(): void => onAction(member, 'permissions')} data-testid="person-permissions">Permissions for {name}</DropdownMenuItem>
              <DropdownMenuItem disabled={rules.banBlocked !== null} onSelect={(): void => onAction(member, member.banned ? 'unban' : 'ban')} data-testid="person-ban">
                {member.banned ? 'Lift the ban' : 'Ban from the workspace'}
              </DropdownMenuItem>
              <DropdownMenuItem disabled={removeBlocked !== null} onSelect={(): void => onAction(member, 'remove')} className="text-destructive-emphasis" data-testid="person-remove">Remove from the workspace</DropdownMenuItem>
              {reasons.length > 0 && (
                <>
                  <DropdownMenuSeparator />
                  <div className="max-w-[16rem] px-2 py-1.5 text-xs text-muted-foreground" data-testid="person-actions-blocked-note">
                    {reasons.map((reason: string) => <p key={reason}>{reason}</p>)}
                  </div>
                </>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>
    </div>
  );
}
