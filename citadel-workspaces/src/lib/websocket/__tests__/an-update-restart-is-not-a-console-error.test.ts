/**
 * A failed open while an update restarts the agent is expected, so it is not logged as an error
 * (the owner saw "[Error initializing WorkspaceClient:] InstalledAgentUnreachableError" in the
 * console during an update). Any other failure still is.
 */
import { describe, it, expect } from 'vitest';
import { logLeaderOpenFailure, type FailureLog } from '../leader-open-failure';
import { AgentRestartingError, InstalledAgentUnreachableError } from '../../mobile-onboarding/installed-agent-recovery';

function recorded(error: unknown): { errors: number; debugs: number } {
  const seen: { errors: number; debugs: number } = { errors: 0, debugs: 0 };
  const log: FailureLog = { error: (): void => { seen.errors += 1; }, debug: (): void => { seen.debugs += 1; } };
  logLeaderOpenFailure(error, log);
  return seen;
}

describe('a failed open of the leader socket', () => {
  it('is a debug line while an update restarts the agent', () => {
    expect(recorded(new AgentRestartingError())).toEqual({ errors: 0, debugs: 1 });
  });

  it.each<[string, unknown]>([
    ['an unreachable installed agent', new InstalledAgentUnreachableError('silent')],
    ['any other failure', new Error('the worker exited')],
  ])('is still an error for %s', (_: string, error: unknown) => {
    expect(recorded(error)).toEqual({ errors: 1, debugs: 0 });
  });
});
