/**
 * The shelf above the page: what needs the person's answer, over every page of the workspace until
 * it has one. The notifications question, for now.
 *
 * It takes its own room, so the page below shrinks and nothing covers the composer; past 45% of
 * the window it scrolls. It never takes the focus. A screen reader hears each new item from one
 * region that is there before anything is in it. While a phone's keyboard is up for the page it
 * steps aside (use-typing-on-touch.ts).
 */
import { useEffect, useRef, useState, type RefObject } from 'react';
import { NotificationAskCard } from '@/components/notification-ask/NotificationAskCard';
import { useNotificationAsk, type NotificationAsk } from '@/components/notification-ask/use-notification-ask';
import { ASK, CANNOT_ASK, REMINDER } from '@/lib/notification-ask/copy';
import type { AskStep } from '@/lib/notification-ask/ask-rule';
import { cn } from '@/lib/utils';
import { useTypingOnTouch } from './use-typing-on-touch';

function sayAsk(step: AskStep): string {
  if (step.show === 'nothing') return '';
  return step.size === 'reminder' ? REMINDER : step.show === 'ask' ? `${ASK.heading} ${ASK.body}` : CANNOT_ASK[step.show];
}

export function NoticeShelf(): JSX.Element {
  const shelf: RefObject<HTMLDivElement> = useRef<HTMLDivElement>(null);
  const { step, turnOn, notNow }: NotificationAsk = useNotificationAsk();
  const aside: boolean = useTypingOnTouch(shelf);
  const shown: boolean = step.show !== 'nothing';

  // The newest thing that asks for an answer, said once as it appears.
  const [said, setSaid] = useState<string>('');
  const askSays: string = sayAsk(step);
  useEffect((): void => { if (askSays !== '') setSaid(askSays); }, [askSays]);

  return (
    <div ref={shelf} className="peer shrink-0" data-shown={shown && !aside} data-testid="notice-shelf">
      <p role="status" aria-live="polite" className="sr-only">{said}</p>
      {shown && (
        <div
          role="region"
          aria-label="Waiting for your answer"
          className={cn('max-h-[45dvh] space-y-2 overflow-y-auto overscroll-contain border-b border-border bg-background px-3 pb-3 pt-[calc(3.5rem+var(--offline-banner-height,0px)+0.75rem)]', aside && 'hidden')}
        >
          <div className="mx-auto w-full max-w-4xl space-y-2">
            {step.show !== 'nothing' && <NotificationAskCard step={step} turnOn={turnOn} notNow={notNow} />}
          </div>
        </div>
      )}
    </div>
  );
}
