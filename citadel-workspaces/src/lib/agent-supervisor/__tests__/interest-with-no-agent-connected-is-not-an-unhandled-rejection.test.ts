/**
 * Interest is fired and forgotten (`void declareInterest(...)`), so it must not reject. With no
 * agent connected the question "does the agent supervise?" now fails after a bound rather than
 * hanging (agent-not-connected.ts); asked outside the try, that failure became an unhandled
 * rejection on every renewal. Real: the capability module and declareInterest.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { declareInterest } from '../interest';
import { forgetCapabilities, registerCapabilityRoute } from '@/lib/agent-conversations/capabilities';
import { LEADER_DECLARATION_WAIT_MS } from '@/lib/agent-conversations/agent-not-connected';

beforeEach((): void => {
  vi.useFakeTimers();
  registerCapabilityRoute({ isLeader: () => true, askLeader: async () => { throw new Error('the leader does not ask itself'); } });
  forgetCapabilities();
});
afterEach((): void => { vi.useRealTimers(); });

describe('declaring interest with no agent connected', () => {
  it('settles quietly, for the next renewal to try again', async () => {
    let outcome: 'pending' | 'resolved' | 'rejected' = 'pending';
    declareInterest(7n, 8n, 0).then((): void => { outcome = 'resolved'; }, (): void => { outcome = 'rejected'; });

    await vi.advanceTimersByTimeAsync(LEADER_DECLARATION_WAIT_MS);

    expect(outcome).toBe('resolved');
  });
});
