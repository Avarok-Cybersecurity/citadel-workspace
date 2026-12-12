/**
 * The bell's word on this device's notifications, above the list whenever they are not on: the
 * question the workspace asks up front (components/notification-ask) stays answerable here for
 * good, whatever was said there. Quiet once they are allowed, and for a member whose installed
 * agent already shows them.
 */
import { useSyncExternalStore } from 'react';
import { agentMode, type AgentMode } from '@/lib/mobile-onboarding/agent-mode';
import { noticesHeard } from '@/lib/agent-conversations/capabilities';
import { askOffer } from '@/lib/notification-ask/ask-rule';
import { browserPushSupport } from '@/lib/push/browser-support';
import { NotificationHelp } from '@/components/notification-ask/NotificationHelp';
import { OsNotificationsControl } from './OsNotificationsControl';
import { useOsPermission, type OsPermissionState } from './use-os-permission';

export function BellOsPrompt(): JSX.Element | null {
  const mode: AgentMode = useSyncExternalStore(agentMode.subscribe, agentMode.get);
  const heard: boolean = useSyncExternalStore(noticesHeard.subscribe, noticesHeard.get);
  const { permission, ask }: OsPermissionState = useOsPermission();
  const offer: ReturnType<typeof askOffer> = askOffer(permission, browserPushSupport().kind);
  if (offer === 'allowed' || (mode === 'loopback' && heard)) return null;
  return (
    <section aria-label="Notifications on this device" className="mt-4 rounded-lg border border-border bg-surface px-3.5 py-3">
      {offer === 'ask' ? <OsNotificationsControl permission={permission} ask={ask} /> : <NotificationHelp why={offer} />}
    </section>
  );
}
