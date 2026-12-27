/**
 * The update nobody has to press for (lib/update/auto-take.ts): a page that finds itself out of
 * step with the agent asks the site at once whether a newer build is out, keeps asking while the
 * mismatch lasts, and takes that build as soon as a reload costs nothing. The surface says which
 * (lib/update/update-surface.ts); this is the edge that acts on it.
 */
import { useEffect } from 'react';
import { browserSessionStorage, reloadKeepsText } from '@/lib/chat/draft-handoff';
import { BUILD_SEQ } from '@/lib/multi-instance/build-identity';
import { onReloadSafe, reloadIsSafe } from '@/lib/pwa/reload-safety';
import { checkForNewerBuild } from '@/lib/pwa/watch-deployed-version';
import { takeUnasked } from '@/lib/update/auto-take';
import { startUpdate } from '@/lib/update/start-update';
import type { UpdateSurface } from '@/lib/update/update-surface';
import { MISMATCH_GRACE_MS, useUpdateSurface } from '@/components/update/use-update-surface';
import { agentSide } from '@/lib/update/agent-side';

/** How often a page that stays out of step asks the site for a newer build: a deploy takes minutes. */
export const MISMATCH_RECHECK_MS: number = 60_000;

function mismatchedNow(): boolean {
  const compat: string = agentSide.get().compat;
  return compat === 'out-of-step' || compat === 'agent-too-old';
}

export function useUnaskedUpdate(): void {
  const surface: UpdateSurface = useUpdateSurface();
  useEffect(() => {
    const take = (): void => {
      if (takeUnasked({ surface, reloadIsSafe: reloadIsSafe() && reloadKeepsText(browserSessionStorage()), runningSeq: BUILD_SEQ, storage: browserSessionStorage() })) startUpdate();
    };
    take();
    return onReloadSafe(take);
  }, [surface]);
  // A mismatch with no newer page known yet: look for one now, again within the grace, then steadily.
  const looking: boolean = surface.kind === 'incompatible' || (surface.kind === 'none' && mismatchedNow());
  useEffect(() => {
    if (!looking) return undefined;
    checkForNewerBuild();
    const soon: number = window.setTimeout(checkForNewerBuild, MISMATCH_GRACE_MS / 2);
    const steady: number = window.setInterval(checkForNewerBuild, MISMATCH_RECHECK_MS);
    return (): void => { window.clearTimeout(soon); window.clearInterval(steady); };
  }, [looking]);
}
