/**
 * Mid-update, a page whose installed agent did not answer because Chrome has still to ask (it waits
 * on the person) shows "Allow access to Citadel Agent" at once, not "Updating Citadel Agent…" for
 * the update's whole grace (agent-pill.ts `waitingOnPerson`). The pill reads that from the
 * recovery store itself.
 *
 * Mocked: the browser's Permissions API, which jsdom lacks, as allow-access-leaves-once-granted
 * does. The pill, its hooks and the stores are real.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import { eventEmitter } from '@/lib/event-emitter';
import { AgentConnectionPill } from '../AgentConnectionPill';
import { agentLossNotice } from '@/lib/reconnect/agent-restart';
import { agentMode } from '@/lib/mobile-onboarding/agent-mode';
import { installedAgentRecovery, type RecoveryState } from '@/lib/mobile-onboarding/installed-agent-recovery';
import { ASK_START, loopbackAsk } from '@/lib/loopback-ask/loopback-ask';

/** A computer's Chrome whose `loopback-network` reads `prompt`. */
const promptingChrome: Navigator = {
  platform: 'MacIntel', userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', maxTouchPoints: 0,
  permissions: { query: async (): Promise<PermissionStatus> => Object.assign(new EventTarget(), { state: 'prompt' }) as unknown as PermissionStatus },
} as unknown as Navigator;

async function pillMidUpdate(recovery: RecoveryState): Promise<string | null> {
  installedAgentRecovery.set(recovery);
  render(<AgentConnectionPill navigatorRef={promptingChrome} pageHost="acme.avarok.net" />);
  await act(async (): Promise<void> => { await vi.advanceTimersByTimeAsync(0); });
  return screen.queryByRole('status')?.getAttribute('data-testid') ?? null;
}

describe('the pill mid-update with Chrome still to ask', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    act(() => { eventEmitter.emit('service-health', { isHealthy: true, lastCheck: Date.now() }); });
    agentMode.set('loopback');
    loopbackAsk.set(ASK_START);
    agentLossNotice.set({ kind: 'pill', updating: true });
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    agentLossNotice.set({ kind: 'none' });
    installedAgentRecovery.set('none');
  });

  it('asks for Allow at once when the page waits on the person', async () => {
    expect(await pillMidUpdate('needed')).toBe('agent-prompt-pill');
  });

  it('says it is updating while nobody needs to act', async () => {
    expect(await pillMidUpdate('none')).toBe('agent-restarting-banner');
  });
});
