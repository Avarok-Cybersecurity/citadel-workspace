import { AgentDownloadChip } from './AgentDownloadChip';
import { BROWSER_ONBOARDING_STORE } from '@/components/mobile-onboarding/browser-onboarding-store';

/** The download chip wired to this device's own storage, for the workspace top bar. */
export function TopBarAgentDownloadChip(): JSX.Element | null {
  return <AgentDownloadChip store={BROWSER_ONBOARDING_STORE} />;
}
