/**
 * Keeps this window's view of the agent's updater current, and feeds the agent's side of the one
 * update surface (lib/update/update-surface.ts): every `UpdateAvailable` the agent broadcasts, its
 * status once at start (an agent before 0.8.7 does not answer, and then there is simply nothing to
 * show), the site's latest release (released-agent.ts), the restart under way and whether the two
 * sides' wire types agree. It draws nothing: the banner stack shows the surface, one row for the
 * page's update and the agent's alike.
 *
 * An agent that has not seen the site's latest yet (it reads GitHub every six hours) is asked to
 * check, once per release per window, so that the offer can install the version it names rather
 * than the one before it.
 *
 * It also does the two things the surface asks for without a press: a downloaded update installs
 * once nobody is using the app (use-idle-install.ts), and a page out of step with the agent takes
 * the newer build as soon as a reload costs nothing (use-unasked-update.ts).
 *
 * Loaded lazily: the updater's requests and stores put the landing page over its budget
 * (check-bundle-budget), so the stack imports only the small stores this fills (lib/update/agent-side.ts).
 */
import { useEffect, useMemo, useSyncExternalStore } from 'react';
import { useLocation } from 'react-router-dom';
import { eventEmitter } from '@/lib/event-emitter';
import { agentPlatformCandidates, installerFamily, type InstallerFamily } from '@/lib/agent-download';
import { askUpdater } from '@/lib/agent-update/requests';
import { debugLog } from '@/lib/debug-config';
import { agentUpdate, applyUpdaterMessage, updaterSettings, type AgentUpdate, type UpdaterSettings } from '@/lib/agent-update/update-state';
import { bannerFor, type AgentBanner } from '@/lib/agent-update/banner-model';
import { fetchSiteManifest, loadReleasedAgent, releasedAgent } from '@/lib/agent-update/released-agent';
import { installThroughRestart } from '@/lib/agent-update/install-through-restart';
import { restartPhase } from '@/lib/agent-update/restart-controller';
import type { RestartPhase } from '@/lib/agent-update/restart-flow';
import type { TypesStep } from '@/lib/agent-update/types-step';
import { agentInstaller, agentSide, sameAgentSide } from '@/lib/update/agent-side';
import { agentSideFrom } from '@/lib/update/agent-side-from';
import { NO_AGENT_SIDE, type AgentSide } from '@/lib/update/update-surface';
import { handKeptSessionsBack } from '@/lib/mobile-onboarding/hand-kept-sessions-back';
import type { KeptSessionsBack } from '@/lib/mobile-onboarding/kept-sessions-back';
import { useIdleInstall } from './use-idle-install';
import { LIVE_RESTART_PORTS } from './use-restart-to-update';
import { useTypesStep } from './use-types-step';
import { useUnaskedUpdate } from './use-unasked-update';

/**
 * How long an update waits, once the agent is back, for the accounts to be handed back to it
 * before it goes on to the reload: longer than the handover's own sign-in wait (20 s), and short
 * enough that a hand-back which cannot be made from this page does not hold the update. The page
 * the reload lands on hands them back again, and the "signed out" report has its own, longer grace.
 */
export const ACCOUNTS_BACK_WAIT_MS: number = 30_000;

/** The releases this window has already asked a stale agent to check for. */
const askedToCatchUp: Set<string> = new Set<string>();

export function AgentUpdateWatcher(): null {
  const update: AgentUpdate | null = useSyncExternalStore(agentUpdate.subscribe, agentUpdate.get);
  const settings: UpdaterSettings | null = useSyncExternalStore(updaterSettings.subscribe, updaterSettings.get);
  const released: string | null = useSyncExternalStore(releasedAgent.subscribe, releasedAgent.get);
  const phase: RestartPhase = useSyncExternalStore(restartPhase.subscribe, restartPhase.get);
  const onAgentPage: boolean = useLocation().pathname === '/agent';
  const types: TypesStep | null = useTypesStep();
  useIdleInstall();
  useUnaskedUpdate();
  const family: InstallerFamily | undefined = useMemo(() => installerFamily(agentPlatformCandidates()), []);
  useEffect(() => {
    const off: () => void = eventEmitter.on('websocket-message', (message: unknown): void => {
      applyUpdaterMessage(message);
    });
    askUpdater('UpdateGetStatus').catch((e: unknown): void => debugLog('AgentUpdate', 'no updater status', e));
    void loadReleasedAgent(fetchSiteManifest);
    agentInstaller.set(installThroughRestart(LIVE_RESTART_PORTS, (): Promise<KeptSessionsBack> => handKeptSessionsBack(ACCOUNTS_BACK_WAIT_MS)));
    return (): void => {
      off();
      agentInstaller.set(null);
      agentSide.set(NO_AGENT_SIDE);
    };
  }, []);
  const current: string | null = settings !== null && settings.current !== '' ? settings.current : null;
  const banner: AgentBanner | null = bannerFor({ released, current, offer: update, family });
  const catchUp: string | null = banner !== null && banner.stale && released !== null ? banner.latest : null;
  useEffect(() => {
    if (catchUp === null || askedToCatchUp.has(catchUp)) return;
    askedToCatchUp.add(catchUp);
    askUpdater('UpdateCheckNow').catch((e: unknown): void => debugLog('AgentUpdate', `the agent did not check for ${catchUp}`, e));
  }, [catchUp]);
  useEffect(() => {
    const next: AgentSide = agentSideFrom({ banner, phase, types, version: current, released, onAgentPage, before: agentSide.get(), now: Date.now() });
    if (!sameAgentSide(agentSide.get(), next)) agentSide.set(next);
  });
  return null;
}
