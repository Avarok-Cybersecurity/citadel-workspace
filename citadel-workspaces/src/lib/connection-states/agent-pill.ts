/**
 * Which word the pill under the header says about the agent, if any. Pure.
 *
 * - In a loss's first second, nothing (agent-restart.ts): a blip never flickers.
 * - Then "Reconnecting…", or "Updating Citadel Agent…" when the loss came from an update.
 * - "Connected" for a moment once it is back.
 * - Down (the grace is over, a first connection failed, or the health check says so): "Can’t reach
 *   Citadel Agent", or, while Chrome's loopback permission is still to be asked, "Choose Allow
 *   when Chrome asks" -- Chrome's own prompt is the dialog then.
 */
import type { LoopbackAccess } from '@/lib/loopback-permission';
import type { AgentLossNotice } from '@/lib/reconnect/agent-restart';
import type { AgentMode } from '@/lib/mobile-onboarding/agent-mode';
import type { RecoveryState } from '@/lib/mobile-onboarding/installed-agent-recovery';

export type AgentPill = 'reconnecting' | 'updating' | 'connected' | 'down' | 'prompt' | null;

/** The dialog's "not reachable" title too (connection-states.ts): one sentence for one condition. */
export const NOT_REACHABLE_TITLE: string = 'Can’t reach Citadel Agent';

/** The pill's words, as approved. Here rather than with the dialog's states: the pill is on every page. */
export const AGENT_PILL_COPY = {
  reconnecting: 'Reconnecting…',
  updating: 'Updating Citadel Agent…',
  connected: 'Connected',
  down: NOT_REACHABLE_TITLE,
  /** While Chrome's loopback permission reads `prompt`: Chrome's own prompt is the dialog. */
  prompt: 'Choose Allow when Chrome asks',
} as const satisfies Record<Exclude<AgentPill, null>, string>;

/**
 * Whether this page may offer to reach the installed agent over loopback: a computer whose tab
 * runs the in-page agent, or that waits on the person because a known agent did not answer.
 * Only there does Chrome's local-network permission mean anything to the person.
 */
export function loopbackAskable(c: { computer: boolean; mode: AgentMode; recovery: RecoveryState }): boolean {
  return c.computer && (c.mode === 'worker' || c.recovery === 'needed');
}

export interface AgentPillInputs {
  notice: AgentLossNotice;
  /** The health check's word (use-service-health.ts): it covers a page that never connected. */
  healthy: boolean;
  loopback: LoopbackAccess;
  /** loopbackAskable: while Chrome has still to ask, the pill says to choose Allow, and pressing it asks. */
  askable: boolean;
}

export function agentPill({ notice, healthy, loopback, askable }: AgentPillInputs): AgentPill {
  const down: AgentPill = loopback === 'prompt' ? 'prompt' : 'down';
  switch (notice.kind) {
    case 'quiet':
      return null;
    case 'pill':
      return notice.updating ? 'updating' : 'reconnecting';
    case 'connected':
      return 'connected';
    case 'escalated':
      return down;
    case 'none':
      if (!healthy) return down;
      return loopback === 'prompt' && askable ? 'prompt' : null;
  }
}
