/**
 * A page served from loopback reaches its agent through its own origin's /ws, so Chrome's
 * local-network permission plays no part in whether it does. Read as if it did, headless
 * Chromium's 'prompt' turned "Can't reach Citadel Agent" into "Choose Allow when Chrome asks"
 * on a dead agent (check-agent-down.mjs: no agent-down-banner).
 */
import { describe, expect, it } from 'vitest';
import { agentPill, type AgentPillInputs } from '@/lib/connection-states/agent-pill';
import { accessForPage } from '@/lib/loopback-permission';

const DEAD: Omit<AgentPillInputs, 'loopback'> = {
  notice: { kind: 'escalated' }, healthy: false, askable: false, promptDismissed: false, blockedDismissed: false, waitingOnPerson: false,
};

describe('the local-network permission on a page served from loopback', () => {
  it('says the agent is down rather than asking for a permission the page does not use', () => {
    expect(agentPill({ ...DEAD, loopback: accessForPage('localhost:5291', 'prompt') })).toBe('down');
    expect(agentPill({ ...DEAD, loopback: accessForPage('127.0.0.1:4173', 'denied') })).toBe('down');
  });

  it('still asks for it on a hosted page, where it decides whether the agent is reached', () => {
    expect(agentPill({ ...DEAD, loopback: accessForPage('acme.avarok.net', 'prompt') })).toBe('prompt');
    expect(accessForPage('acme.avarok.net', 'denied')).toBe('denied');
  });
});
