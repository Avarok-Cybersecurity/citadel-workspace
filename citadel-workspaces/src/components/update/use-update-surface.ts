import { useEffect, useState, useSyncExternalStore } from 'react';
import { AGENT_GRACE_MS } from '@/lib/reconnect/agent-grace';
import { getDeployNotice, subscribeDeployNotice, type DeployNotice } from '@/lib/pwa/deploy-notice';
import { updateProgress, type UpdateProgress } from '@/lib/pwa/update-progress';
import { agentSide, dismissedAgentVersion } from '@/lib/update/agent-side';
import { updateSurface, type AgentSide, type UpdateSurface } from '@/lib/update/update-surface';

/** The grace a mismatch is given before it is said: the same one an absent agent gets (agent-grace.ts). */
export const MISMATCH_GRACE_MS: number = AGENT_GRACE_MS;

/**
 * The one update surface for this window (lib/update/update-surface.ts), from its stores and the
 * clock. The clock matters only for a mismatch within its grace: one timer wakes the reader when
 * the grace ends.
 */
export function useUpdateSurface(): UpdateSurface {
  const notice: DeployNotice | null = useSyncExternalStore(subscribeDeployNotice, getDeployNotice);
  const run: UpdateProgress = useSyncExternalStore(updateProgress.subscribe, updateProgress.get);
  const agent: AgentSide = useSyncExternalStore(agentSide.subscribe, agentSide.get);
  const dismissed: string | null = useSyncExternalStore(dismissedAgentVersion.subscribe, dismissedAgentVersion.get);
  const [now, setNow] = useState<number>((): number => Date.now());
  const since: number | null = agent.mismatchSince;
  useEffect(() => {
    if (since === null) return undefined;
    const left: number = since + MISMATCH_GRACE_MS - Date.now();
    if (left <= 0) {
      setNow(Date.now());
      return undefined;
    }
    const timer: number = window.setTimeout((): void => setNow(Date.now()), left);
    return (): void => window.clearTimeout(timer);
  }, [since]);
  return updateSurface({ page: notice?.reason ?? null, run, agent, dismissed, now: Math.max(now, since ?? 0), graceMs: MISMATCH_GRACE_MS });
}
