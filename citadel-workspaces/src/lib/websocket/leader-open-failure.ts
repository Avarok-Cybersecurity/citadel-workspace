/**
 * How a failed open of the leader's socket is logged. An agent restarting for an update this page
 * started is expected to be away (AgentRestartingError): that is a debug line, not an error in the
 * console. Everything else is still an error.
 */
import { AgentRestartingError } from '../mobile-onboarding/installed-agent-recovery';

export interface FailureLog {
  error: (message: string, detail: unknown) => void;
  debug: (context: string, message: string) => void;
}

export function logLeaderOpenFailure(error: unknown, log: FailureLog): void {
  if (error instanceof AgentRestartingError) {
    log.debug('WebSocketInit', 'the agent is restarting for an update; retrying until it is back');
    return;
  }
  log.error('Error initializing WorkspaceClient:', error);
}
