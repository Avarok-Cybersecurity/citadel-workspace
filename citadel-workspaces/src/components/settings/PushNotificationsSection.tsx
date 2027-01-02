/**
 * "Notifications on this device": the explicit step that subscribes this browser to Web Push, so
 * it is told when a message or an invitation to a group is waiting while the app is closed. The
 * notification never shows who it is from or what it is; opening it brings the app up to fetch it.
 */
import { useLayoutEffect, useRef } from 'react';
import { BellRing } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { RecoveryNotice } from '@/components/recovery-route/RecoveryNotice';
import { recovery } from '@/lib/recovery-route/recovery';
import type { PushDeviceIO } from '@/lib/push/subscribe';
import type { PushSupport } from '@/lib/push/support';
import { ConfirmItsYou } from '@/components/sign-in/ConfirmItsYou';
import type { SignInHere } from '@/lib/sessions/sign-in-here';
import { usePushNotifications, type PushControls, type PushStep } from './usePushNotifications';
import { CANNOT_ASK, FINISH_NOW, FINISHES_LATER, HOME_SCREEN_STEPS, NOT_NOW, SIGN_IN_WHY, TURN_ON } from '@/lib/notification-ask/copy';

const BUTTON: string = 'min-h-[44px] min-w-[44px] px-4 motion-reduce:transition-none';

/** A state said in words, which takes the keyboard's place when the control pressed is gone. */
const SAID: string = 'rounded-sm text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring';

const BLOCKED: Record<Exclude<PushSupport, { kind: 'supported' }>['kind'], string> = {
  'ios-needs-home-screen': `${CANNOT_ASK['home-screen']} ${HOME_SCREEN_STEPS.join(' ')}`,
  'ios-too-old': CANNOT_ASK['ios-too-old'],
  unsupported: 'This browser cannot receive notifications while the app is closed.',
  denied: 'Notifications are blocked for this site. Allow them in your browser\'s site settings, then come back here to turn them on.',
};

/**
 * A press here replaces the control pressed, which leaves the keyboard on nothing: it goes to what
 * is said instead, or to the first control where nothing is. Never away from where the person went.
 * In the commit that says it: any later, a quick press would be taken for one already answered.
 */
function useFocusAfterAPress(view: PushControls['view']): { ref: React.RefObject<HTMLDivElement>; onClickCapture: () => void } {
  const ref: React.RefObject<HTMLDivElement> = useRef<HTMLDivElement>(null);
  const pressed: React.MutableRefObject<boolean> = useRef<boolean>(false);
  useLayoutEffect((): void => {
    if (!pressed.current || view.status === 'busy' || view.status === 'checking') return;
    pressed.current = false;
    if (document.activeElement !== null && document.activeElement !== document.body) return;
    (ref.current?.querySelector<HTMLElement>('[tabindex="-1"]') ?? ref.current?.querySelector<HTMLElement>('button'))?.focus();
  }, [view]);
  return { ref, onClickCapture: (): void => { pressed.current = true; } };
}

const FAILED: { readonly [K in PushStep]: string } = {
  check: 'This device\'s notification settings could not be read',
  on: 'Notifications could not be turned on',
  off: 'Notifications could not be turned off',
};

function Body({ controls: { view, turnOn, turnOff, ask, finish, retry }, username }: { controls: PushControls; username: string }): JSX.Element {
  switch (view.status) {
    case 'no-session':
      return <p className="text-sm text-muted-foreground">Sign in to a workspace to turn on notifications for this device.</p>;
    case 'checking':
      return <p role="status" className="text-sm text-muted-foreground">Checking this device…</p>;
    case 'blocked':
      return <p tabIndex={-1} className={`${SAID} text-muted-foreground`} data-testid="push-blocked">{BLOCKED[view.support.kind]}</p>;
    case 'unavailable':
      return <p tabIndex={-1} className={`${SAID} text-muted-foreground`}>This workspace server does not send notifications: {view.reason}</p>;
    case 'busy':
      return <Button type="button" className={BUTTON} disabled>Working…</Button>;
    case 'off':
      return <Button type="button" className={BUTTON} onClick={turnOn}>{TURN_ON}</Button>;
    case 'on':
      return (
        <div className="flex flex-wrap items-center gap-3">
          <p role="status" tabIndex={-1} className={`${SAID} text-foreground`}>On for this device.</p>
          <Button type="button" variant="outline" className={BUTTON} onClick={turnOff}>Turn off</Button>
        </div>
      );
    case 'waits-for-sign-in':
      return view.asking ? (
        <ConfirmItsYou username={username} why={SIGN_IN_WHY} submitLabel="Finish" confirm={finish}
          others={(busy: boolean) => <Button type="button" variant="outline" className={BUTTON} disabled={busy} onClick={() => ask(false)}>{NOT_NOW}</Button>} />
      ) : (
        <div className="flex flex-wrap items-center gap-3" data-testid="push-waits">
          <p role="status" tabIndex={-1} className={`${SAID} basis-full text-foreground`}>{FINISHES_LATER}</p>
          <Button type="button" className={BUTTON} onClick={() => ask(true)}>{FINISH_NOW}</Button>
          <Button type="button" variant="outline" className={BUTTON} onClick={turnOff}>Turn off</Button>
        </div>
      );
    case 'error':
      return <RecoveryNotice recovery={recovery('push.step-failed', { retry })} message={`${FAILED[view.failed]}: ${view.message}`} />;
  }
}

export function PushNotificationsSection({ cid, username, io, signInHere }: {
  cid: bigint | null; username: string; io: PushDeviceIO; signInHere: SignInHere;
}): JSX.Element {
  const controls: PushControls = usePushNotifications(cid, io, signInHere);
  const focus: ReturnType<typeof useFocusAfterAPress> = useFocusAfterAPress(controls.view);
  return (
    <section aria-labelledby="settings-notify-device" className="space-y-3 rounded-lg border border-border bg-card/40 p-3 sm:p-4" data-testid="settings-push">
      <h3 id="settings-notify-device" className="flex items-center gap-2 text-sm font-semibold text-foreground">
        <BellRing className="h-4 w-4 text-primary-accent" aria-hidden="true" />
        Notifications on this device
      </h3>
      <p className="text-sm text-muted-foreground">Be told when a message or an invitation to a group is waiting, even while the app is closed. The notification says only that something new is waiting; open it to see what.</p>
      <div {...focus}><Body controls={controls} username={username} /></div>
    </section>
  );
}
