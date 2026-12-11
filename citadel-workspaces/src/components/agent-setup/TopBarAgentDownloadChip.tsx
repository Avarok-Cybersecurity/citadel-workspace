import { AgentDownloadChip } from './AgentDownloadChip';
import { BROWSER_ONBOARDING_STORE } from '@/components/mobile-onboarding/browser-onboarding-store';
import { useIsMobile } from '@/hooks/use-mobile';
import { chipAudience } from './chip-audience';

/**
 * The download chip wired to this device's own storage, for the workspace top bar. Not at phone
 * width: the bar has no room for it there, and it is the first row of the navigation drawer
 * instead (DrawerAgentDownloadRow).
 */
export function TopBarAgentDownloadChip(): JSX.Element | null {
  const isMobile: boolean = useIsMobile();
  if (isMobile) return null;
  return <AgentDownloadChip store={BROWSER_ONBOARDING_STORE} audience="this-device" layout="icon" />;
}

/** The same suggestion as the phone's navigation drawer's first row, in words. */
export function DrawerAgentDownloadRow(): JSX.Element | null {
  return <AgentDownloadChip store={BROWSER_ONBOARDING_STORE} audience={chipAudience(navigator)} layout="row" />;
}
