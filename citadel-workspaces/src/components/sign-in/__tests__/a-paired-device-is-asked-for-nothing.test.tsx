/**
 * "Sign in again" on a device another one added: the device's own key signs it in and no form
 * shows; when the key is not taken, the form shows and says why. Driven through the production
 * Connect request and answer reader; stood in for are the agent behind the page's socket, the
 * stored list (the agent's own store) and what a signed-in session starts.
 */
import { beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { getDefaultSecuritySettings } from '@/lib/security-utils';
import type { StoredSession } from '@/types/session-types';

const h: { stored: StoredSession[]; refuse: string | null; sent: Array<Record<string, unknown>>; activated: Mock; noted: string[] } =
  vi.hoisted(() => ({ stored: [], refuse: null, sent: [], noted: [], activated: vi.fn(async () => ({ serverAddress: 'acme.work.avarok.net' })) }));

vi.mock('@/lib/websocket-service', async () => {
  const { eventEmitter } = await import('@/lib/event-emitter');
  const { AuthOperations } = await import('@/lib/websocket/auth-operations');
  const ops: InstanceType<typeof AuthOperations> = new AuthOperations({
    claimSession: async (): Promise<unknown> => undefined, disconnect: async (): Promise<void> => undefined,
    sendRequest: async (request: unknown): Promise<void> => {
      const connect: Record<string, unknown> = (request as { Connect: Record<string, unknown> }).Connect;
      h.sent.push(connect);
      queueMicrotask((): void => {
        eventEmitter.emit('websocket-message', h.refuse === null
          ? { ConnectSuccess: { cid: 7n, request_id: connect.request_id } }
          : { ConnectFailure: { cid: 0n, message: h.refuse, request_id: connect.request_id } });
      });
    },
  });
  // A new device's agent stores no account yet, and says so.
  const sendMessage = async (request: Record<string, { request_id: string }>): Promise<void> => {
    const { request_id } = request.GetAccountInformation;
    queueMicrotask((): void => { eventEmitter.emit('websocket-message', { GetAccountInformationResponse: { request_id, accounts: new Map() } }); });
  };
  return { websocketService: { connect: ops.connect.bind(ops), disconnect: vi.fn(), sendMessage } };
});
vi.mock('@/lib/connection', async (orig: () => Promise<typeof import('@/lib/connection')>) => {
  const real: typeof import('@/lib/connection') = await orig();
  const { doubleOf } = await import('@/test/singleton-double');
  return { ...real, connectionManager: doubleOf(real.connectionManager, {
    getStoredSessionsArray: (() => h.stored) as never,
    getActiveSessions: (async () => []) as never, invalidateSessionCache: (() => undefined) as never,
    noteDeviceKey: (async (username: string): Promise<void> => { h.noted.push(username); }) as never,
  }) };
});
// The tab's stored selection is IndexedDB, which this environment has none of.
vi.mock('@/lib/tab-context', async (orig: () => Promise<Record<string, unknown>>) => (await import('@/components/__tests__/login-world')).tabContextDouble(orig));
// The pairing itself has its own tests; here it has just ended.
vi.mock('@/components/devices/SignInWithDevice', () => ({
  SignInWithDevice: ({ onJoined }: { onJoined: (j: Joined) => void }): JSX.Element => (
    <button type="button" onClick={(): void => onJoined({ cid: 7n, username: 'alice', primary: false, serverAddress: 'acme.work.avarok.net', handoverProof: null })}>paired</button>
  ),
}));
vi.mock('../activate-session', () => ({ activateSession: h.activated }));

import { OwnKeyFirst } from '../OwnKeyFirst';
import { SignInAgain } from '@/components/SignInAgain';
import { LoginWithDevice } from '@/components/devices/LoginWithDevice';
import { signedOutSignIn } from '@/lib/sessions/sign-in-request';
import type { Joined } from '@/lib/device-pairing/pairing-agent';
import { connectToServer } from '@/pages/connect/use-connect-to-server';

const PAIRED: StoredSession = {
  username: 'alice', serverAddress: 'acme.work.avarok.net', fullName: 'Alice', lastConnected: 1,
  signsInWithDeviceKey: true, sessionSecuritySettings: getDefaultSecuritySettings(),
};

function show(onSignedIn: (cid: string) => void): void {
  render(
    <OwnKeyFirst username="alice" server="acme.work.avarok.net" onSignedIn={onSignedIn} onCancel={vi.fn()}>
      {(notice: string | null): JSX.Element => <form aria-label="sign in">{notice ?? 'no notice'}</form>}
    </OwnKeyFirst>,
  );
}

beforeEach((): void => { h.stored = [PAIRED]; h.refuse = null; h.sent.length = 0; h.noted.length = 0; h.activated.mockClear(); });

describe('signing in again on a device another one added', () => {
  it('signs in with the device key and shows no form', async () => {
    const signedIn: Mock = vi.fn();
    show(signedIn);
    expect(screen.getByRole('status')).toHaveTextContent('Signing in to acme.work.avarok.net as alice');
    await waitFor((): void => { expect(signedIn).toHaveBeenCalledWith('7'); });
    expect(h.sent).toHaveLength(1);
    expect(h.sent[0]).toMatchObject({ username: 'alice', password: null, security_key: false });
    expect(h.activated).toHaveBeenCalledWith(7n, 'alice', PAIRED.sessionSecuritySettings, PAIRED);
    expect(screen.queryByRole('form')).toBeNull();
    expect(screen.queryByTestId('held-account-question')).toBeNull();
  });

  it('shows the form, saying the device may have been removed, when the server does not take the key', async () => {
    h.refuse = 'The server refused this connect';
    const signedIn: Mock = vi.fn();
    show(signedIn);
    expect(await screen.findByRole('form')).toHaveTextContent(/If it was removed from the account, leave it as it is/);
    expect(signedIn).not.toHaveBeenCalled();
  });

  it('asks the person at once for an account with no key here', () => {
    h.stored = [{ ...PAIRED, signsInWithDeviceKey: undefined }];
    show(vi.fn());
    expect(screen.getByRole('form')).toHaveTextContent('no notice');
    expect(h.sent).toHaveLength(0);
  });

  it('opens the workspace from a signed-out notice', async () => {
    const closed: Mock = vi.fn();
    render(
      <MemoryRouter initialEntries={['/']}>
        <SignInAgain request={signedOutSignIn('alice', 'wss://acme.work.avarok.net/')} onClose={closed} />
        <Routes><Route path="/" element={null} /><Route path="*" element={<p>workspace</p>} /></Routes>
      </MemoryRouter>,
    );
    expect(await screen.findByText('workspace')).toBeInTheDocument();
    expect(closed).toHaveBeenCalledOnce();
    expect(h.sent).toHaveLength(1);
  });

  it('opens a saved workspace whose session is gone', async () => {
    expect(await connectToServer('acme.work.avarok.net')).toEqual({ kind: 'connected', cid: 7n });
    h.refuse = 'Authentication failed';
    expect(await connectToServer('acme.work.avarok.net')).toEqual({ kind: 'needs-sign-in', reason: expect.stringMatching(/If it was removed from the account, leave it as it is/) });
  });

  it('ends a pairing in the workspace, with the key noted for the next time', async () => {
    const next: Mock = vi.fn();
    render(<LoginWithDevice securitySettings={getDefaultSecuritySettings()} onNext={next} onBack={vi.fn()} />);
    (await screen.findByRole('button', { name: 'paired' })).click();
    await waitFor((): void => { expect(next).toHaveBeenCalledWith('7'); });
    expect(h.sent).toHaveLength(0);
    expect(h.noted).toEqual(['alice']);
  });
});
