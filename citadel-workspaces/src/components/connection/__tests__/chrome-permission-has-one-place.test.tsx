/**
 * Chrome's local-network permission is said in one place each way: "prompt" is the pill, which asks
 * from the person's press; "denied" is the dialog's permission-denied state. The floating explainer
 * that used to say both is gone.
 *
 * No mocks but the browser's Permissions API, which jsdom lacks, stood in for as Chrome 153 answers
 * for `loopback-network`; the pill, its hook and the stores are real.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import { eventEmitter } from '@/lib/event-emitter';
import { AgentConnectionPill } from '../AgentConnectionPill';
import { resolveConnectionState, type ProblemSignals } from '@/lib/connection-states/connection-states';
import { agentLossNotice } from '@/lib/reconnect/agent-restart';
import { agentMode } from '@/lib/mobile-onboarding/agent-mode';
import { installedAgentRecovery } from '@/lib/mobile-onboarding/installed-agent-recovery';

const chrome = (state: PermissionState): Navigator => ({
  platform: 'MacIntel', userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', maxTouchPoints: 0,
  permissions: { query: async (): Promise<PermissionStatus> => Object.assign(new EventTarget(), { state }) as unknown as PermissionStatus },
}) as unknown as Navigator;

describe('Chrome’s local-network permission', () => {
  beforeEach(() => {
    act(() => { eventEmitter.emit('service-health', { isHealthy: true, lastCheck: Date.now() }); });
    agentLossNotice.set({ kind: 'none' });
    agentMode.set('worker');
    installedAgentRecovery.set('none');
  });

  it('still to be asked, on a working page in the in-page agent: the pill, which asks when pressed', async () => {
    render(<AgentConnectionPill navigatorRef={chrome('prompt')} />);
    const pill: HTMLElement = await screen.findByTestId('agent-prompt-pill');
    expect(pill).toHaveTextContent('Choose Allow when Chrome asks');
    expect(screen.getByRole('button', { name: 'Choose Allow when Chrome asks' })).toBeInTheDocument();
    expect(screen.queryByTestId('connection-retry-modal')).toBeNull();
    expect(screen.queryByTestId('loopback-permission-notice')).toBeNull();
  });

  it('says nothing where the page already uses the installed agent', async () => {
    agentMode.set('loopback');
    render(<AgentConnectionPill navigatorRef={chrome('prompt')} />);
    await act(async () => { await Promise.resolve(); });
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('refused: no pill; the dialog’s permission-denied state, ahead of the in-page agent’s', async () => {
    render(<AgentConnectionPill navigatorRef={chrome('denied')} />);
    await act(async () => { await Promise.resolve(); });
    expect(screen.queryByRole('status')).toBeNull();
    const signals: ProblemSignals = { transport: 'worker', loopback: 'denied', seen: 'seen', installer: 'mac', outdated: null, recovery: 'none', failure: null };
    expect(resolveConnectionState(signals).kind).toBe('permission-denied');
  });
});
