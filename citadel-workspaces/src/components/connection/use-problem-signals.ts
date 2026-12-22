import { useEffect, useMemo, useSyncExternalStore } from 'react';
import { agentPlatformCandidates, installerFamily, type AgentPlatform, type InstallerFamily } from '@/lib/agent-download';
import { useLoopbackAccess } from '@/hooks/use-loopback-access';
import { useTypesStep } from '@/components/agent-update/use-types-step';
import { pageLoopbackDials, type LoopbackAccess } from '@/lib/loopback-permission';
import { agentMode, type AgentMode } from '@/lib/mobile-onboarding/agent-mode';
import { agentFacts, type AgentFacts } from '@/lib/agent-update/agent-facts';
import { pageTypesHash, type TypesStep } from '@/lib/agent-update/types-step';
import { releasedAgent } from '@/lib/agent-update/released-agent';
import { agentUpdate, updaterSettings, type AgentUpdate, type UpdaterSettings } from '@/lib/agent-update/update-state';
import { bannerFor, downloadFor, type AgentBanner } from '@/lib/agent-update/banner-model';
import { VERSION_REFUSAL_COPY, isVersionRefusalText } from '@/lib/connection/version-refusal-copy';
import { agentSeen, type AgentSeen } from '@/lib/connection-states/agent-seen';
import { installedAgentRecovery, type RecoveryState } from '@/lib/mobile-onboarding/installed-agent-recovery';
import { agentOutdated, type AgentOutdated } from '@/lib/connection-states/outdated';
import type { ProblemSignals } from '@/lib/connection-states/connection-states';
import { browserKex, type BrowserKex } from '@/lib/connection-states/browser-kex';
import { probeBrowserKex } from '@/lib/connection-states/browser-kex-device';

/** Whether the failure the dialog opened on is the server's protocol-version refusal, in either form it arrives. */
function isVersionRefusal(message: string | null): boolean {
  return message !== null && (isVersionRefusalText(message) || (Object.values(VERSION_REFUSAL_COPY) as string[]).includes(message));
}

export interface ProblemInputs {
  /** The navigator to read the platform and permissions from. Tests pass one; the app passes `navigator`. */
  navigatorRef: Navigator;
  /** The raw failure, and when it happened (already formatted). */
  failure: ProblemSignals['failure'];
  /** What a grant of the loopback permission calls for: the page reloads (use-loopback-access.ts). */
  onLoopbackGranted: () => void;
}

/** What the page knows about why the agent is not answering, read from the window's stores. */
export function useProblemSignals({ navigatorRef, failure, onLoopbackGranted }: ProblemInputs): { signals: ProblemSignals; candidates: AgentPlatform[] } {
  const candidates: AgentPlatform[] = useMemo(() => agentPlatformCandidates(navigatorRef), [navigatorRef]);
  const installer: InstallerFamily | undefined = installerFamily(candidates);
  const transport: AgentMode = useSyncExternalStore(agentMode.subscribe, agentMode.get);
  const seen: AgentSeen = useSyncExternalStore(agentSeen.subscribe, agentSeen.get);
  const recovery: RecoveryState = useSyncExternalStore(installedAgentRecovery.subscribe, installedAgentRecovery.get);
  const loopback: LoopbackAccess = useLoopbackAccess(navigatorRef.permissions, pageLoopbackDials, onLoopbackGranted);
  const types: TypesStep | null = useTypesStep();
  const facts: AgentFacts = useSyncExternalStore(agentFacts.subscribe, agentFacts.get);
  const page: string | null = useSyncExternalStore(pageTypesHash.subscribe, pageTypesHash.get);
  const released: string | null = useSyncExternalStore(releasedAgent.subscribe, releasedAgent.get);
  const settings: UpdaterSettings | null = useSyncExternalStore(updaterSettings.subscribe, updaterSettings.get);
  const offer: AgentUpdate | null = useSyncExternalStore(agentUpdate.subscribe, agentUpdate.get);
  const kex: BrowserKex = useSyncExternalStore(browserKex.subscribe, browserKex.get);
  useEffect((): void => { void probeBrowserKex(); }, []);

  const installed: string | null = facts.version ?? (settings !== null && settings.current !== '' ? settings.current : null);
  const banner: AgentBanner | null = bannerFor({ released, current: installed, offer, family: installer });
  const outdated: AgentOutdated | null = agentOutdated({
    released,
    installed,
    types,
    hashes: { agent: facts.typesHash, page },
    refusedForVersion: isVersionRefusal(failure?.message ?? null),
    selfUpdate: banner?.restart ?? false,
    downloadUrl: banner?.downloadUrl ?? (released === null ? '' : downloadFor(released, offer, installer)),
  });

  return { signals: { transport, loopback, seen, installer, outdated, recovery, failure, browserKex: kex }, candidates };
}
