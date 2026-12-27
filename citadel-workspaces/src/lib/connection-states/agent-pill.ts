/**
 * Which word the pill under the header says about the agent, if any. Pure.
 *
 * - In a loss's first second, nothing (agent-restart.ts): a blip never flickers.
 * - Then "Reconnecting…", or "Updating Citadel Agent…" when the loss came from an update.
 * - "Connected" for a moment once it is back.
 * - Down (the grace is over, a first connection failed, or the health check says so): "Can’t reach
 *   Citadel Agent", or, while Chrome's loopback permission is still to be asked, "Allow access
 *   to Citadel Agent" -- Chrome's own prompt is the dialog then, raised by the press.
 * - While the in-page agent works on a page that would use the installed one: "Allow access to
 *   Citadel Agent" (put away for the page with its ×), or, refused, "Citadel Agent blocked by
 *   Chrome", which opens the dialog's permission-denied state when pressed (also put away with its
 *   ×). Never the dialog unasked.
 */
import type { LoopbackAccess } from '@/lib/loopback-permission';
import type { AgentLossNotice } from '@/lib/reconnect/agent-restart';
import type { AgentMode } from '@/lib/mobile-onboarding/agent-mode';
import type { RecoveryState } from '@/lib/mobile-onboarding/installed-agent-recovery';

export type AgentPill = 'reconnecting' | 'updating' | 'connected' | 'down' | 'prompt' | 'prompt-working' | 'blocked' | null;

/** The dialog's "not reachable" title too (connection-states.ts): one sentence for one condition. */
export const NOT_REACHABLE_TITLE: string = 'Can’t reach Citadel Agent';
export const NOT_REACHABLE_SENTENCE: string = 'Open Citadel Agent on this computer, then try again.';

/**
 * An agent on this computer turned this page away (mobile-onboarding/agent-refusal.ts). It may be
 * another user's, or this person's own that could not tell whose the page is: neither is claimed.
 */
export const REFUSED_TITLE: string = 'This Citadel Agent isn’t available to you';
export const REFUSED_SENTENCE: string = 'It couldn’t confirm that this page is yours, so it didn’t connect. If another user of this computer started it, ask them to quit Citadel Agent, then open yours. If you started it, restart it.';

/** What "down" is called: the pill, and the first screen's card in its place. */
export const downTitle = (recovery: RecoveryState): string => (recovery === 'refused' ? REFUSED_TITLE : NOT_REACHABLE_TITLE);

/** The pill's words, as approved. Here rather than with the dialog's states: the pill is on every page. */
export const AGENT_PILL_COPY = {
  reconnecting: 'Reconnecting…',
  updating: 'Updating Citadel Agent…',
  connected: 'Connected',
  down: NOT_REACHABLE_TITLE,
  /** While Chrome's loopback permission reads `prompt`: the press is what has Chrome ask (owner-approved 2026-12-14). */
  prompt: 'Allow access to Citadel Agent',
  /** The same words while the in-page agent works; this one can be put away. */
  'prompt-working': 'Allow access to Citadel Agent',
  /** Chrome refused, while the in-page agent works: pressed, the dialog's permission-denied state. */
  blocked: 'Citadel Agent blocked by Chrome',
  /** The × on the working prompt and blocked pills. */
  dismissLabel: 'Hide until the page is reloaded',
} as const satisfies Record<Exclude<AgentPill, null> | 'dismissLabel', string>;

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
  /** The working prompt pill's × was pressed on this page (pill-requests.ts). */
  promptDismissed: boolean;
  /** The blocked pill's × was pressed on this page: a deliberate refusal does not nag. */
  blockedDismissed: boolean;
  /**
   * A known installed agent did not answer and the page waits on the person (installed-agent-recovery.ts
   * `needed`). With Chrome still to ask, its Allow is then the only way on, so it is shown at once,
   * mid-update too: the permission step comes before any probe (owner, 2026-12-17).
   */
  waitingOnPerson: boolean;
}

export function agentPill({ notice, healthy, loopback, askable, promptDismissed, blockedDismissed, waitingOnPerson }: AgentPillInputs): AgentPill {
  const down: AgentPill = loopback === 'prompt' ? 'prompt' : 'down';
  const allowFirst: boolean = waitingOnPerson && loopback === 'prompt';
  switch (notice.kind) {
    case 'quiet':
      return allowFirst ? 'prompt' : null;
    case 'pill':
      if (allowFirst) return 'prompt';
      return notice.updating ? 'updating' : 'reconnecting';
    case 'connected':
      return 'connected';
    case 'escalated':
      return down;
    case 'none':
      if (!healthy) return down;
      if (!askable) return null;
      if (loopback === 'denied') return blockedDismissed ? null : 'blocked';
      return loopback === 'prompt' && !promptDismissed ? 'prompt-working' : null;
  }
}
