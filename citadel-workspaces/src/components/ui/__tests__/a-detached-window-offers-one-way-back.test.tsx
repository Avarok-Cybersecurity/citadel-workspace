/**
 * A window whose session was moved to another one says so over its workspace, with one button
 * that brings the account back; and the agent's refusal never reaches a person as it is worded.
 *
 * Reported: after signing in again in a private tab, the first window's Settings said "Session
 * unavailable to this connection". It had been told it was detached, and had asked "Open here
 * too?", but the sign-in that answer opened was drawn only while the workspace was loading, so
 * in a loaded one it did nothing.
 *
 * Doubled at the I/O seams: the agent's socket (its claim, attach and role rules), the browser's
 * storage, and the workspace read that follows an attach. The start-up claim has its own tests.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { ConfirmDialogProvider } from '@/components/shared/confirm-dialog';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';
import { WorkspaceProvider, type WorkspaceState } from '@/contexts/WorkspaceContext';
import { doubleOf } from '@/test/singleton-double';

const CID: bigint = 7n;
const PASSWORD: string = 'correct horse';
const TOKEN: Uint8Array = Uint8Array.from({ length: 32 }, (_v: unknown, i: number) => i);

const h: {
  attached: boolean; held: boolean; claimsFail: boolean; gone: boolean; asked: string[]; setups: number; stored: Map<string, unknown>;
  emit: (m: unknown) => void;
} = vi.hoisted(() => ({ attached: true, held: false, claimsFail: false, gone: false, asked: [], setups: 0, stored: new Map<string, unknown>(), emit: (): void => undefined }));

// The listener opens P2P links; what is checked here is that it is told.
vi.mock('@/lib/session-startup-service', () => ({}));
vi.mock('../use-auto-claim-session', () => ({ useAutoClaimSession: (): void => undefined }));
vi.mock('@/lib/post-auth-setup', () => ({ postAuthSetup: async (): Promise<void> => { h.setups += 1; } }));
vi.mock('@/lib/tab-context', async (orig: () => Promise<Record<string, unknown>>) => ({
  ...(await orig()), getSelectedUser: async (): Promise<unknown> => ({ selectedCid: 7n, selectedUsername: 'alice', selectedServerAddress: 'w' }),
}));
vi.mock('@/lib/storage-utils', async (orig: () => Promise<Record<string, unknown>>) => ({
  ...(await orig()),
  dbGet: async (_s: string, k: string): Promise<unknown> => h.stored.get(k),
  dbPut: async (_s: string, k: string, v: unknown): Promise<void> => { h.stored.set(k, v); },
  dbDelete: async (_s: string, k: string): Promise<void> => { h.stored.delete(k); },
}));
vi.mock('@/lib/websocket-service', async (orig: () => Promise<Record<string, unknown>>) => {
  const real: typeof import('@/lib/websocket-service') = (await orig()) as unknown as typeof import('@/lib/websocket-service');
  return { ...real, websocketService: doubleOf(real.websocketService, {
    claimSession: (async (cid: bigint, onlyIfOrphaned: boolean): Promise<void> => {
      if (h.gone) throw new Error(`Session ${cid} not found`);
      if (h.held && !h.attached) throw new Error(`Session ${cid} is held, and this browser kept no token for it`);
      if (h.claimsFail) throw new Error('the agent took too long to answer');
      if (onlyIfOrphaned) throw new Error(`Session ${cid} is not orphaned`);
      if (!h.attached) throw new Error(`Session ${cid} is in use by another connection`);
    }) as never,
    sendRequest: (async (request: Record<string, unknown>): Promise<void> => { attachAnswer(request); }) as never,
  }) };
});

type Attach = { request_id: string; management_command: { AttachSession: { proof: { Password?: Uint8Array; Token?: Uint8Array } } } };
function attachAnswer(request: Record<string, unknown>): void {
  const { request_id, management_command } = request.ConnectionManagement as Attach;
  const { Password, Token } = management_command.AttachSession.proof;
  h.asked.push(Password ? `password ${new TextDecoder().decode(Password)}` : 'token');
  const right: boolean = Password ? new TextDecoder().decode(Password) === PASSWORD : Token?.join() === TOKEN.join();
  if (right) h.attached = true;
  queueMicrotask((): void => {
    if (!right) { h.emit({ ConnectionManagementFailure: { cid: CID, request_id, error: 'The server did not accept that sign-in.' } }); return; }
    h.emit({ SessionRoleNotification: { cid: CID, role: 'Secondary', attached: 2, request_id: null } });
    h.emit({ SessionAttached: { cid: CID, request_id, role: 'Secondary', token: TOKEN } });
  });
}

import { WorkspaceLoader } from '../workspace-loader';
import { emitLocal } from '@/lib/multi-instance/router-forwarding';
import { eventEmitter } from '@/lib/event-emitter';
import { browserJoinTokens, rememberJoin } from '@/lib/sessions/join-token';
import '../DetachedNotice';

const RAW: string = 'Session unavailable to this connection';
const say = (m: unknown): void => { act((): void => { emitLocal(m); }); };
const movedAway = (): void => { h.attached = false; say({ SessionRoleNotification: { cid: CID, role: 'Detached', attached: 0, request_id: null } }); };
const refuse = (cid: bigint = CID): void => say({ SignInManagementFailure: { cid, message: RAW, request_id: 'r', reason: null } });
const settle = (): Promise<void> => act(async (): Promise<void> => { await new Promise<void>((r) => setTimeout(r, 50)); });

function open(loading: boolean = false): void {
  const state: WorkspaceState = { workspace: loading ? undefined : { id: 'w' }, nodes: {}, members: {}, loading: { workspace: loading, members: false, nodes: false } } as unknown as WorkspaceState;
  render(
    <MemoryRouter><ConfirmDialogProvider><WorkspaceProvider state={state}>
      <WorkspaceLoader>
        <input aria-label="draft" defaultValue="" />
        <Dialog open><DialogContent aria-describedby={undefined}><DialogTitle>Settings</DialogTitle><button type="button">in settings</button></DialogContent></Dialog>
      </WorkspaceLoader>
    </WorkspaceProvider></ConfirmDialogProvider></MemoryRouter>,
  );
}

const activated: unknown[] = [];
const onActivated = (event: unknown): void => { activated.push(event); };

beforeEach((): void => {
  activated.length = 0;
  eventEmitter.on('session:activated', onActivated);
  Object.assign(h, { attached: true, held: false, claimsFail: false, gone: false, asked: [], setups: 0, stored: new Map<string, unknown>(), emit: emitLocal }); });
afterEach((): void => { eventEmitter.off('session:activated', onActivated); vi.restoreAllMocks(); });

describe('a window whose session was moved to another', () => {
  it('says so above an open dialog, and one button and the password bring the account back', async () => {
    open();
    const draft: HTMLInputElement = screen.getByLabelText('draft');
    fireEvent.change(draft, { target: { value: 'half a sentence' } });
    movedAway();
    const notice: HTMLElement = await screen.findByRole('alertdialog', { name: 'alice is open in another window' });
    expect(notice).toHaveTextContent('New messages do not arrive here');
    const again: HTMLElement = screen.getByRole('button', { name: 'Use it here again' });
    await waitFor(() => expect(again).toHaveFocus());
    fireEvent.click(again);

    const password: HTMLElement = await screen.findByLabelText('Password');
    expect(password).toHaveFocus();
    fireEvent.change(password, { target: { value: 'not it' } });
    fireEvent.click(screen.getByTestId('open-here-too-submit'));
    expect(await screen.findByRole('alert')).toHaveTextContent('did not accept');
    fireEvent.change(password, { target: { value: PASSWORD } });
    fireEvent.click(screen.getByTestId('open-here-too-submit'));

    await waitFor(() => expect(screen.queryByTestId('detached-notice')).toBeNull());
    expect(h.asked).toEqual(['password not it', `password ${PASSWORD}`]);
    expect(h.setups).toBe(1);
    expect(screen.getByLabelText('draft')).toBe(draft);
    expect(draft.value).toBe('half a sentence');
  });

  it('stops speaking of the other window once that one has closed', async () => {
    open();
    movedAway();
    await screen.findByRole('alertdialog', { name: 'alice is open in another window' });
    h.held = true;
    fireEvent.click(screen.getByTestId('use-here-again'));
    const notice: HTMLElement = await screen.findByRole('alertdialog', { name: "Confirm it's you to open alice again" });
    expect(notice).not.toHaveTextContent(/another window|other window/i);
    expect(await screen.findByLabelText('Password')).toHaveFocus();
  });

  it('asks for nothing when this browser has joined the session before', async () => {
    await rememberJoin(browserJoinTokens, CID, TOKEN);
    open();
    movedAway();
    await settle();
    expect(h.asked, 'the user moved it: nothing is taken back until asked').toEqual([]);
    fireEvent.click(await screen.findByTestId('use-here-again'));
    await waitFor(() => expect(screen.queryByTestId('detached-notice')).toBeNull());
    expect(h.asked).toEqual(['token']);
    expect(activated, 'its peers start again, as after a reload').toEqual([{ cid: '7', username: 'alice', serverAddress: 'w', activationType: 'claim' }]);
  });

  it('is let go when another tab of this browser brought it back', async () => {
    open();
    movedAway();
    await screen.findByTestId('detached-notice');
    say({ SessionRoleNotification: { cid: CID, role: 'Primary', attached: 2, request_id: null } });
    await waitFor(() => expect(screen.queryByTestId('detached-notice')).toBeNull());
    expect(h.setups).toBe(1);
    expect(activated).toHaveLength(1);
  });
});

describe('a refusal, when the notice was missed', () => {
  it('attaches again by itself with the token this browser earned, once', async () => {
    await rememberJoin(browserJoinTokens, CID, TOKEN);
    open();
    h.attached = false;
    refuse();
    refuse();
    await waitFor(() => expect(h.setups).toBe(1));
    refuse();
    await settle();
    expect(h.asked).toEqual(['token']);
    expect(screen.queryByTestId('detached-notice')).toBeNull();
  });

  it('shows the notice when there is no token', async () => {
    open();
    h.attached = false;
    refuse();
    expect(await screen.findByTestId('detached-notice')).toBeInTheDocument();
  });

  it('asks for the proof at once when no window has it, and says nothing of another one', async () => {
    open();
    Object.assign(h, { attached: false, held: true });
    refuse();
    const notice: HTMLElement = await screen.findByRole('alertdialog', { name: "Confirm it's you to open alice again" });
    expect(notice).not.toHaveTextContent(/another window|other window/i);
    fireEvent.change(await screen.findByLabelText('Password'), { target: { value: PASSWORD } });
    fireEvent.click(screen.getByTestId('open-here-too-submit'));
    await waitFor(() => expect(screen.queryByTestId('detached-notice')).toBeNull());
    expect(h.setups).toBe(1);
  });

  // Signing out: a request still on its way is refused, and no window has the session.
  it('does not say another window has it when the session is over', async () => {
    open();
    h.gone = true;
    refuse();
    await settle();
    expect(screen.queryByTestId('detached-notice')).toBeNull();
  });

  it('shows the notice when coming back failed, and the button then says why and asks', async () => {
    open();
    h.claimsFail = true;
    refuse();
    fireEvent.click(await screen.findByTestId('use-here-again'));
    expect(await screen.findByRole('alert')).toHaveTextContent('the agent took too long to answer');
    expect(screen.getByTestId('open-here-too-password')).toBeInTheDocument();
  });

  it('is nothing while the page is still claiming its session, or about another account', async () => {
    open(true);
    h.attached = false;
    refuse();
    refuse(8n);
    await settle();
    expect(h.asked).toEqual([]);
    expect(screen.queryByTestId('detached-notice')).toBeNull();
  });
});
