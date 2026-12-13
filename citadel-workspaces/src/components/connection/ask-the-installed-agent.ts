/**
 * The press on "Choose Allow when Chrome asks": dial the installed agent, which raises Chrome's
 * local-network prompt from the person's own click (the page never raises it unasked,
 * loopback-probe.ts `wait-to-be-asked`). Loaded on the press: it reaches the page's socket.
 */
import { websocketService } from '@/lib/websocket-service';
import { askForTheInstalledAgent, dialTheInstalledAgent } from '@/lib/mobile-onboarding/page-loopback';
import { installedAgentRecovery } from '@/lib/mobile-onboarding/installed-agent-recovery';
import type { LoopbackProbe } from '@/lib/mobile-onboarding/transport-choice';

/** While the page waits on the person there is no in-page agent to hand over from: a dial that answers chooses again. */
export async function askTheInstalledAgent(): Promise<LoopbackProbe> {
  if (installedAgentRecovery.get() !== 'needed') return askForTheInstalledAgent();
  const result: LoopbackProbe = await dialTheInstalledAgent();
  if (result === 'answers') await websocketService.initOps.reconnectNow();
  return result;
}
