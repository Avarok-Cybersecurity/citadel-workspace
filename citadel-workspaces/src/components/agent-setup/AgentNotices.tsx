/**
 * The page's standing notices about its agent, loaded as one lazy module so neither they nor the
 * mirror status they read sit on the landing path.
 */
import type { TransportReadinessSource } from '@/lib/mobile-onboarding/transport-readiness';
import { mirrorStatus } from '@/lib/mobile-onboarding/mirror-status';
import { AgentInAnotherTabNotice } from './AgentInAnotherTabNotice';
import { MirrorStatusNotice } from './MirrorStatusNotice';

export function AgentNotices({ readiness }: { readiness: TransportReadinessSource }): JSX.Element {
  return (
    <>
      <AgentInAnotherTabNotice readiness={readiness} />
      <MirrorStatusNotice status={mirrorStatus} />
    </>
  );
}
