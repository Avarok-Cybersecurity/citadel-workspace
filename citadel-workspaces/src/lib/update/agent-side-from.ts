/**
 * The agent's side of the update surface, read from what the window's updater stores hold
 * (agent-update/): the offer the banner model names, the restart, and whether the two sides' wire
 * types agree. Pure; the watcher supplies the stores and the clock.
 */
import type { AgentBanner } from '@/lib/agent-update/banner-model';
import type { RestartPhase } from '@/lib/agent-update/restart-flow';
import type { TypesStep } from '@/lib/agent-update/types-step';
import type { AgentOffer, AgentSide, Compat } from './update-surface';

export interface AgentSideFacts {
  readonly banner: AgentBanner | null;
  readonly phase: RestartPhase;
  readonly types: TypesStep | null;
  readonly version: string | null;
  readonly released: string | null;
  readonly onAgentPage: boolean;
  /** What the store held before, for when the present mismatch began. */
  readonly before: AgentSide;
  readonly now: number;
}

export function compatOf(types: TypesStep | null): Compat {
  if (types === null) return 'unknown';
  return types.kind;
}

function offerOf(banner: AgentBanner | null): AgentOffer | null {
  if (banner === null) return null;
  return { version: banner.latest, from: banner.current, install: banner.restart ? 'self' : 'download', downloadUrl: banner.downloadUrl };
}

export function agentSideFrom(facts: AgentSideFacts): AgentSide {
  const compat: Compat = compatOf(facts.types);
  const mismatch: boolean = compat === 'out-of-step' || compat === 'agent-too-old';
  return {
    version: facts.version,
    released: facts.released,
    offer: offerOf(facts.banner),
    restarting: facts.phase.kind === 'restarting',
    compat,
    // A mismatch keeps the moment it began; any other reading ends it, so the next one starts its grace anew.
    mismatchSince: mismatch ? facts.before.mismatchSince ?? facts.now : null,
    onAgentPage: facts.onAgentPage,
  };
}
