/**
 * Signing in to an account that is open in another window joins it there: the form used to send
 * a Connect, which moved the session, and the window it was open in was refused everything it
 * asked from then on. "Move it here instead" is still that Connect.
 *
 * Doubled at the I/O seams (login-world.ts): the agent, IndexedDB, and the workspace work a
 * signed-in session starts. The agent's answers here are the ones proof.rs and
 * connection_management_attach.rs give.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { SessionInformation } from 'citadel-workspace-client-ts';

vi.mock('@/lib/websocket-service', async (orig: () => Promise<Record<string, unknown>>) => (await import('./login-world')).websocketServiceDouble(orig));
vi.mock('@/lib/connection', async (orig: () => Promise<Record<string, unknown>>) => (await import('./login-world')).connectionDouble(orig));
vi.mock('@/lib/tab-context', async (orig: () => Promise<Record<string, unknown>>) => (await import('./login-world')).tabContextDouble(orig));
vi.mock('@/lib/post-auth-setup', async () => ({ postAuthSetup: (await import('./login-world')).loginWorld.postAuth }));
vi.mock('@/lib/session-startup-service', () => ({}));
vi.mock('@/lib/passkey', async (orig: () => Promise<Record<string, unknown>>) => (await import('./login-world')).passkeyDouble(orig));
vi.mock('@/lib/sign-in', async (orig: () => Promise<Record<string, unknown>>) => (await import('./login-world')).signInDouble(orig));
vi.mock('@/lib/admission', async (orig: () => Promise<Record<string, unknown>>) => (await import('./login-world')).admissionDouble(orig));
vi.mock('@/lib/storage-utils', async (orig: () => Promise<Record<string, unknown>>) => ({
  ...(await orig()), dbGet: async (): Promise<undefined> => undefined, dbPut: async (): Promise<void> => undefined, dbDelete: async (): Promise<void> => undefined,
}));

import { Login } from '../Login';
import { world } from '@/lib/sign-in/__tests__/helpers';
import { FAKE_SERVER } from '@/lib/sign-in/__tests__/fake-agent';
import { loginWorld as h } from './login-world';

type Req = Record<string, unknown>;
interface Attach { request_id: string; management_command: { AttachSession: { session_cid: bigint; proof: { Password: Uint8Array }; security_key: boolean } } }
let attaches: Array<{ password: string; key: boolean }> = [];
let refusal: string | null = null;

function live(over: Partial<SessionInformation>): SessionInformation {
  return { cid: 7n, username: 'alice', server_address: FAKE_SERVER, server_host: FAKE_SERVER, peer_connections: {}, status: 'live', ...over } as SessionInformation;
}

/** The fake agent, answering an attach as well. */
function answeringAttach(): void {
  const send: (r: Req) => Promise<void> = h.w.agent.send;
  Object.assign(h.w.agent, { send: async (request: Req): Promise<void> => {
    await send(request);
    const body: Attach | undefined = request.ConnectionManagement as Attach | undefined;
    if (body === undefined) return;
    const { proof, security_key, session_cid } = body.management_command.AttachSession;
    attaches.push({ password: new TextDecoder().decode(proof.Password), key: security_key });
    queueMicrotask((): void => {
      if (refusal !== null) { h.w.agent.emit('ConnectionManagementFailure', { cid: session_cid, request_id: body.request_id, error: refusal }); return; }
      h.w.agent.emit('SessionAttached', { cid: session_cid, request_id: body.request_id, role: 'Secondary', token: new Uint8Array(32) });
    });
  } });
}

const connects = (): Req[] => h.w.agent.sent.filter(([v]) => v === 'Connect').map(([, b]) => b);
const onNext = vi.fn<(cid: string) => void>();

function signIn(opts: { move?: boolean; key?: boolean } = {}): void {
  render(<MemoryRouter><Login onNext={onNext} onCancel={() => {}} initialUsername="alice" moveHere={opts.move} /></MemoryRouter>);
  if (opts.key) fireEvent.click(screen.getByTestId('login-mode-key'));
  else fireEvent.change(document.getElementById('password') as HTMLElement, { target: { value: 'correct horse battery' } });
  fireEvent.click(screen.getByTestId('login-submit'));
}

beforeEach((): void => {
  h.w = world(false);
  h.w.agent.account('alice');
  h.postAuth.mockReset();
  h.discovered = { required: false, siteKey: '', identity: null };
  h.live = [live({})];
  attaches = []; refusal = null;
  onNext.mockReset();
  answeringAttach();
});
afterEach((): void => { h.w.stop(); h.live = []; });

describe('signing in to an account open in another window', () => {
  it('joins it with the password, and moves nothing', async () => {
    signIn();
    await waitFor(() => expect(onNext).toHaveBeenCalledWith('7'));
    expect(attaches).toEqual([{ password: 'correct horse battery', key: true }]);
    expect(connects()).toEqual([]);
  });

  it('joins it with a security key alone', async () => {
    signIn({ key: true });
    await waitFor(() => expect(onNext).toHaveBeenCalledWith('7'));
    expect(attaches).toEqual([{ password: '', key: true }]);
  });

  it("shows the agent's reason on the form, and does not fall back to taking it", async () => {
    refusal = 'The password could not be checked: the server did not answer. Try again in a moment';
    signIn();
    expect(await screen.findByRole('alert')).toHaveTextContent(refusal);
    expect(connects()).toEqual([]);
    expect(onNext).not.toHaveBeenCalled();
  });

  it('moves it when that is what was chosen', async () => {
    signIn({ move: true });
    await waitFor(() => expect(connects()).toHaveLength(1));
    // Taken by the Connect, not joined: the one attach is this window earning its token after it,
    // offering no key (attach-session.ts earnOpenerToken).
    await waitFor(() => expect(attaches).toEqual([{ password: 'correct horse battery', key: false }]));
  });

  it.each([
    ['is signed out since it was listed', live({}), 'Session 7 not found'],
    ['is on another server', live({ server_host: 'acme.work.avarok.net' }), null],
    ['is reconnecting', live({ status: 'reconnecting' }), null],
    ['is reported by an agent that gives no status', live({ status: null }), null],
  ])('signs in as before when the account %s', async (_why: string, session: SessionInformation, refuse: string | null) => {
    h.live = [session];
    refusal = refuse;
    signIn();
    await waitFor(() => expect(connects()).toHaveLength(1));
    await waitFor(() => expect(onNext).toHaveBeenCalledWith('7'));
  });
});
