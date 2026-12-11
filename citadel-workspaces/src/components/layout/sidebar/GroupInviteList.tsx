/**
 * Invitations waiting for an answer, in the sidebar: every one, including those whose card above
 * the page was put away. Rendered outside the Conversations block on purpose: that block hides
 * itself for an account with no peers and no groups, which is exactly the account most likely to
 * be holding its first invitation.
 */
import { useSyncExternalStore } from 'react';
import { SidebarGroup, SidebarGroupContent, SidebarGroupLabel } from '@/components/ui/sidebar';
import { InviteAnswerButtons, InviteAnswerFailure } from '@/components/group-invites/InviteAnswerButtons';
import { getPendingInvites, subscribeToInvites, type PendingInvite } from '@/lib/group-conversations/group-invites';
import { inviteTarget } from '@/hooks/use-group-state-invite';

function InviteRow({ invite }: { invite: PendingInvite }): JSX.Element {
  const target: string = inviteTarget(invite);
  return (
    <li className="space-y-2 rounded-md border border-border px-3 py-2 text-sm" data-testid="group-invite-row" data-group-id={invite.groupId}>
      <p className="text-foreground break-words">
        <span className="font-semibold">{invite.inviterUsername}</span> invited you to{' '}
        {invite.groupName ? <span className="font-semibold">{target}</span> : target}
      </p>
      <InviteAnswerFailure invite={invite} surface="group-invite" />
      <InviteAnswerButtons invite={invite} surface="group-invite" />
    </li>
  );
}

export function GroupInviteList(): JSX.Element | null {
  const invites: PendingInvite[] = useSyncExternalStore(subscribeToInvites, getPendingInvites);
  if (invites.length === 0) return null;
  return (
    <SidebarGroup className="flex-shrink-0 mb-4" data-testid="group-invite-list">
      <SidebarGroupLabel className="text-primary-accent font-semibold px-0 ml-3">INVITATIONS</SidebarGroupLabel>
      <SidebarGroupContent>
        <ul className="space-y-2 px-3">
          {invites.map((invite) => <InviteRow key={invite.groupId} invite={invite} />)}
        </ul>
      </SidebarGroupContent>
    </SidebarGroup>
  );
}
