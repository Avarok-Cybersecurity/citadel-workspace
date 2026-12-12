/**
 * What the members list's heading offers: one quiet button opening every way to bring somebody in.
 *
 * Three actions, each once missing: the invite link, adding somebody by username, and finding people
 * who are already here. They stood side by side, three like icons in the loudest colour on the
 * sidebar; in a menu each has its words. "Add by username" stays in it, disabled and with the reason,
 * when the server is known to refuse (AddUsers): a control that vanishes tells nobody that the
 * permission exists.
 */
import { Search, Share2, UserCheck, UserPlus, type LucideIcon } from 'lucide-react';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { usePermission } from '@/hooks/use-permission';
import { addMemberBlockedReason } from './add-member-gate';
import { ACTIONS_ICON, HEADING_CONTROL } from './sidebar-row-layout';

interface MembersHeaderActionsProps {
  onDiscover: () => void;
  onInvite: () => void;
  onAddMember: () => void;
  /** The domain the add would name; AddUsers is asked of exactly this one. */
  domainId: string;
}

const LABEL: string = 'Invite or add people';

interface ActionRowProps {
  icon: LucideIcon;
  words: string;
  testId: string;
  blockedReason?: string | null;
  onSelect: () => void;
}

function ActionRow({ icon: Icon, words, testId, blockedReason = null, onSelect }: ActionRowProps): JSX.Element {
  return (
    <DropdownMenuItem className="gap-[10px]" disabled={blockedReason !== null} onSelect={onSelect} data-testid={testId}>
      <Icon className="h-[16px] w-[16px] shrink-0" aria-hidden="true" />
      <span className="min-w-0">
        {words}
        {blockedReason !== null && <span className="block max-w-[15rem] text-xs">{blockedReason}</span>}
      </span>
    </DropdownMenuItem>
  );
}

export function MembersHeaderActions({ onDiscover, onInvite, onAddMember, domainId }: MembersHeaderActionsProps): JSX.Element {
  const blockedReason: string | null = addMemberBlockedReason(usePermission(domainId, 'AddUsers'));
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button type="button" className={HEADING_CONTROL} aria-label={LABEL} title={LABEL} data-testid="members-header-actions">
          <UserPlus className={ACTIONS_ICON} aria-hidden="true" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <ActionRow icon={Share2} words="Invite with a link" testId="invite-people-button" onSelect={onInvite} />
        <ActionRow icon={UserCheck} words="Add a member by username" testId="add-member-button" blockedReason={blockedReason} onSelect={onAddMember} />
        <ActionRow icon={Search} words="Find people already here" testId="find-people-button" onSelect={onDiscover} />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
