/**
 * Add TURN server, as an admin uses it: Save stays off until every rule the server applies is met,
 * an error appears once its field is left (not while typing the first character), the credential
 * fields follow the kind chosen, every bound is the one the server served, a refusal is shown in
 * the server's words with a way back, and after a save or a refusal no password or secret is left
 * in the form.
 *
 * Doubled: only the port (src/test/turn-servers-fake.ts), the workspace server's boundary.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { TurnServersCard } from '../TurnServersCard';
import { fakeTurnServers, OFFICE_TURN, type FakeTurnServers } from '@/test/turn-servers-fake';
import type { WorkspaceTurnServer } from 'citadel-workspace-client-ts';

afterEach(cleanup);

const type = (id: string, value: string): void => { fireEvent.change(document.getElementById(id) as HTMLElement, { target: { value } }); };
const leave = (id: string): void => { fireEvent.blur(document.getElementById(id) as HTMLElement); };
const save = (): HTMLButtonElement => screen.getByTestId('turn-save') as HTMLButtonElement;

async function openForm(api: FakeTurnServers): Promise<void> {
  render(<TurnServersCard api={api} provided={[]} />);
  // The list answers first: until then no Add is drawn, and with no rows the empty state's is the one.
  await screen.findByTestId('network-turn-empty');
  fireEvent.click(screen.getByTestId('network-turn-add'));
}

function fillValidStatic(): void {
  type('turn-label', 'Office TURN (backup)');
  type('turn-region', 'Frankfurt');
  type('turn-urls', 'turn:turn.example.org:3478?transport=udp\nturns:turn.example.org:5349');
  type('turn-username', 'citadel-office');
  type('turn-password', 'correct-horse');
}

describe('the Add TURN server form', () => {
  it('keeps Save off until every rule is met, then sends exactly what was typed', async () => {
    const api: FakeTurnServers = fakeTurnServers([]);
    await openForm(api);
    expect(save().disabled).toBe(true);
    fillValidStatic();
    expect(save().disabled).toBe(false);
    fireEvent.click(save());
    await waitFor(() => expect(api.added).toHaveLength(1));
    expect(api.added[0]).toEqual({
      label: 'Office TURN (backup)', region: 'Frankfurt', country: null, urls: ['turn:turn.example.org:3478?transport=udp', 'turns:turn.example.org:5349'],
      priority: 'BeforeCitadel', enabled: true, credential_lifetime_secs: null, credentials: { Static: { username: 'citadel-office', password: 'correct-horse' } },
    });
    // The form closes and the new row is listed, with no credential anywhere on the page.
    await screen.findByText('Office TURN (backup)');
    expect(screen.queryByTestId('turn-server-form')).toBeNull();
    expect(document.body.textContent).not.toContain('correct-horse');
  });

  it('saves a server with no region as none, and lists it with none', async () => {
    const api: FakeTurnServers = fakeTurnServers([]);
    await openForm(api);
    fillValidStatic();
    type('turn-region', '');
    fireEvent.click(save());
    await waitFor(() => expect(api.added).toHaveLength(1));
    expect(api.added[0].region).toBeNull();
    const row: HTMLElement = (await screen.findByText('Office TURN (backup)')).closest('[data-testid="network-turn-row"]') as HTMLElement;
    // The last URL runs straight into the credential kind: no region, and no separator left for one.
    expect(row.textContent).toMatch(/5349Username \+ password/);
  });

  it('saves the country the admin typed, names it as it is typed, and lists the server with its flag', async () => {
    const api: FakeTurnServers = fakeTurnServers([]);
    await openForm(api);
    fillValidStatic();
    type('turn-country', 'de');
    expect(screen.getByTestId('turn-country-name').textContent).toBe('\u{1F1E9}\u{1F1EA}Germany');
    fireEvent.click(save());
    await waitFor(() => expect(api.added).toHaveLength(1));
    expect(api.added[0].country).toBe('DE');
    const row: HTMLElement = (await screen.findByText('Office TURN (backup)')).closest('[data-testid="network-turn-row"]') as HTMLElement;
    expect(within(row).getByRole('img', { name: 'Germany' }).getAttribute('title')).toBe('Germany');
  });

  it("shows a field's error only once it has been left, linked to the control", async () => {
    await openForm(fakeTurnServers([]));
    type('turn-urls', 'turn.example.org:5349');
    expect(screen.getByTestId('turn-urls-error').textContent).toBe('');
    expect(document.getElementById('turn-urls')?.getAttribute('aria-invalid')).toBe('false');
    leave('turn-urls');
    expect(screen.getByTestId('turn-urls-error').textContent).toContain('URL 1 must start with turn: or turns:');
    const urls: HTMLElement = document.getElementById('turn-urls') as HTMLElement;
    expect(urls.getAttribute('aria-invalid')).toBe('true');
    expect(urls.getAttribute('aria-describedby')).toBe('turn-urls-error');
  });

  it('swaps the credential fields with the kind, and sends a shared secret with its lifetime', async () => {
    const api: FakeTurnServers = fakeTurnServers([]);
    await openForm(api);
    fillValidStatic();
    fireEvent.click(screen.getByTestId('turn-credential-SharedSecret'));
    expect(document.getElementById('turn-password')).toBeNull();
    expect(save().disabled).toBe(true);
    type('turn-secret', 'short');
    leave('turn-secret');
    expect(screen.getByTestId('turn-secret-error').textContent).toBe('16 to 512 characters.');
    type('turn-secret', 'a-long-shared-secret');
    type('turn-lifetime', '900');
    fireEvent.click(save());
    await waitFor(() => expect(api.added).toHaveLength(1));
    expect(api.added[0]).toMatchObject({ credential_lifetime_secs: 900, credentials: { SharedSecret: { secret: 'a-long-shared-secret' } } });
  });

  it("empties every credential field when the server refuses, says why in its words, and leads back to the password", async () => {
    const api: FakeTurnServers = fakeTurnServers([]);
    api.refuseNext.add = { refusal: 'Invalid', reason: 'credentials: required for a new server' };
    await openForm(api);
    fillValidStatic();
    fireEvent.click(save());
    expect((await screen.findByTestId('recovery-turn-server.save-refused')).textContent).toContain('Credentials: required for a new server. Type the password again, then save.');
    expect((document.getElementById('turn-password') as HTMLInputElement).value).toBe('');
    expect((document.getElementById('turn-username') as HTMLInputElement).value).toBe('citadel-office');
    expect(save().disabled).toBe(true);
    fireEvent.click(screen.getByTestId('recovery-control-fix-input'));
    await waitFor(() => expect(document.activeElement?.id).toBe('turn-password'));
  });

  it('warns that "only ours" leaves strict-NAT members stranded when the servers are down', async () => {
    await openForm(fakeTurnServers([]));
    expect(screen.queryByTestId('turn-only-warning')).toBeNull();
    fireEvent.click(screen.getByTestId('turn-priority-OnlyOurs'));
    expect(screen.getByTestId('turn-only-warning').textContent).toContain('strict NATs');
  });

  it('refuses a URL past the served max_urls, and a label past the served max_label_chars', async () => {
    const api: FakeTurnServers = fakeTurnServers([]);
    api.limits = { ...api.limits, max_urls: 2, max_label_chars: 24 };
    await openForm(api);
    fillValidStatic();
    expect(save().disabled).toBe(false);
    type('turn-urls', 'turn:a.example.org\nturn:b.example.org\nturn:c.example.org');
    leave('turn-urls');
    expect(screen.getByTestId('turn-urls-error').textContent).toBe('At most 2 URLs.');
    expect(save().disabled).toBe(true);
    expect(document.getElementById('turn-label')?.getAttribute('maxlength')).toBe('24');
  });

  it("takes the lifetime's range from the served limits", async () => {
    const api: FakeTurnServers = fakeTurnServers([]);
    api.limits = { ...api.limits, min_rest_lifetime_secs: 300, max_rest_lifetime_secs: 7200 };
    await openForm(api);
    fireEvent.click(screen.getByTestId('turn-credential-SharedSecret'));
    const lifetime: HTMLElement = document.getElementById('turn-lifetime') as HTMLElement;
    expect([lifetime.getAttribute('min'), lifetime.getAttribute('max')]).toEqual(['300', '7200']);
    type('turn-lifetime', '120');
    leave('turn-lifetime');
    expect(screen.getByTestId('turn-lifetime-error').textContent).toBe('Between 300 and 7200 seconds.');
  });

  it('offers no Add once the workspace holds the served max_servers, and says why', async () => {
    const api: FakeTurnServers = fakeTurnServers(Array.from({ length: 3 }, (_: unknown, i: number): WorkspaceTurnServer => ({ ...OFFICE_TURN, id: `t${i}`, label: `Relay ${i}` })));
    api.limits = { ...api.limits, max_servers: 3 };
    render(<TurnServersCard api={api} provided={[]} />);
    expect((await screen.findByTestId('network-turn-full')).textContent).toContain('at most 3 TURN servers');
    expect(screen.queryByTestId('network-turn-add')).toBeNull();
  });

  it('points to the limit when another admin filled the last place first, and reading again shows it', async () => {
    const api: FakeTurnServers = fakeTurnServers([OFFICE_TURN]);
    api.limits = { ...api.limits, max_servers: 2 };
    render(<TurnServersCard api={api} provided={[]} />);
    fireEvent.click(await screen.findByTestId('network-turn-add'));
    fillValidStatic();
    await api.add({ label: 'Theirs', urls: ['turn:theirs.example.org'], region: 'EU-West', country: null, priority: 'AfterCitadel', enabled: true, credential_lifetime_secs: null, credentials: { Static: { username: 'u', password: 'password1' } } });
    fireEvent.click(save());
    const notice: HTMLElement = await screen.findByTestId('recovery-turn-server.limit');
    expect(notice.textContent).toContain('A workspace may have at most 2 TURN servers. Delete a server you no longer use, then add this one.');
    fireEvent.click(screen.getByTestId('recovery-control-retry'));
    expect((await screen.findByTestId('network-turn-full')).textContent).toContain('at most 2 TURN servers');
  });
});
