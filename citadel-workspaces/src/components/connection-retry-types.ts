/**
 * Types and helpers for ConnectionRetryModal.
 */
import type { RecoveryState } from '@/lib/mobile-onboarding/installed-agent-recovery';

export interface ConnectionRetryModalProps {
  isOpen: boolean;
  onClose: () => void;
  errorMessage?: string;
  onRetry?: () => Promise<void>;
  maxRetries?: number;
  maxBackoffSeconds?: number; // Maximum backoff time in seconds (default: number = 5 minutes)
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
  readonly browserStoreUnread: boolean;
  readonly installedAgentRecovery: RecoveryState;
}

/**
 * Open only for a failure nothing else explains. Each other condition has its own notice, with
 * its own way out, and the dialog would cover it: the offline banner, the restart banner, the
 * unread-store notice, and the menu-bar recovery state (agent-problem-state.ts) for a known agent with a stale
 * certificate, where the dialog would offer a download of the agent the person already has.
 */
export function retryDialogOpen(c: RetryDialogConditions): boolean {
  return c.failed && c.online && c.agentRequired && !c.restarting && !c.browserStoreUnread && c.installedAgentRecovery !== 'needed';
}
