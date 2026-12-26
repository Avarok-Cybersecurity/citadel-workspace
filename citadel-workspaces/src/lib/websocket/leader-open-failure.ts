/**
 * How a failed open of the leader's socket is logged. An agent restarting for an update this page
 * started is expected to be away (AgentRestartingError), and a page whose Chrome permission is
 * still to be asked waits on the person's Allow, which the page shows: each is a debug line, not an
 * error in the console. Everything else is still an error, a permission Chrome refused included.
 */
import { AgentRestartingError, InstalledAgentUnreachableError } from '../mobile-onboarding/installed-agent-recovery';

export interface FailureLog {
  error: (message: string, detail: unknown) => void;
  debug: (context: string, message: string) => void;
}

export function logLeaderOpenFailure(error: unknown, log: FailureLog): void {
  if (error instanceof AgentRestartingError) {
    log.debug('WebSocketInit', 'the agent is restarting for an update; retrying until it is back');
    return;
  }
  if (error instanceof InstalledAgentUnreachableError && error.probe === 'permission-not-asked') {
    log.debug('WebSocketInit', 'waiting for the person to allow access in Chrome; nothing is dialled until then');
    return;
  }
  log.error('Error initializing WorkspaceClient:', error);
}
