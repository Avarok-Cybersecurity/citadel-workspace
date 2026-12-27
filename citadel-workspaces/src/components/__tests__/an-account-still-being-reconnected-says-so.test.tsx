/**
 * A sign-in refused because the agent is already bringing the account back.
 *
 * It does so for as long as the server holds a session of the account it cannot take over: one open
 * somewhere else, or one an agent that was closed left behind (measured with two real agents:
 * signing out there frees the account at the next try, within half a minute; closing Citadel there
 * once the server lets go of it, after five minutes). The form says so, not the agent's own words.
 * Where the agent has the account by then, the sign-in opens it.
 *
 * Control: without its line in error-messages.ts the form shows "Something went wrong: Connection
 * already in progress for user alice".
 *
 * Doubled as in signing-in-asks-for-what-the-policy-needs (login-world.ts).
 */
import { afterEach, beforeEach, expect, it, vi, type Mock } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

vi.mock('@/lib/websocket-service', async (orig: () => Promise<Record<string, unknown>>) => (await import('./login-world')).websocketServiceDouble(orig));
vi.mock('@/lib/connection', async (orig: () => Promise<Record<string, unknown>>) => (await import('./login-world')).connectionDouble(orig));
vi.mock('@/lib/tab-context', async (orig: () => Promise<Record<string, unknown>>) => (await import('./login-world')).tabContextDouble(orig));
vi.mock('@/lib/post-auth-setup', async () => ({ postAuthSetup: (await import('./login-world')).loginWorld.postAuth }));
// The P2P startup a signed-in session triggers; nothing here to start it against.
vi.mock('@/lib/session-startup-service', () => ({}));
vi.mock('@/lib/passkey', async (orig: () => Promise<Record<string, unknown>>) => (await import('./login-world')).passkeyDouble(orig));
vi.mock('@/lib/admission', async (orig: () => Promise<Record<string, unknown>>) => (await import('./login-world')).admissionDouble(orig));
vi.mock('@/lib/sign-in', async (orig: () => Promise<Record<string, unknown>>) => (await import('./login-world')).signInDouble(orig));

import { Login } from '../Login';
import { connectionManager } from '@/lib/connection';
import { world } from '@/lib/sign-in/__tests__/helpers';
import { loginWorld as h } from './login-world';

/** requests/connect.rs, pinned by check-connect-in-progress-matches-the-agent.mjs. */
const REFUSED: string = 'Connection already in progress for user alice';

let onNext: Mock;
function renderLogin(): void {
  onNext = vi.fn();
  render(<MemoryRouter><Login onNext={onNext} onCancel={() => {}} initialUsername={undefined} /></MemoryRouter>);
}
const type = (id: string, value: string): void => { fireEvent.change(document.getElementById(id) as HTMLElement, { target: { value } }); };
const submit = (): void => { fireEvent.click(screen.getByTestId('login-submit')); };
const signIn = (): void => { type('username', 'alice'); type('password', 'correct horse battery'); submit(); };

beforeEach(() => {
  h.w = world(false); h.postAuth.mockReset(); h.messaging.mockReset().mockResolvedValue(true);
  h.w.agent.account('alice');
  h.w.agent.refuseConnects = REFUSED;
});
afterEach(() => { vi.restoreAllMocks(); h.w.stop(); });

it('says the account is still being reconnected and what ends that', async () => {
  vi.spyOn(connectionManager, 'getActiveSessions').mockResolvedValue([]);
  renderLogin();
  signIn();
  const alert: HTMLElement = await screen.findByRole('alert');
  expect(alert).toHaveTextContent('Citadel is still trying to reconnect this account here.');
  expect(alert).toHaveTextContent('If it is also signed in somewhere else, sign out there, then try again in half a minute.');
  expect(alert).toHaveTextContent('If Citadel was closed there without signing out, that takes about five minutes.');
  expect(alert).not.toHaveTextContent(/already in progress|went wrong/i);
  expect(onNext).not.toHaveBeenCalled();
});

it('opens the account where the agent has it by then', async () => {
  renderLogin();
  signIn();
  await waitFor(() => expect(onNext).toHaveBeenCalled());
  expect(screen.queryByRole('alert')).toBeNull();
});
