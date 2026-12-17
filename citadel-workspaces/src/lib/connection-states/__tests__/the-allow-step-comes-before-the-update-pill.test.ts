/**
 * The permission step comes before any probe (owner, 2026-12-17). When a known agent did not answer
 * because Chrome has still to ask (the page waits on the person), "Allow access to Citadel Agent"
 * shows at once, mid-update too, not after the update pill's whole grace. Otherwise the loss's own
 * words are unchanged.
 */
import { describe, it, expect } from 'vitest';
import { agentPill, type AgentPillInputs } from '../agent-pill';
import type { AgentLossNotice } from '@/lib/reconnect/agent-restart';
import type { LoopbackAccess } from '@/lib/loopback-permission';

function pillFor(notice: AgentLossNotice, loopback: LoopbackAccess, waitingOnPerson: boolean): ReturnType<typeof agentPill> {
  const inputs: AgentPillInputs = { notice, healthy: false, loopback, askable: true, promptDismissed: false, blockedDismissed: false, waitingOnPerson };
  return agentPill(inputs);
}

describe('the Allow step during a loss', () => {
  it.each<AgentLossNotice>([{ kind: 'pill', updating: true }, { kind: 'pill', updating: false }, { kind: 'quiet', updating: true }])(
    'shows at once when Chrome has still to ask and the page waits on the person (%o)',
    (notice: AgentLossNotice) => {
      expect(pillFor(notice, 'prompt', true)).toBe('prompt');
    },
  );

  it('leaves "Updating Citadel Agent…" while nobody needs to act', () => {
    expect(pillFor({ kind: 'pill', updating: true }, 'prompt', false)).toBe('updating');
    expect(pillFor({ kind: 'pill', updating: true }, 'granted', true)).toBe('updating');
  });
});
