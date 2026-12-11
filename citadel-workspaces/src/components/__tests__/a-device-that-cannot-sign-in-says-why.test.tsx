/**
 * The sign-in form on a device that is behind the account, or not part of it.
 *
 * - The account was set back to its password on another device: this one stops offering a key.
 * - This device holds a copy the server no longer takes, or no copy: it says so, and points at
 *   "Sign in with another device", instead of reading as a wrong password or a missing key.
 * - The form names the workspace the typed account signs in to.
 *
 * Doubled as in signing-in-asks-for-what-the-policy-needs (login-world.ts).
 */
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { FakeAccount } from '@/lib/sign-in/__tests__/fake-agent';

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
import { SecurityKeyPromptHost as SecurityKeyPrompt } from '../sign-in/SecurityKeyPromptHost';
import { enrolKey, world } from '@/lib/sign-in/__tests__/helpers';
import { listHints, saveHint } from '@/lib/sign-in/hints';
import { loginWorld as h } from './login-world';

const SERVER: string = 'bench.work.avarok.net';
/** As the agent relays the server's refusal (pinned by a_leftover_copy_is_refused_without_a_key_prompt.rs). */
const REFUSED: string = 'The server refused this connect';

let onNext: Mock;
function renderLogin(): void {
  onNext = vi.fn();
  render(<MemoryRouter><Login onNext={onNext} onCancel={() => {}} initialUsername={undefined} /><SecurityKeyPrompt /></MemoryRouter>);
}
const type = (id: string, value: string): void => { fireEvent.change(document.getElementById(id) as HTMLElement, { target: { value } }); };
const submit = (): void => { fireEvent.click(screen.getByTestId('login-submit')); };
const signIn = (): void => { type('username', 'alice'); type('password', 'correct horse battery'); submit(); };

let alice: FakeAccount;
beforeEach(async () => {
  h.w = world(false); h.postAuth.mockReset(); h.messaging.mockReset().mockResolvedValue(true);
  alice = h.w.agent.account('alice');
  await enrolKey(h.w, alice);
  await saveHint(h.w.deps.store, { tenant: SERVER, cid: alice.cid, username: 'alice', keyFirst: false });
});
afterEach(() => h.w.stop());

describe('an account set back to its password on another device', () => {
  it('signs in with no touch, and its key is not offered here again', async () => {
    renderLogin();
    expect(await screen.findByTestId('login-passkey')).toBeInTheDocument();
    signIn();
    await waitFor(() => expect(onNext).toHaveBeenCalledWith('7'));
    expect(await listHints(h.w.deps.store)).toEqual([]);
  });

  it('one that still asks for the key keeps it on offer', async () => {
    alice.policy = 'PasswordAndKey';
    renderLogin();
    signIn();
    fireEvent.click(await screen.findByTestId('security-key-continue'));
    await waitFor(() => expect(onNext).toHaveBeenCalledWith('7'));
    expect(await listHints(h.w.deps.store)).toHaveLength(1);
  });
});

describe('a device the account does not include', () => {
  it('whose copy the server refuses is told it is the device, and offered another', async () => {
    h.w.agent.refuseConnects = REFUSED;
    renderLogin();
    signIn();
    const alert: HTMLElement = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('The workspace did not accept this device for alice.');
    expect(alert).toHaveTextContent('Your password and key were not checked.');
    expect(alert).not.toHaveTextContent(REFUSED);
    expect(screen.getByTestId('login-with-device')).toHaveAttribute('data-offered', 'true');
  });

  it('that holds no such account is pointed at the other device too', async () => {
    renderLogin();
    type('username', 'bob'); type('password', 'pw'); submit();
    expect(await screen.findByRole('alert')).toHaveTextContent('This device has no account named bob.');
    expect(screen.getByRole('alert')).toHaveTextContent('Sign in with another device');
    expect(screen.getByTestId('login-with-device')).toHaveAttribute('data-offered', 'true');
  });

  it('a wrong password is still a wrong password', async () => {
    renderLogin();
    type('username', 'alice'); type('password', 'nope'); submit();
    expect(await screen.findByRole('alert')).toHaveTextContent(/authentication failed/i);
    expect(screen.getByTestId('login-with-device')).toHaveAttribute('data-offered', 'false');
  });
});

it('the form names the workspace the typed account is on, with no server chosen', async () => {
  renderLogin();
  await screen.findByTestId('login-passkey');
  expect(screen.queryByTestId('login-scope')).toBeNull();
  type('username', 'alice');
  expect(await screen.findByTestId('login-scope')).toHaveTextContent(`Signing in to ${SERVER}`);
  expect(document.getElementById('username')?.getAttribute('aria-describedby')).toContain('login-scope');
  type('username', 'alic');
  expect(screen.queryByTestId('login-scope')).toBeNull();
});
