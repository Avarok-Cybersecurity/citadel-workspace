/**
 * The page's standing notices about its agent, loaded as one lazy module so neither they nor the
 * mirror status they read sit on the landing path.
 */
import type { TransportReadinessSource } from '@/lib/mobile-onboarding/transport-readiness';
import { mirrorStatus } from '@/lib/mobile-onboarding/mirror-status';
import { unreadBrowserStore } from '@/lib/mobile-onboarding/unread-browser-store';
import { websocketService } from '@/lib/websocket-service';
import { AgentInAnotherTabNotice } from './AgentInAnotherTabNotice';
import { MirrorStatusNotice } from './MirrorStatusNotice';
import { UnreadBrowserStoreNotice } from './UnreadBrowserStoreNotice';
import { LoopbackPermissionNotice } from './LoopbackPermissionNotice';
import { agentMode } from '@/lib/mobile-onboarding/agent-mode';
import { askForTheInstalledAgent, dialTheInstalledAgent } from '@/lib/mobile-onboarding/page-loopback';
import { detectDeviceProfile, readDeviceSignals } from '@/lib/mobile-onboarding/device-profile';
import { pageLoopbackDials } from '@/lib/loopback-permission';
import { RecoverInstalledAgentNotice } from './RecoverInstalledAgentNotice';
import { chooseTheBrowser, installedAgentRecovery } from '@/lib/mobile-onboarding/installed-agent-recovery';
import { bottomNoticeInset } from '@/lib/bottom-notice-inset';
import type { LoopbackProbe } from '@/lib/mobile-onboarding/transport-choice';

const reconnect = (): Promise<void> => websocketService.initOps.reconnectNow();
const isComputer: boolean = detectDeviceProfile(readDeviceSignals(navigator)).kind === 'desktop';
const reload = (): void => window.location.reload();
/** While the page waits on the person there is no in-page agent to hand over from: a dial that answers chooses again. */
const ask = async (): Promise<LoopbackProbe> => {
  if (installedAgentRecovery.get() !== 'needed') return askForTheInstalledAgent();
  const result: LoopbackProbe = await dialTheInstalledAgent();
  if (result === 'answers') await reconnect();
  return result;
};
const useBrowser = (): void => { chooseTheBrowser(); void reconnect(); };

export function AgentNotices({ readiness }: { readiness: TransportReadinessSource }): JSX.Element {
  return (
    <>
      <AgentInAnotherTabNotice readiness={readiness} />
      <MirrorStatusNotice status={mirrorStatus} />
      <UnreadBrowserStoreNotice store={unreadBrowserStore} reconnect={reconnect} />
      <LoopbackPermissionNotice permissions={navigator.permissions} isComputer={isComputer} mode={agentMode} dials={pageLoopbackDials} ask={ask} reload={reload} recovery={installedAgentRecovery} inset={bottomNoticeInset} />
      <RecoverInstalledAgentNotice recovery={installedAgentRecovery} permissions={navigator.permissions} dials={pageLoopbackDials} isComputer={isComputer} tryAgain={reconnect} useBrowser={useBrowser} reload={reload} inset={bottomNoticeInset} />
    </>
  );
}
