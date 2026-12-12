/** Who is in the group an invitation is for, as the inviter's app listed them; nothing when it did not. */
import { AvatarGroup, type AvatarGroupPerson } from '@/components/shared/avatar-group/AvatarGroup';
import type { GroupNoun } from '@/components/shared/avatar-group/avatar-group-layout';
import type { InviteMember, PendingInvite } from '@/lib/group-conversations/group-invites';
import { rosterMemberName } from '@/lib/roster-peer-name';

const SHOWN: number = 5;
const MEMBER: GroupNoun = { one: 'member', many: 'members' };

function inIt(names: readonly string[]): string {
  const rest: number = names.length - 2;
  if (names.length === 1) return `${names[0]} is in it`;
  return rest > 0 ? `${names[0]}, ${names[1]} and ${rest} more are in it` : `${names[0]} and ${names[1]} are in it`;
}

export function InviteMembers({ invite }: { invite: PendingInvite }): JSX.Element | null {
  const members: readonly InviteMember[] = invite.members ?? [];
  if (members.length === 0) return null;
  const people: AvatarGroupPerson[] = members.map((m: InviteMember) => ({ username: m.username, name: rosterMemberName(m), online: null }));
  return (
    <div className="flex min-w-0 items-center gap-2" data-testid="invite-members">
      <span aria-hidden="true" className="shrink-0"><AvatarGroup people={people} total={people.length} layout="stack" size={28} max={SHOWN} surface="card" presence={false} noun={MEMBER} availablePx={null} onOpen={null} /></span>
      <p className="min-w-0 break-words text-sm text-muted-foreground">{inIt(people.map((p: AvatarGroupPerson): string => p.name))}</p>
    </div>
  );
}
