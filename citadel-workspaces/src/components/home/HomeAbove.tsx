/**
 * Home's top as the app mounts it (WorkspaceView): HomeTop over today's events, loaded after first
 * paint, and over this account's choice to hide the setup list, kept in this browser.
 */
import { useTabIdentity } from '@/hooks/use-tab-identity';
import type { TabIdentity } from '@/lib/tab-identity';
import { deviceSetupListChoice } from '@/lib/home/setup-hidden-device';
import { HomeTop, type HomePage } from './HomeTop';
import { TodayEventsLoader } from './TodayEventsLoader';
import type { TodayEventsProps } from './TodayEvents';
import { useSetupHidden, type SetupHidden } from './use-setup-hidden';

const today = (props: TodayEventsProps): JSX.Element => <TodayEventsLoader {...props} />;

export function HomeAbove({ page }: { page: HomePage }): JSX.Element {
  const me: TabIdentity | null = useTabIdentity();
  const setup: SetupHidden = useSetupHidden(deviceSetupListChoice, me?.serverAddress, me?.cid);
  return <HomeTop page={page} today={today} setup={setup} />;
}
