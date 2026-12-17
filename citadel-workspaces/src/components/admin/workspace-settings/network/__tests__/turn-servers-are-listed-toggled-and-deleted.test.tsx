/**
 * The workspace's TURN servers and Citadel's relays as an admin sees them: rows as the server sent
 * them, a switch that shows the server's answer and keeps the stored credentials, a delete that
 * asks first, an empty state, a failed read with a way back, and Citadel's relays read-only.
 *
 * Doubled: only the port (src/test/turn-servers-fake.ts), the workspace server's boundary.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { fakeTurnServers, OFFICE_TURN, type FakeTurnServers } from '@/test/turn-servers-fake';
import { showNetwork as show } from './network-test-kit';

afterEach(cleanup);

describe('Settings → Network', () => {
  it('lists a server with its URLs and choices, and never a credential', async () => {
    show(fakeTurnServers([OFFICE_TURN]));
    const row: HTMLElement = await screen.findByTestId('network-turn-row');
    expect(within(row).getByText('turns:turn.example.org:5349?transport=tcp').tagName).toBe('CODE');
    expect(row.textContent).toContain('Shared secret (REST) · 1 h credentials');
    expect(row.textContent).toContain('Credentials stored');
    expect(row.textContent).toContain('Before Citadel relays');
    expect(within(row).getByTestId('network-turn-status').textContent).toBe('Enabled');
  });

  it('switches a server off only as the server answers, sending no credentials', async () => {
    const api: FakeTurnServers = fakeTurnServers([OFFICE_TURN]);
    show(api);
    const toggle: HTMLElement = await screen.findByRole('switch', { name: 'Enable Office TURN' });
    expect(toggle.getAttribute('aria-checked')).toBe('true');
    fireEvent.click(toggle);
    await waitFor(() => expect(screen.getByRole('switch', { name: 'Enable Office TURN' }).getAttribute('aria-checked')).toBe('false'));
    expect(screen.getByTestId('network-turn-status').textContent).toBe('Disabled');
    expect(api.updated).toEqual([{ id: 'office', draft: expect.objectContaining({ enabled: false, credentials: null, credential_lifetime_secs: 3600 }) }]);
  });

  it('keeps a server switched on when the server refuses to switch it off', async () => {
    const api: FakeTurnServers = fakeTurnServers([OFFICE_TURN]);
    api.refuseNext.update = 'Permission denied: managing TURN servers needs ManageNetwork';
    show(api);
    fireEvent.click(await screen.findByRole('switch', { name: 'Enable Office TURN' }));
    await waitFor(() => expect(screen.getByRole('switch', { name: 'Enable Office TURN' }).hasAttribute('disabled')).toBe(false));
    expect(screen.getByRole('switch', { name: 'Enable Office TURN' }).getAttribute('aria-checked')).toBe('true');
  });

  it('says when the list could not be read, never an empty list, and reads it again on Try again', async () => {
    const api: FakeTurnServers = fakeTurnServers([OFFICE_TURN]);
    api.refuseNext.list = 'Permission denied: managing TURN servers needs ManageNetwork';
    show(api);
    const notice: HTMLElement = await screen.findByTestId('recovery-list.load-failed');
    expect(notice.textContent).toContain('needs ManageNetwork');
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
    fireEvent.click(screen.getByRole('button', { name: 'Delete Office TURN' }));
    fireEvent.click(screen.getByTestId('network-turn-confirm-delete'));
    expect((await screen.findByTestId('network-turn-empty')).textContent).toContain('No TURN servers yet');
    expect(screen.queryByTestId('network-turn-row')).toBeNull();
  });

  it('asks nothing until this tab knows its session, and says so', () => {
    show(null);
    expect(screen.getByTestId('network-turn-waiting').textContent).toContain("Reading this tab's session");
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
