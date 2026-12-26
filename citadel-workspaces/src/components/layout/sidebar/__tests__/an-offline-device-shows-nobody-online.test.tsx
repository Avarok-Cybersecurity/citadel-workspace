/**
 * With this device's own network gone, no contact may be shown as online: a chat header read
 * "Online · Relayed" for the whole of a 45 s cut (live audit, 2026-12-26).
 */
import { act, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MemberAvatar } from '@/components/shared/MemberAvatar';
import { statusLineOf } from '@/lib/chat-header/status-display';
import { shownPresence } from '@/lib/presence';
import { PeerPresenceDot, presenceWords, type PeerPresence } from '../PeerPresenceDot';

let online: boolean = true;
vi.spyOn(navigator, 'onLine', 'get').mockImplementation((): boolean => online);

function network(up: boolean): void {
  act((): void => { online = up; window.dispatchEvent(new Event(up ? 'online' : 'offline')); });
}

const CONNECTED: PeerPresence = { isOnline: true, isConnected: true, connectionPath: null, paused: false };

afterEach((): void => { online = true; });

describe('while this device is offline', () => {
  it('the contact dot stops saying Connected, and says it again once the network is back', () => {
    render(<PeerPresenceDot {...CONNECTED} announce />);
    const dot: HTMLElement = screen.getByTestId('peer-presence-dot');
    expect(dot).toHaveClass('bg-success');
    network(false);
    expect(dot).not.toHaveClass('bg-success');
    expect(screen.queryByText(/Connected|Online/)).toBeNull();
    network(true);
    expect(dot).toHaveClass('bg-success');
  });

  it('a row label carries no presence either, but keeps the reader’s own pause', () => {
    network(false);
    expect(presenceWords(CONNECTED)).toBe('Presence not known yet');
    expect(presenceWords({ ...CONNECTED, paused: true })).toBe(presenceWords({ ...CONNECTED, paused: true, isOnline: null }));
  });

  it('a member avatar drops its online dot', () => {
    render(<MemberAvatar username="bea" name="Bea" online />);
    expect(screen.getByTestId('member-presence-bea')).toBeInTheDocument();
    network(false);
    expect(screen.queryByTestId('member-presence-bea')).toBeNull();
  });

  it('the registry answers "not known" rather than its last answer', () => {
    expect(shownPresence('bea', 7n, true)).toBe(true);
    network(false);
    expect(shownPresence('bea', 7n, true)).toBeNull();
  });

  it('the chat header says whose link is down', () => {
    const facts: Parameters<typeof statusLineOf>[0] = { paused: false, deviceOnline: false, presence: null, connected: true, registered: true };
    expect(statusLineOf(facts)?.text).toBe('You’re offline');
    expect(statusLineOf({ ...facts, deviceOnline: true })?.text).toBe('Online');
  });
});
