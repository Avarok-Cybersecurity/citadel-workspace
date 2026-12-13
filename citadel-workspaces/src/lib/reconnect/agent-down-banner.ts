/**
 * When the top strip says "Can't reach the Citadel agent on this machine". Not while the menu-bar
 * recovery state is up (lib/agent-problem-state.ts): that state names the same problem and the
 * one thing that fixes it, so the strip would only repeat it less usefully.
 */
import type { RecoveryState } from '@/lib/mobile-onboarding/installed-agent-recovery';

export interface AgentDownConditions {
  readonly online: boolean;
  readonly healthy: boolean;
  /** The page needs the agent (not, say, creating a workspace). */
  readonly agentRequired: boolean;
  /** This browser's own agent answered and its notice offers to go on with it. */
  readonly browserStoreUnread: boolean;
  readonly installedAgentRecovery: RecoveryState;
}

export function agentDownBannerShown(c: AgentDownConditions): boolean {
  return c.online && !c.healthy && c.agentRequired && !c.browserStoreUnread && c.installedAgentRecovery !== 'needed';
}
