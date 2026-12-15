/**
 * `healthCheckService` polls every 10 seconds and emitted `service-health` to
 * ZERO listeners — so the app knew the local agent was unreachable and told
 * nobody. The user met it as scattered per-operation failures, or as silence.
 *
 * The agent runs on localhost, so it can be dead while the device is perfectly
 * online: `useOnlineStatus` cannot see this, and the offline banner — whose own
 * docstring says an installed PWA has no browser chrome to reveal a problem —
 * did not cover it. Since 2026-12-13 the pill under the header says it (AgentConnectionPill).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, act } from '@testing-library/react';
import { eventEmitter } from '@/lib/event-emitter';
import { BrowserStoreUnreadError, unreadBrowserStore } from '@/lib/mobile-onboarding/unread-browser-store';
import { firstScreenVoice } from '@/lib/first-screen/card-voice';
import { AgentConnectionPill } from '../AgentConnectionPill';

vi.mock('@/hooks/use-online-status', () => ({
  useOnlineStatus: (): { isOnline: boolean; justReconnected: boolean; } => ({ isOnline: true, justReconnected: false }),
}));

/** A browser without Chrome's local-network permission: nothing about it to ask. */
const NO_LOOPBACK: Navigator = { platform: 'MacIntel', userAgent: 'Mozilla/5.0 (Macintosh)', maxTouchPoints: 0, permissions: undefined } as unknown as Navigator;

const announceHealth = (isHealthy: boolean): void =>
  act(() => { eventEmitter.emit('service-health', { isHealthy, lastCheck: Date.now() }); });

describe('the agent-down banner', () => {
  beforeEach(() => { announceHealth(true); });

  it('shows nothing while the agent is reachable', () => {
    render(<AgentConnectionPill navigatorRef={NO_LOOPBACK} pageHost="acme.avarok.net" />);
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('announces an unreachable agent even though the device is online', () => {
    render(<AgentConnectionPill navigatorRef={NO_LOOPBACK} pageHost="acme.avarok.net" />);
    announceHealth(false);

    const banner: HTMLElement = screen.getByRole('status');
    expect(banner).toHaveTextContent(/agent/i);
    // Polite, not assertive: an ambient condition, not a response to an action.
    expect(banner).toHaveAttribute('aria-live', 'polite');
  });

  it('is not labelled as the reassuring banner', () => {
    render(<AgentConnectionPill navigatorRef={NO_LOOPBACK} pageHost="acme.avarok.net" />);
    announceHealth(false);

    // `agentDown` implies the device is online, so this state used to carry
    // data-testid="reconnected-banner" -- the green "back online" name on the
    // red "your agent is unreachable" state.
    expect(screen.getByTestId('agent-down-banner')).toBeInTheDocument();
    expect(screen.queryByTestId('reconnected-banner')).toBeNull();
  });

  it('clears itself when the agent comes back', () => {
    render(<AgentConnectionPill navigatorRef={NO_LOOPBACK} pageHost="acme.avarok.net" />);
    announceHealth(false);
    expect(screen.getByRole('status')).toBeInTheDocument();

    announceHealth(true);
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('leaves it to the notice that offers to go on with that very agent, which answered', () => {
    const ended = (error: unknown): void => act((): void => unreadBrowserStore.attemptEnded(error));
    render(<AgentConnectionPill navigatorRef={NO_LOOPBACK} pageHost="acme.avarok.net" />);
    announceHealth(false);
    expect(screen.getByTestId('agent-down-banner')).toBeInTheDocument();
    ended(new BrowserStoreUnreadError(new Error('no worker')));
    expect(screen.queryByTestId('agent-down-banner')).toBeNull();

    ended(new Error('the agent does not answer'));
    expect(screen.getByTestId('agent-down-banner')).toBeInTheDocument();
  });

  it('leaves it to the first screen\'s card while the card says it, and comes back after (owner design 2026-12-14)', () => {
    render(<AgentConnectionPill navigatorRef={NO_LOOPBACK} pageHost="acme.avarok.net" />);
    announceHealth(false);
    expect(screen.getByTestId('agent-down-banner')).toBeInTheDocument();
    for (const voice of ['waiting', 'down'] as const) {
      act((): void => firstScreenVoice.set(voice));
      expect(screen.queryByTestId('agent-down-banner')).toBeNull();
    }
    act((): void => firstScreenVoice.set('none'));
    expect(screen.getByTestId('agent-down-banner')).toBeInTheDocument();
  });

  it('starts optimistic, so a slow first poll does not flash a warning', () => {
    // The first poll can be a full interval away; opening with a red banner
    // that resolves itself trains people to ignore it.
    render(<AgentConnectionPill navigatorRef={NO_LOOPBACK} pageHost="acme.avarok.net" />);
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });
});
