/** One invitation to a group, above the page until it is answered or put away. */
import { Users, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { inviteTarget } from '@/hooks/use-group-state-invite';
import { dismissInvite, type PendingInvite } from '@/lib/group-conversations/group-invites';
import { NoticeCard, NOTICE_BUTTON } from '@/components/layout/notice-shelf/NoticeCard';
import { InviteAnswerButtons, InviteAnswerFailure } from './InviteAnswerButtons';
import { InviteMembers } from './InviteMembers';

export function GroupInviteCard({ invite }: { invite: PendingInvite }): JSX.Element {
  return (
    <NoticeCard
      testId="group-invite-card"
      data={{ 'data-group-id': invite.groupId }}
      heading={`${invite.inviterUsername} invited you to ${inviteTarget(invite)}`}
      quiet={false}
      icon={<Users className="h-5 w-5" aria-hidden="true" />}
      actions={
        <>
          <InviteAnswerButtons invite={invite} surface="invite-card" />
          <Button type="button" variant="ghost" size="icon" className={`${NOTICE_BUTTON} ml-auto md:ml-0`} data-testid="invite-card-dismiss"
            aria-label="Put this away. The invitation stays in the sidebar and in Notifications." onClick={(): void => dismissInvite(invite.groupId)}>
            <X aria-hidden="true" />
          </Button>
        </>
      }
    >
      <InviteMembers invite={invite} />
      <InviteAnswerFailure invite={invite} surface="invite-card" />
    </NoticeCard>
  );
}
