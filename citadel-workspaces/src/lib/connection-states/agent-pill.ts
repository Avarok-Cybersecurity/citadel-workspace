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

export interface AgentPillInputs {
  notice: AgentLossNotice;
  /** The health check's word (use-service-health.ts): it covers a page that never connected. */
  healthy: boolean;
  loopback: LoopbackAccess;
}

export function agentPill({ notice, healthy, loopback }: AgentPillInputs): AgentPill {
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
      return healthy ? null : down;
  }
}
