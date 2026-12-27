/**
 * The shelf above the page: what needs the person's answer, over every page of the workspace until
 * it has one. Group invitations first, then the notifications question.
 *
 * The notifications question waits its turn: it is not shown under another notice (pwa/OfflineBanner.tsx),
 * nor on a phone above an open chat, where the bell still holds it.
 *
 * It takes its own room, so the page below shrinks and nothing covers the composer; past 45% of
 * the window it scrolls. It never takes the focus. A screen reader hears each new item from one
 * region that is there before anything is in it. While a phone's keyboard is up for the page it
 * steps aside (use-typing-on-touch.ts).
 */
import { useEffect, useRef, useState, useSyncExternalStore, type RefObject } from 'react';
import { GroupInviteCards, useInviteCards } from '@/components/group-invites/GroupInviteCards';
import { NotificationAskCard } from '@/components/notification-ask/NotificationAskCard';
import { useNotificationAsk, type NotificationAsk } from '@/components/notification-ask/use-notification-ask';
import { useTopNotice } from '@/components/pwa/use-top-notice';
import { useIsMobile } from '@/hooks/use-mobile';
import { openChats } from '@/lib/chat/open-chats';
import { inviteTarget } from '@/hooks/use-group-state-invite';
import type { PendingInvite } from '@/lib/group-conversations/group-invites';
import { ASK, CANNOT_ASK, REMINDER } from '@/lib/notification-ask/copy';
import type { AskStep } from '@/lib/notification-ask/ask-rule';
import { startPushReconcile } from '@/lib/push/lazy-lifecycle';
import { cn } from '@/lib/utils';
import { useTypingOnTouch } from './use-typing-on-touch';

const sayInvite = (invite: PendingInvite): string => `${invite.inviterUsername} invited you to ${inviteTarget(invite)}. Join or decline at the top of the page.`;

function sayAsk(step: AskStep): string {
  if (step.show === 'nothing') return '';
  return step.size === 'reminder' ? REMINDER : step.show === 'ask' ? `${ASK.heading} ${ASK.body}` : CANNOT_ASK[step.show];
}

const NO_INVITES: PendingInvite[] = [];

export function NoticeShelf(): JSX.Element {
  const shelf: RefObject<HTMLDivElement> = useRef<HTMLDivElement>(null);
  const { step: asked, turnOn, notNow }: NotificationAsk = useNotificationAsk();
  const underNotice: boolean = useTopNotice().kind !== 'none';
  const phone: boolean = useIsMobile();
  // A phone has room for one row above the page; the bell and the sidebar hold the invitations meanwhile.
  const waiting: PendingInvite[] = useInviteCards();
  const invites: PendingInvite[] = phone && underNotice ? NO_INVITES : waiting;
  const overChat: boolean = useSyncExternalStore(openChats.subscribe, openChats.get) > 0 && phone;
  const step: AskStep = underNotice || overChat ? { show: 'nothing' } : asked;
  const aside: boolean = useTypingOnTouch(shelf);
  // The workspace is open: this account's push registration is brought up to date (lib/push/lifecycle.ts).
  useEffect((): (() => void) => startPushReconcile(), []);
  const shown: boolean = invites.length > 0 || step.show !== 'nothing';

  // The newest thing that asks for an answer, said once as it appears.
  const [said, setSaid] = useState<string>('');
  const newest: string | undefined = invites[0]?.groupId;
  useEffect((): void => { if (invites[0]) setSaid(sayInvite(invites[0])); }, [newest]); // eslint-disable-line react-hooks/exhaustive-deps -- once for each newest invitation, not for each change to one
  const askSays: string = sayAsk(step);
  useEffect((): void => { if (askSays !== '') setSaid(askSays); }, [askSays]);

  return (
    <div ref={shelf} className="peer shrink-0" data-shown={shown && !aside} data-testid="notice-shelf">
      <p role="status" aria-live="polite" className="sr-only">{said}</p>
      {shown && (
        <div
          role="region"
          aria-label="Waiting for your answer"
          className={cn('max-h-[45dvh] space-y-2 overflow-y-auto overscroll-contain border-b border-border bg-background px-3 pb-3 pt-[calc(var(--shell-top-room)+0.75rem)]', aside && 'hidden')}
        >
          <div className="mx-auto w-full max-w-4xl space-y-2">
            <GroupInviteCards invites={invites} />
            {step.show !== 'nothing' && <NotificationAskCard step={step} turnOn={turnOn} notNow={notNow} />}
          </div>
        </div>
      )}
    </div>
  );
}
