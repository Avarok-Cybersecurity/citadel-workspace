/** The bell entry's answer to the invitation it is for; nothing once that invitation is over. */
import { useSyncExternalStore } from 'react';
import { getPendingInvites, subscribeToInvites, type PendingInvite } from '@/lib/group-conversations/group-invites';
import { InviteAnswerButtons, InviteAnswerFailure } from './InviteAnswerButtons';
import { InviteMembers } from './InviteMembers';

export function BellInviteAnswer({ groupId }: { groupId: unknown }): JSX.Element | null {
  const invite: PendingInvite | undefined = useSyncExternalStore(subscribeToInvites, getPendingInvites).find((pending) => pending.groupId === groupId);
  if (!invite) return null;
  return (
    <div className="mt-3 space-y-2">
      <InviteMembers invite={invite} />
      <InviteAnswerFailure invite={invite} surface="bell-invite" />
      <InviteAnswerButtons invite={invite} surface="bell-invite" />
    </div>
  );
}
