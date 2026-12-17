/**
 * The workspace's TURN servers and Citadel's relays as an admin sees them: rows as the server sent
 * them, a switch that shows the server's answer, a delete that asks first, an empty state, an honest
 * note when the server offers no TURN servers, and Citadel's relays read-only with no credential.
 *
 * Doubled: only the port (src/test/turn-servers-fake.ts), the workspace server's boundary.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NetworkSettings } from '../NetworkSettings';
import { fakeTurnServers, OFFICE_TURN, type FakeTurnServers } from '@/test/turn-servers-fake';
import type { CitadelRelayView } from '@/lib/turn-servers/citadel-relays';

afterEach(cleanup);

const RELAYS: CitadelRelayView[] = [
  { label: 'Avarok relay 1', region: 'EU-West', operator: 'citadel', priority: 0 },
  { label: 'Cloudflare TURN', region: null, operator: 'third_party', priority: 10 },
];
const NOW: number = 120_000;

function show(api: FakeTurnServers | null): void {
  render(<NetworkSettings relays={RELAYS} rtts={new Map([['Avarok relay 1', 31.4]])} api={api} nowMs={NOW} />);
}

describe('Settings → Network', () => {
  it('lists a server with its URLs, choices and last test, and never a credential', async () => {
    show(fakeTurnServers([OFFICE_TURN]));
    const row: HTMLElement = await screen.findByTestId('network-turn-row');
    expect(within(row).getByText('turns:turn.example.org:5349?transport=tcp').tagName).toBe('CODE');
    expect(row.textContent).toContain('Shared secret (REST)');
    expect(row.textContent).toContain('stored encrypted');
    expect(row.textContent).toContain('Before Citadel relays');
    expect(within(row).getByTestId('network-turn-status').textContent).toBe('Allocated in 38 ms · 2 min ago');
  });

  it('switches a server off only as the server answers', async () => {
    const api: FakeTurnServers = fakeTurnServers([OFFICE_TURN]);
    show(api);
    const toggle: HTMLElement = await screen.findByRole('switch', { name: 'Enable Office TURN' });
    expect(toggle.getAttribute('aria-checked')).toBe('true');
    fireEvent.click(toggle);
    await waitFor(() => expect(screen.getByRole('switch', { name: 'Enable Office TURN' }).getAttribute('aria-checked')).toBe('false'));
    expect(screen.getByTestId('network-turn-status').textContent).toBe('Disabled');
  });

  it('keeps a server switched on when the server refuses to switch it off', async () => {
    const api: FakeTurnServers = fakeTurnServers([OFFICE_TURN]);
    api.refuseNext.setEnabled = 'refused';
    show(api);
    fireEvent.click(await screen.findByRole('switch', { name: 'Enable Office TURN' }));
    await waitFor(() => expect(screen.getByRole('switch', { name: 'Enable Office TURN' }).hasAttribute('disabled')).toBe(false));
    expect(screen.getByRole('switch', { name: 'Enable Office TURN' }).getAttribute('aria-checked')).toBe('true');
  });

  it('says when the list could not be read, never an empty list, and reads it again on Try again', async () => {
    const api: FakeTurnServers = fakeTurnServers([OFFICE_TURN]);
    api.refuseNext.list = 'The workspace server did not answer.';
    show(api);
    const notice: HTMLElement = await screen.findByTestId('recovery-list.load-failed');
    expect(notice.textContent).toContain('The workspace server did not answer.');
    expect(screen.queryByTestId('network-turn-empty')).toBeNull();
    fireEvent.click(within(notice).getByTestId('recovery-control-retry'));
    expect(await screen.findByTestId('network-turn-row')).toBeTruthy();
    expect(screen.queryByTestId('recovery-list.load-failed')).toBeNull();
  });

  it('asks before deleting, can be cancelled, and empties to the empty state', async () => {
    show(fakeTurnServers([OFFICE_TURN]));
    fireEvent.click(await screen.findByRole('button', { name: 'Delete Office TURN' }));
    expect(screen.getByTestId('network-turn-confirm').textContent).toContain('Delete Office TURN? Members fall back to Citadel relays.');
    fireEvent.click(within(screen.getByTestId('network-turn-confirm')).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByTestId('network-turn-confirm')).toBeNull();
    expect(screen.getByTestId('network-turn-row')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Delete Office TURN' }));
    fireEvent.click(screen.getByTestId('network-turn-confirm-delete'));
    expect((await screen.findByTestId('network-turn-empty')).textContent).toContain('No TURN servers yet');
    expect(screen.queryByTestId('network-turn-row')).toBeNull();
  });

  it('offers no form where the server has no TURN servers to offer, and says so', () => {
    show(null);
    expect(screen.getByTestId('network-turn-unavailable').textContent).toContain("doesn't offer custom TURN servers yet");
    expect(screen.queryByTestId('network-turn-add')).toBeNull();
  });

  it("shows Citadel's relays read-only, with this device's round trip where it was measured", () => {
    show(null);
    const relays: HTMLElement = screen.getByTestId('network-citadel-relays');
    const rows: HTMLElement[] = within(relays).getAllByTestId('network-citadel-relay');
    expect(rows.map((r: HTMLElement): string => within(r).getByTestId('network-relay-health').textContent ?? '')).toEqual(['Healthy · 31 ms', 'Not measured yet']);
    expect(rows[0].textContent).toContain('EU-West · Transformer VPS');
    expect(within(relays).queryAllByRole('button')).toHaveLength(0);
    expect(within(relays).queryAllByRole('switch')).toHaveLength(0);
    expect(screen.getByTestId('network-admins-only').textContent).toBe('Admins only');
  });
});
