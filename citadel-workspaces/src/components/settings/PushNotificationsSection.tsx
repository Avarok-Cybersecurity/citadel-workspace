/**
 * "Notifications on this device": the explicit step that subscribes this browser to Web Push, so
 * it is told when a message is waiting while the app is closed. The notification never shows who
 * wrote or what; opening it brings the app up to fetch the message.
 */
import { BellRing } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { RecoveryNotice } from '@/components/recovery-route/RecoveryNotice';
import { recovery } from '@/lib/recovery-route/recovery';
import type { PushDeviceIO } from '@/lib/push/subscribe';
import type { PushSupport } from '@/lib/push/support';
import { usePushNotifications, type PushStep, type PushView } from './usePushNotifications';
import { AGENT_SETUP_COPY } from '@/lib/agent-setup-copy';

/** The same action onboarding offers, in its words (one home for the copy). */
const TURN_ON: string = AGENT_SETUP_COPY.phone.notifications.allow;

const BUTTON: string = 'min-h-[44px] min-w-[44px] px-4 motion-reduce:transition-none';

const BLOCKED: Record<Exclude<PushSupport, { kind: 'supported' }>['kind'], string> = {
  'ios-needs-home-screen': 'On iPhone and iPad, notifications work only in the app added to your Home Screen. In Safari, tap Share, then Add to Home Screen, and open the app from there to turn them on.',
  'ios-too-old': 'Notifications while the app is closed need iOS or iPadOS 16.4 or later on this device.',
  unsupported: 'This browser cannot receive notifications while the app is closed.',
  denied: 'Notifications are blocked for this site. Allow them in your browser\'s site settings, then come back here to turn them on.',
};

const FAILED: { readonly [K in PushStep]: string } = {
  check: 'This device\'s notification settings could not be read',
  on: 'Notifications could not be turned on',
  off: 'Notifications could not be turned off',
};

function Body({ view, turnOn, turnOff, retry }: { view: PushView; turnOn: () => void; turnOff: () => void; retry: () => Promise<void> }): JSX.Element {
  switch (view.status) {
    case 'no-session':
      return <p className="text-sm text-muted-foreground">Sign in to a workspace to turn on notifications for this device.</p>;
    case 'checking':
      return <p role="status" className="text-sm text-muted-foreground">Checking this device…</p>;
    case 'blocked':
      return <p className="text-sm text-muted-foreground" data-testid="push-blocked">{BLOCKED[view.support.kind]}</p>;
    case 'unavailable':
      return <p className="text-sm text-muted-foreground">This workspace server does not send notifications: {view.reason}</p>;
    case 'busy':
      return <Button type="button" className={BUTTON} disabled>Working…</Button>;
    case 'off':
      return <Button type="button" className={BUTTON} onClick={turnOn}>{TURN_ON}</Button>;
    case 'on':
      return (
        <div className="flex flex-wrap items-center gap-3">
          <p role="status" className="text-sm text-foreground">On for this device.</p>
          <Button type="button" variant="outline" className={BUTTON} onClick={turnOff}>Turn off</Button>
        </div>
      );
    case 'error':
      return <RecoveryNotice recovery={recovery('push.step-failed', { retry })} message={`${FAILED[view.failed]}: ${view.message}`} />;
  }
}

export function PushNotificationsSection({ cid, io }: { cid: bigint | null; io: PushDeviceIO }): JSX.Element {
  const { view, turnOn, turnOff, retry } = usePushNotifications(cid, io);
  return (
    <section aria-labelledby="settings-notify-device" className="space-y-3 rounded-lg border border-border bg-card/40 p-3 sm:p-4" data-testid="settings-push">
      <h4 id="settings-notify-device" className="flex items-center gap-2 text-sm font-semibold text-foreground">
        <BellRing className="h-4 w-4 text-primary-accent" aria-hidden="true" />
        Notifications on this device
      </h4>
      <p className="text-sm text-muted-foreground">Be told when a message is waiting, even while the app is closed. The notification says only that there is a new message; open it to read.</p>
      <Body view={view} turnOn={turnOn} turnOff={turnOff} retry={retry} />
    </section>
  );
}
