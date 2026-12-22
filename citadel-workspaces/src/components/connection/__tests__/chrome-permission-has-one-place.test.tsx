/**
 * Chrome's local-network permission is said in one place each way, and while the in-page agent
 * works neither blocks the page (coordinator, 2026-12-13): "prompt" is a pill that asks from the
 * person's press and can be put away for the page; "denied" is a quiet pill whose press asks for
 * the dialog's permission-denied state. The floating explainer that used to say both is gone.
 *
 * No mocks but the browser's Permissions API, which jsdom lacks, stood in for as Chrome 153 answers
 * for `loopback-network`; the pill, its hook and the stores are real.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { act, fireEvent, render, screen, type RenderResult } from '@testing-library/react';
import { eventEmitter } from '@/lib/event-emitter';
import { AgentConnectionPill } from '../AgentConnectionPill';
import { resolveConnectionState, type ProblemSignals } from '@/lib/connection-states/connection-states';
import { agentLossNotice } from '@/lib/reconnect/agent-restart';
import { agentMode } from '@/lib/mobile-onboarding/agent-mode';
import { installedAgentRecovery } from '@/lib/mobile-onboarding/installed-agent-recovery';
import { blockedPillDismissed, permissionDialogRequested, promptPillDismissed } from '@/lib/connection-states/pill-requests';

const chrome = (state: PermissionState): Navigator => ({
  platform: 'MacIntel', userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', maxTouchPoints: 0,
  permissions: { query: async (): Promise<PermissionStatus> => Object.assign(new EventTarget(), { state }) as unknown as PermissionStatus },
}) as unknown as Navigator;

/** A hosted page, the only kind the permission governs (accessForPage). */
const HOSTED: string = 'acme.avarok.net';

describe('Chrome’s local-network permission', () => {
  beforeEach(() => {
    act(() => { eventEmitter.emit('service-health', { isHealthy: true, lastCheck: Date.now() }); });
    agentLossNotice.set({ kind: 'none' });
    agentMode.set('worker');
    installedAgentRecovery.set('none');
    permissionDialogRequested.set(false);
    promptPillDismissed.set(false);
    blockedPillDismissed.set(false);
  });

  it('put away with its ×, the blocked pill stays away for the page, without asking for the dialog', async () => {
    const first: RenderResult = render(<AgentConnectionPill navigatorRef={chrome('denied')} pageHost={HOSTED} />);
    fireEvent.click(await screen.findByTestId('agent-blocked-dismiss'));
    expect(screen.queryByTestId('agent-blocked-pill')).toBeNull();
    expect(permissionDialogRequested.get()).toBe(false);
    first.unmount();
    render(<AgentConnectionPill navigatorRef={chrome('denied')} pageHost={HOSTED} />);
    await act(async () => { await Promise.resolve(); });
    expect(screen.queryByTestId('agent-blocked-pill')).toBeNull();
  });

  it('still to be asked, on a working page in the in-page agent: the pill, which asks when pressed', async () => {
    render(<AgentConnectionPill navigatorRef={chrome('prompt')} pageHost={HOSTED} />);
    const pill: HTMLElement = await screen.findByTestId('agent-prompt-pill');
    expect(pill).toHaveTextContent('Allow access to Citadel Agent');
    expect(screen.getByRole('button', { name: 'Allow access to Citadel Agent' })).toBeInTheDocument();
    expect(screen.queryByTestId('connection-retry-modal')).toBeNull();
    expect(screen.queryByTestId('loopback-permission-notice')).toBeNull();
  });

  it('put away with its ×, the working prompt pill stays away for the page', async () => {
    const first: RenderResult = render(<AgentConnectionPill navigatorRef={chrome('prompt')} pageHost={HOSTED} />);
    fireEvent.click(await screen.findByTestId('agent-prompt-dismiss'));
    expect(screen.queryByTestId('agent-prompt-pill')).toBeNull();
    first.unmount();
    render(<AgentConnectionPill navigatorRef={chrome('prompt')} pageHost={HOSTED} />);
    await act(async () => { await Promise.resolve(); });
    expect(screen.queryByTestId('agent-prompt-pill')).toBeNull();
  });

  it('on a page served from loopback, which reaches its agent through its own origin, a dead agent is said as one', async () => {
    render(<AgentConnectionPill navigatorRef={chrome('prompt')} pageHost="localhost:5291" />);
    await act(async () => { await Promise.resolve(); });
    act(() => { eventEmitter.emit('service-health', { isHealthy: false, lastCheck: Date.now() }); });
    expect(await screen.findByTestId('agent-down-banner')).toBeInTheDocument();
    expect(screen.queryByTestId('agent-prompt-pill')).toBeNull();
  });

  it('says nothing where the page already uses the installed agent', async () => {
    agentMode.set('loopback');
    render(<AgentConnectionPill navigatorRef={chrome('prompt')} pageHost={HOSTED} />);
    await act(async () => { await Promise.resolve(); });
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('refused while the in-page agent works: a quiet pill, whose press asks for the permission-denied state', async () => {
    render(<AgentConnectionPill navigatorRef={chrome('denied')} pageHost={HOSTED} />);
    const pill: HTMLElement = await screen.findByTestId('agent-blocked-pill');
    expect(pill).toHaveTextContent('Citadel Agent blocked by Chrome');
    expect(permissionDialogRequested.get()).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Citadel Agent blocked by Chrome' }));
    expect(permissionDialogRequested.get()).toBe(true);
    const signals: ProblemSignals = { transport: 'worker', loopback: 'denied', seen: 'seen', installer: 'mac', outdated: null, recovery: 'none', failure: null, browserKex: 'unknown' };
    expect(resolveConnectionState(signals).kind).toBe('permission-denied');
  });
});
