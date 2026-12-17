/**
 * A saved server's credentials, as an admin meets them: a static pair a removed member may still
 * hold asks to be rotated, a server whose credentials could not be kept asks for them again, and
 * new ones go in as an Update with the server's other fields unchanged; nothing typed stays in the
 * form and nothing stored is ever shown.
 *
 * Doubled: only the port (src/test/turn-servers-fake.ts), the workspace server's boundary.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { BRANCH_TURN, fakeTurnServers, OFFICE_TURN, type FakeTurnServers } from '@/test/turn-servers-fake';
import { showNetwork as show } from './network-test-kit';

afterEach(cleanup);

const type = (id: string, value: string): void => { fireEvent.change(document.getElementById(id) as HTMLElement, { target: { value } }); };

describe("a saved server's credentials", () => {
  it('asks for a rotated static pair, and saves it as an Update that keeps every other field', async () => {
    const api: FakeTurnServers = fakeTurnServers([BRANCH_TURN]);
    show(api);
    const notice: HTMLElement = await screen.findByTestId('network-turn-credentials-notice');
    expect(notice.textContent).toContain('A member with these credentials was removed. Rotate the password');
    expect(screen.getByTestId('network-turn-status').textContent).toBe('Rotate credentials');
    fireEvent.click(within(notice).getByRole('button', { name: 'Enter new credentials' }));
    const form: HTMLElement = screen.getByTestId('turn-new-credentials');
    expect((document.getElementById('turn-username') as HTMLInputElement).value).toBe('');
    type('turn-username', 'branch-2');
    type('turn-password', 'rotated-password');
    fireEvent.click(within(form).getByTestId('turn-new-credentials-save'));
    await waitFor(() => expect(screen.queryByTestId('turn-new-credentials')).toBeNull());
    expect(api.updated).toEqual([{ id: 'branch', draft: {
      label: 'Branch office', urls: BRANCH_TURN.urls, region: null, country: null, priority: 'AfterCitadel', enabled: true,
      credential_lifetime_secs: null, credentials: { Static: { username: 'branch-2', password: 'rotated-password' } },
    } }]);
    expect(screen.queryByTestId('network-turn-credentials-notice')).toBeNull();
    expect(screen.getByTestId('network-turn-status').textContent).toBe('Enabled');
    expect(document.body.textContent).not.toContain('rotated-password');
  });

  it('asks again for credentials the server could not keep, and empties them when it refuses', async () => {
    const api: FakeTurnServers = fakeTurnServers([{ ...OFFICE_TURN, has_credentials: false }]);
    api.refuseNext.update = { refusal: 'Invalid', reason: 'shared secret: 16 to 512 characters' };
    show(api);
    expect((await screen.findByTestId('network-turn-credentials-notice')).textContent).toContain("Members can't use it until you enter them again.");
    expect(screen.getByTestId('network-turn-row').textContent).not.toContain('Credentials stored');
    fireEvent.click(screen.getByRole('button', { name: 'New credentials for Office TURN' }));
    type('turn-secret', 'a-long-shared-secret');
    fireEvent.click(screen.getByTestId('turn-new-credentials-save'));
    expect((await screen.findByTestId('recovery-turn-server.save-refused')).textContent).toContain('Shared secret: 16 to 512 characters.');
    expect((document.getElementById('turn-secret') as HTMLInputElement).value).toBe('');
  });
});
