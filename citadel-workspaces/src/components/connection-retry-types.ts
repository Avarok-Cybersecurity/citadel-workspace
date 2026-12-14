/**
 * Types and helpers for ConnectionRetryModal.
 */
import type { RecoveryState } from '@/lib/mobile-onboarding/installed-agent-recovery';
import type { LoopbackAccess } from '@/lib/loopback-permission';

export interface ConnectionRetryModalProps {
  isOpen: boolean;
  onClose: () => void;
  errorMessage?: string;
  onRetry?: () => Promise<void>;
  maxRetries?: number;
  maxBackoffSeconds?: number; // Maximum backoff time in seconds (default: number = 5 minutes)
  /** The navigator to read the platform and permissions from. Tests pass one; the app passes `navigator`. */
  navigatorRef: Navigator;
}

/**
 * Calculate retry delay based on attempt number (exponential backoff).
 * Starts at 2s, then 4s, 8s, 16s, 32s, 64s, 128s, 256s (capped at maxBackoffSeconds)
 */
export function getRetryDelay(attempt: number, maxBackoffSeconds: number): number {
  const baseDelay: number = 2000; // Start with 2 seconds
  return Math.min(baseDelay * Math.pow(2, attempt - 1), maxBackoffSeconds * 1000);
}

/** What decides whether the retry dialog is shown (WorkspaceApp reads each from its own store). */
export interface RetryDialogConditions {
  /** A connection attempt failed and the dialog has not been dismissed. */
  readonly failed: boolean;
  readonly online: boolean;
  readonly agentRequired: boolean;
  readonly restarting: boolean;
  /** The first screen's card is still waiting for an agent, within the agent grace (lib/first-screen/card-voice.ts). */
  readonly firstScreenWaiting: boolean;
  readonly browserStoreUnread: boolean;
  readonly installedAgentRecovery: RecoveryState;
  readonly loopback: LoopbackAccess;
}

/**
 * Open only for a failure nothing else explains. Each other condition has its own notice, with
 * its own way out, and the dialog would cover it: the offline banner, the restart pill, the first
 * screen's card in its wait, the unread-store notice, and, for a known agent the page could not reach while Chrome has still to
 * ask about local-network access, the pill that says to choose Allow (its press raises the prompt).
 * A known agent past that point is the dialog's own menu-bar-recovery state.
 */
export function retryDialogOpen(c: RetryDialogConditions): boolean {
  const pillSpeaks: boolean = c.installedAgentRecovery === 'needed' && c.loopback === 'prompt';
  return c.failed && c.online && c.agentRequired && !c.restarting && !c.firstScreenWaiting && !c.browserStoreUnread && !pillSpeaks;
}

/** What decides whether the dialog opens, unasked, in its permission-denied state. */
export interface PermissionDialogConditions {
  readonly retryDialogOpen: boolean;
  readonly online: boolean;
  readonly agentRequired: boolean;
  readonly loopback: LoopbackAccess;
  /** The "blocked" pill was pressed (pill-requests.ts). */
  readonly requested: boolean;
}

/**
 * Chrome refused this site local-network access while the in-page agent works: the pill says so,
 * and only its press opens the dialog's permission-denied state -- never unasked. When no agent
 * works at all, the retry dialog opens by itself in that same state (it ranks first), and this
 * one never sits beside it.
 */
export function permissionDialogOpen(c: PermissionDialogConditions): boolean {
  return c.requested && !c.retryDialogOpen && c.online && c.agentRequired && c.loopback === 'denied';
}
