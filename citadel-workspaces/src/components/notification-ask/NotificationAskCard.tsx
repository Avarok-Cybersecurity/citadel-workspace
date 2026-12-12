/**
 * The workspace's notifications question, at the top of the page: what is missed without them,
 * "Turn on notifications" (whose click raises the browser's own prompt) and "Not now". Where the
 * browser would ignore that click there is no button, only what to do instead. The later reminder
 * is the same card in one line.
 */
import { useState } from 'react';
import { Bell } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useToast } from '@/hooks/use-toast';
import { toastError, toastSuccess } from '@/lib/toast-helpers';
import { ASK, NOT_NOW, REMINDER, TURNED_ON, TURN_ON } from '@/lib/notification-ask/copy';
import type { AskStep } from '@/lib/notification-ask/ask-rule';
import type { TurnedOn } from '@/lib/notification-ask/turn-on';
import { NoticeCard, NOTICE_BUTTON } from '@/components/layout/notice-shelf/NoticeCard';
import { NotificationHelp } from './NotificationHelp';

export interface NotificationAskCardProps {
  step: Exclude<AskStep, { show: 'nothing' }>;
  /** Called from the click, at once. */
  turnOn: () => Promise<TurnedOn>;
  notNow: () => void;
}

export function NotificationAskCard({ step, turnOn, notNow }: NotificationAskCardProps): JSX.Element {
  const { toast } = useToast();
  const [asking, setAsking] = useState<boolean>(false);
  const press = (): void => {
    if (asking) return;
    setAsking(true);
    turnOn().then(
      (turned: TurnedOn): void => { if (turned.permission === 'granted') toastSuccess(toast, 'Notifications are on', TURNED_ON[turned.whenClosed]); },
      (error: unknown): void => toastError(toast, 'Notifications could not be turned on', error instanceof Error ? error.message : String(error)),
    ).finally((): void => setAsking(false));
  };
  const canAsk: boolean = step.show === 'ask';
  return (
    <NoticeCard
      testId="notification-ask"
      data={{ 'data-show': step.show, 'data-size': step.size }}
      heading={step.size === 'reminder' ? REMINDER : ASK.heading}
      quiet={step.size === 'reminder'}
      icon={<Bell className="h-5 w-5" aria-hidden="true" />}
      actions={
        <>
          {canAsk && <Button type="button" className={NOTICE_BUTTON} aria-disabled={asking} onClick={press}>{asking ? 'Waiting for your browser…' : TURN_ON}</Button>}
          <Button type="button" variant="ghost" className={NOTICE_BUTTON} onClick={notNow}>{canAsk ? NOT_NOW : 'Close'}</Button>
        </>
      }
    >
      {step.show === 'ask'
        ? step.size === 'full' && <p className="text-sm text-muted-foreground">{ASK.body}</p>
        : <NotificationHelp why={step.show} />}
    </NoticeCard>
  );
}
