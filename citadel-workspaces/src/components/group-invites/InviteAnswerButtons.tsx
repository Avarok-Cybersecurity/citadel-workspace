/**
 * Join and Decline for one invitation, wherever it is shown: the card, the sidebar, the bell. All
 * three read one answer (lib/group-conversations/invite-answers.ts), so pressed in one it shows as
 * being answered in the others, and it is never called done before the server has said so.
 */
import { useLayoutEffect, useRef, useSyncExternalStore, type MutableRefObject } from 'react';
import { Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { inviteTarget } from '@/hooks/use-group-state-invite';
import { settleInvite, type PendingInvite } from '@/lib/group-conversations/group-invites';
import { inviteAnswers, type InviteAnswer, type InviteChoice } from '@/lib/group-conversations/invite-answers';
import { answerInvite } from '@/lib/group-conversations/respond-to-invite';
import { RecoveryNotice } from '@/components/recovery-route/RecoveryNotice';
import { recovery } from '@/lib/recovery-route/recovery';
import { NOTICE_BUTTON } from '@/components/layout/notice-shelf/NoticeCard';

const WAITING: Readonly<Record<InviteChoice, string>> = { join: 'Joining…', decline: 'Declining…' };

export function useInviteAnswer(groupId: string): InviteAnswer | undefined {
  return useSyncExternalStore(inviteAnswers.subscribe, inviteAnswers.get).get(groupId);
}

/** Where an invitation is answered; the same one can be in all three at once. */
export type InviteSurface = 'invite-card' | 'group-invite' | 'bell-invite';

interface InviteAnswerProps {
  invite: PendingInvite;
  surface: InviteSurface;
}

interface TestId { readonly 'data-testid': string }

/** Written out whole, so the gates that match specs against the app can read them. */
const TEST_IDS: Readonly<Record<InviteSurface, Readonly<Record<InviteChoice | 'failed' | 'remove', TestId>>>> = {
  'invite-card': { join: { 'data-testid': 'invite-card-accept' }, decline: { 'data-testid': 'invite-card-decline' }, failed: { 'data-testid': 'invite-card-failed' }, remove: { 'data-testid': 'invite-card-remove' } },
  'group-invite': { join: { 'data-testid': 'group-invite-accept' }, decline: { 'data-testid': 'group-invite-decline' }, failed: { 'data-testid': 'group-invite-failed' }, remove: { 'data-testid': 'group-invite-remove' } },
  'bell-invite': { join: { 'data-testid': 'bell-invite-accept' }, decline: { 'data-testid': 'bell-invite-decline' }, failed: { 'data-testid': 'bell-invite-failed' }, remove: { 'data-testid': 'bell-invite-remove' } },
};

const CHOICES: readonly InviteChoice[] = ['join', 'decline'];
const WORD: Readonly<Record<InviteChoice, string>> = { join: 'Join', decline: 'Decline' };
const buttonId = (surface: InviteSurface, groupId: string, choice: InviteChoice): string => `${surface}-${groupId}-${choice}`;

/** Why the last answer did not go through, and "Try again"; among the text, where it has room. */
export function InviteAnswerFailure({ invite, surface }: InviteAnswerProps): JSX.Element | null {
  const answer: InviteAnswer | undefined = useInviteAnswer(invite.groupId);
  const retried: MutableRefObject<boolean> = useRef<boolean>(false);
  const waiting: InviteChoice | null = answer?.state === 'answering' ? answer.answer : null;
  // "Try again" goes while the answer is on its way; whoever pressed it is taken to the button that says so.
  useLayoutEffect((): void => {
    if (waiting === null || !retried.current) return;
    retried.current = false;
    document.getElementById(buttonId(surface, invite.groupId, waiting))?.focus({ preventScroll: true });
  }, [waiting, surface, invite.groupId]);
  if (answer?.state !== 'failed') return null;
  const retry = (): Promise<void> => {
    retried.current = true;
    return answerInvite(invite, answer.answer);
  };
  return <div {...TEST_IDS[surface].failed}><RecoveryNotice recovery={recovery('group.invite-unanswered', { retry })} message={answer.message} /></div>;
}

export function InviteAnswerButtons({ invite, surface }: InviteAnswerProps): JSX.Element {
  const answer: InviteAnswer | undefined = useInviteAnswer(invite.groupId);
  const target: string = inviteTarget(invite);
  const waiting: InviteChoice | null = answer?.state === 'answering' ? answer.answer : null;
  const failed: InviteChoice | null = answer?.state === 'failed' ? answer.answer : null;
  // aria-disabled, not disabled: a disabled button drops the focus the person has on it.
  const send = (choice: InviteChoice): void => { if (waiting === null) void answerInvite(invite, choice); };
  return (
    <div className="flex flex-wrap items-center gap-2" aria-live="polite">
      {CHOICES.filter((choice) => choice !== failed).map((choice: InviteChoice) => (
        <Button key={choice} type="button" variant={choice === 'join' ? 'default' : 'outline'} className={NOTICE_BUTTON} aria-disabled={waiting !== null}
          id={buttonId(surface, invite.groupId, choice)} {...TEST_IDS[surface][choice]}
          aria-label={waiting === choice ? WAITING[choice] : `${WORD[choice]} ${target}, invited by ${invite.inviterUsername}`} onClick={(): void => send(choice)}>
          {waiting === choice ? <><Loader2 className="motion-safe:animate-spin" aria-hidden="true" />{WAITING[choice]}</> : WORD[choice]}
        </Button>
      ))}
      {failed !== null && (
        <Button type="button" variant="ghost" className={NOTICE_BUTTON} {...TEST_IDS[surface].remove} aria-label={`Remove the invitation to ${target}`} onClick={(): void => settleInvite(invite.groupId)}>
          Remove
        </Button>
      )}
    </div>
  );
}
