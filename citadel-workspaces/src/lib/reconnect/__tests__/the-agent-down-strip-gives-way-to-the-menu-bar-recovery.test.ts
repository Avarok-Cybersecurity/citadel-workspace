/**
 * The top strip and the menu-bar recovery state never say the same thing at once: while the
 * recovery state is up (it names the fix), the strip stays down.
 *
 * Negative control: dropping the `installedAgentRecovery !== 'needed'` term turns the first test red.
 */
import { describe, expect, it } from 'vitest';
import { agentDownBannerShown, type AgentDownConditions } from '../agent-down-banner';

const down: AgentDownConditions = { online: true, healthy: false, agentRequired: true, browserStoreUnread: false, installedAgentRecovery: 'none' };

describe('the agent-down strip', () => {
  it('gives way while the menu-bar recovery state is up', () => {
    expect(agentDownBannerShown({ ...down, installedAgentRecovery: 'needed' })).toBe(false);
  });

  it('shows when the agent is down and nothing more specific speaks', () => {
    expect(agentDownBannerShown(down)).toBe(true);
  });

  it('stays down when the agent is healthy, the device offline, the page needs no agent, or the browser store waits', () => {
    expect(agentDownBannerShown({ ...down, healthy: true })).toBe(false);
    expect(agentDownBannerShown({ ...down, online: false })).toBe(false);
    expect(agentDownBannerShown({ ...down, agentRequired: false })).toBe(false);
    expect(agentDownBannerShown({ ...down, browserStoreUnread: true })).toBe(false);
  });
});
