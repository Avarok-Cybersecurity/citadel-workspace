/**
 * Test connection as an admin uses it: from the Add form it saves the server disabled and tests
 * the id the server gave it; on a row it tests a saved server, disabled or not. The agent's report
 * reads per URL (transport, allocated or not, how long) under the quickest allocation and the
 * transports that worked; a refusal says what to do in plain words, with its way out.
 *
 * Doubled: only the port (src/test/turn-servers-fake.ts), the workspace server's and agent's boundary.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { fakeTurnServers, OFFICE_TURN, type FakeTurnServers } from '@/test/turn-servers-fake';
import { showNetwork as show } from './network-test-kit';

afterEach(cleanup);

const type = (id: string, value: string): void => { fireEvent.change(document.getElementById(id) as HTMLElement, { target: { value } }); };
const attempts = (): string[] => screen.getAllByTestId('turn-test-attempt').map((li: HTMLElement): string => {
  const mark: string = within(li).getByLabelText(/allocated/).getAttribute('aria-label') ?? '';
  return `${li.textContent ?? ''} [${mark}]`;
});

describe('Test connection', () => {
  it('from the Add form saves the server disabled, then tests the id it was given, and reads each URL', async () => {
    const api: FakeTurnServers = fakeTurnServers([]);
    show(api);
    fireEvent.click(await screen.findByTestId('network-turn-add'));
    expect(screen.getByTestId('turn-save-and-test').getAttribute('aria-describedby')).toBe('turn-save-and-test-hint');
    expect(document.getElementById('turn-save-and-test-hint')?.textContent).toBe('Saves it disabled, then tests');
    type('turn-label', 'Office TURN (backup)');
    type('turn-region', 'Frankfurt');
    type('turn-urls', 'turns:turn.example.org:5349?transport=tcp\nturn:turn.example.org:3478?transport=udp');
    type('turn-username', 'citadel-office');
    type('turn-password', 'correct-horse');
    fireEvent.click(screen.getByTestId('turn-save-and-test'));
    await waitFor(() => expect(api.tested).toEqual(['t1']));
    expect(api.added[0]?.enabled).toBe(false);
    expect((await screen.findByTestId('turn-test-summary')).textContent).toBe('Allocated in 38 ms · reachable over TLS and UDP');
    expect(attempts()).toEqual([
      'turns:turn.example.org:5349?transport=tcpTLS38 ms [allocated]',
      'turn:turn.example.org:3478?transport=udpUDP42 ms [allocated]',
    ]);
    expect(screen.getByRole('switch', { name: 'Enable Office TURN (backup)' }).getAttribute('aria-checked')).toBe('false');
  });

  it('tests a disabled saved server from its row, and says when no URL allocated', async () => {
    const api: FakeTurnServers = fakeTurnServers([{ ...OFFICE_TURN, enabled: false }]);
    api.nextTest = { kind: 'report', report: {
      cid: 0n, request_id: null, server_id: 'office', allocation_ms: null, reachable: [],
      attempts: [{ url_index: 1, transport: 'Udp', allocated: false, elapsed_ms: 10000 }, { url_index: 0, transport: null, allocated: false, elapsed_ms: 0 }],
    } };
    show(api);
    fireEvent.click(await screen.findByRole('button', { name: 'Test Office TURN' }));
    expect((await screen.findByTestId('turn-test-summary')).textContent).toContain('No URL allocated');
    expect(api.tested).toEqual(['office']);
    expect(attempts()).toEqual([
      'turns:turn.example.org:5349?transport=tcpunreadable URLnot tried [not allocated]',
      'turn:turn.example.org:3478?transport=udpUDP10000 ms [not allocated]',
    ]);
  });

  it("says testing needs the desktop app when the page's own agent is asked, and offers the install", async () => {
    const api: FakeTurnServers = fakeTurnServers([OFFICE_TURN]);
    api.nextTest = { kind: 'refused', refusal: 'Unsupported' };
    show(api);
    fireEvent.click(await screen.findByRole('button', { name: 'Test Office TURN' }));
    const notice: HTMLElement = await screen.findByTestId('recovery-turn-test.unsupported');
    expect(notice.textContent).toContain('Testing needs the desktop app');
    expect(within(notice).getByTestId('recovery-control-install-agent').textContent).toBe('Install the Citadel agent');
  });

  it("gives the server's words when it handed over no credentials, and tests again on Try again", async () => {
    const api: FakeTurnServers = fakeTurnServers([OFFICE_TURN]);
    api.nextTest = { kind: 'refused', refusal: { NoCredentials: { reason: 'the workspace server did not answer' } } };
    show(api);
    fireEvent.click(await screen.findByRole('button', { name: 'Test Office TURN' }));
    const notice: HTMLElement = await screen.findByTestId('recovery-turn-test.no-credentials');
    expect(notice.textContent).toContain("didn't give this device's agent the server's credentials. It said: the workspace server did not answer.");
    fireEvent.click(within(notice).getByTestId('recovery-control-retry'));
    expect(await screen.findByTestId('turn-test-summary')).toBeTruthy();
    expect(api.tested).toEqual(['office', 'office']);
  });

  it('says so when the agent never answers, with Try again', async () => {
    const api: FakeTurnServers = fakeTurnServers([OFFICE_TURN]);
    api.nextTestUnanswered = 'TestTurnServer request timed out';
    show(api);
    fireEvent.click(await screen.findByRole('button', { name: 'Test Office TURN' }));
    expect((await screen.findByTestId('recovery-turn-test.no-answer')).textContent).toContain('timed out');
  });
});
