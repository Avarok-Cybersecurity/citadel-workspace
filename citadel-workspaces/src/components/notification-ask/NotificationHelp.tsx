/** Why notifications cannot be turned on from here, and the steps that change it, if any do. */
import { CANNOT_ASK, HOME_SCREEN_STEPS, unblockSteps } from '@/lib/notification-ask/copy';
import { runningInstalled } from '@/lib/push/browser-support';

export function NotificationHelp({ why }: { why: keyof typeof CANNOT_ASK }): JSX.Element {
  const steps: readonly string[] = why === 'blocked' ? unblockSteps(navigator.userAgent, runningInstalled()) : why === 'home-screen' ? HOME_SCREEN_STEPS : [];
  return (
    <div className="text-sm text-muted-foreground" data-testid="notification-help" data-why={why}>
      <p>{CANNOT_ASK[why]}</p>
      {steps.length > 0 && (
        <ol className="mt-1 list-decimal space-y-0.5 pl-5">
          {steps.map((text: string): JSX.Element => <li key={text}>{text}</li>)}
        </ol>
      )}
    </div>
  );
}
