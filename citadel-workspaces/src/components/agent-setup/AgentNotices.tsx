/**
 * The page's standing notices about its agent, loaded as one lazy module so neither they nor the
 * mirror status they read sit on the landing path.
 */
import type { TransportReadinessSource } from '@/lib/mobile-onboarding/transport-readiness';
import { mirrorStatus } from '@/lib/mobile-onboarding/mirror-status';
import { unsentApart } from '@/lib/mobile-onboarding/unsent-apart';
import { unreadBrowserStore } from '@/lib/mobile-onboarding/unread-browser-store';
import { websocketService } from '@/lib/websocket-service';
import { AgentInAnotherTabNotice } from './AgentInAnotherTabNotice';
import { AgentInBrowserNotice } from './AgentInBrowserNotice';
import { agentMode } from '@/lib/mobile-onboarding/agent-mode';
import { agentRefusesThisPage } from '@/lib/mobile-onboarding/agent-refusal';
import { detectDeviceProfile, readDeviceSignals } from '@/lib/mobile-onboarding/device-profile';
import { indexedDbAnsweredRecord } from '@/lib/loopback-wt/idb-hash-store';
import { MirrorStatusNotice } from './MirrorStatusNotice';
import { UnsentApartNotice } from './UnsentApartNotice';
import { UnreadBrowserStoreNotice } from './UnreadBrowserStoreNotice';

const reconnect = (): Promise<void> => websocketService.initOps.reconnectNow();
const computer: boolean = detectDeviceProfile(readDeviceSignals(navigator)).kind === 'desktop';
const installedKnownHere = (): Promise<boolean> => indexedDbAnsweredRecord(window.indexedDB).read();

export function AgentNotices({ readiness }: { readiness: TransportReadinessSource }): JSX.Element {
  return (
    <>
      <AgentInAnotherTabNotice readiness={readiness} />
      <AgentInBrowserNotice mode={agentMode} refuses={agentRefusesThisPage} computer={computer} installedKnownHere={installedKnownHere} />
      <MirrorStatusNotice status={mirrorStatus} />
      <UnsentApartNotice unsent={unsentApart} />
      <UnreadBrowserStoreNotice store={unreadBrowserStore} reconnect={reconnect} />
    </>
  );
}
