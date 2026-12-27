/**
 * Citadel relays, when the session's lookup gave none: the card says why, in the workspace's own
 * words. Found live on production: the card said only "offers no relays right now", and a plan
 * whose included relay was used up, a lookup that timed out and a workspace with no relay
 * configured all read the same.
 *
 * Nothing doubled: the card is pure, and the reason comes from whyNoRelays, as the Network path
 * dialog words it.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { whyNoRelays } from '@/lib/network-path/relay-availability';
import { CitadelRelaysCard } from '../CitadelRelaysCard';
import { RELAYS } from './network-test-kit';

afterEach(cleanup);

const NOW_MS: number = 1_766_500_000_000;
const NO_RTTS: ReadonlyMap<string, number> = new Map();

function card(): HTMLElement {
  return screen.getByTestId('network-citadel-relays');
}

describe('Settings → Network: no Citadel relays', () => {
  it('a plan whose included relay is used up says so, not that none is configured', () => {
    const why: string | null = whyNoRelays({ kind: 'not_configured', reason: "this workspace's plan has used its included relay", atMs: NOW_MS - 120_000 }, NOW_MS);
    render(<CitadelRelaysCard openerOf={(): null => null} relays={[]} rtts={NO_RTTS} whyNone={why} />);
    expect(screen.getByTestId('network-citadel-relays-why').textContent)
      .toBe("Why: the workspace offers none (this workspace's plan has used its included relay, 2 min ago).");
    expect(card().textContent).not.toContain('none configured');
  });

  it('a lookup that timed out is said as one, not as a workspace without relays', () => {
    const why: string | null = whyNoRelays({ kind: 'unreachable', cause: 'timed_out', reason: 'request failed', atMs: NOW_MS - 5_000 }, NOW_MS);
    render(<CitadelRelaysCard openerOf={(): null => null} relays={[]} rtts={NO_RTTS} whyNone={why} />);
    expect(screen.getByTestId('network-citadel-relays-why').textContent).toBe('Why: relay list could not be fetched (timed out 5 s ago).');
  });

  it('no lookup recorded: the empty sentence alone, with no invented reason', () => {
    render(<CitadelRelaysCard openerOf={(): null => null} relays={[]} rtts={NO_RTTS} whyNone={null} />);
    expect(card().textContent).toContain("This workspace's server offers no relays right now.");
    expect(screen.queryByTestId('network-citadel-relays-why')).toBeNull();
  });

  it('relays listed: no reason drawn, whatever the last lookup said', () => {
    render(<CitadelRelaysCard openerOf={(): null => null} relays={RELAYS} rtts={NO_RTTS} whyNone="the workspace offers none (stale, 1 h ago)" />);
    expect(screen.getAllByTestId('network-citadel-relay')).toHaveLength(2);
    expect(screen.queryByTestId('network-citadel-relays-why')).toBeNull();
  });
});
