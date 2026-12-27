/**
 * "Welcome back" is one list of every account this device knows: a session the agent holds says
 * "Signed in" and opens in one tap; a saved account it holds none for says "Signed out" and its
 * tap is its sign-in, starting with its name and server. A live session keeps the addresses a
 * spec found its chip by, and its own sign-out control.
 *
 * Real: the list and both kinds of card. Nothing is mocked: the accounts are passed in, as the
 * page passes them from the agent's answer and the saved list.
 */
import { describe, it, expect, vi, afterEach, type Mock } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { FirstScreenAccounts } from '../use-first-screen-accounts';
import type { UseOrphanSessionsResult } from '@/components/useOrphanSessions-types';
import type { OrphanSessionWithWorkspace } from '@/components/useOrphanSessions';
import { MemoryRouter } from 'react-router-dom';
import { ConfirmDialogProvider } from '@/components/shared/confirm-dialog';
import { WelcomeBack } from '../WelcomeBack';

/** The dialogs a card can open (sign-out, sign-in elsewhere) read the router and the confirm provider. */
const show = (given: FirstScreenAccounts, onSignIn: Mock = vi.fn()): void => {
  render(<MemoryRouter><ConfirmDialogProvider><WelcomeBack accounts={given} onSignIn={onSignIn} /></ConfirmDialogProvider></MemoryRouter>);
};

const MARA: OrphanSessionWithWorkspace = { cid: 42n, username: 'mara', server_address: 'wss://tidewater.example/', server_host: 'tidewater.example', peer_connections: {}, workspaceName: 'mara', storedSessionIndex: 0 };

function accounts(over: Partial<UseOrphanSessionsResult>, unread: number = 0): FirstScreenAccounts {
  const live: UseOrphanSessionsResult = {
    sessions: [MARA], answered: true, disconnectTarget: null, setDisconnectTarget: vi.fn(), glowingSessionCid: null,
    notificationCounts: new Map<string, number>(unread > 0 ? [['42', unread]] : []), loadingModal: { open: false, status: 'disconnecting', workspaceName: '' },
    loadActiveSessions: vi.fn(), handleNavigate: vi.fn(async (): Promise<void> => undefined), handleDisconnect: vi.fn(), handleConfirmDisconnect: vi.fn(), handleLoadingComplete: vi.fn(),
    signInRequest: null, clearTakeover: vi.fn(), ...over,
  } as unknown as UseOrphanSessionsResult;
  return {
    live,
    saved: [{ username: 'mara.lindqvist', server: 'harbor.example', person: 'mara.lindqvist', workspace: null, state: 'out' }],
    personOf: (): string => 'Mara Lindqvist',
    workspaceOf: (): string | null => null, isLive: (): boolean => false,
    unreadable: false,
    count: 2,
    settled: true,
  };
}

afterEach(cleanup);

describe('Welcome back', () => {
  it('lists each account once, with where it is, who you are there and its state', () => {
    show(accounts({}));
    const cards: HTMLElement[] = within(screen.getByRole('list', { name: 'Your accounts' })).getAllByRole('listitem');
    expect(cards).toHaveLength(2);
    expect(cards[0]).toHaveTextContent('tidewater.example');
    expect(cards[0]).toHaveTextContent('Mara Lindqvist');
    expect(cards[0]).toHaveTextContent('Signed in');
    expect(cards[1]).toHaveTextContent('harbor.example');
    expect(cards[1]).toHaveTextContent('Signed out');
  });

  it('opens a signed-in account in one tap', async () => {
    const handleNavigate: Mock = vi.fn(async (): Promise<void> => undefined);
    show(accounts({ handleNavigate }));
    await userEvent.click(screen.getByTestId('session-button-mara'));
    expect(handleNavigate).toHaveBeenCalledWith(MARA);
  });

  it('takes a signed-out account to its sign-in, with its name and server', async () => {
    const onSignIn: Mock = vi.fn();
    show(accounts({}), onSignIn);
    await userEvent.click(screen.getByTestId('saved-account-mara.lindqvist'));
    expect(onSignIn).toHaveBeenCalledWith('mara.lindqvist', 'harbor.example');
  });

  it('keeps a live session\'s own sign-out, named for that session, and its unread count', async () => {
    const handleDisconnect: Mock = vi.fn();
    show(accounts({ handleDisconnect }, 3));
    expect(screen.getByTestId('session-button-mara')).toHaveTextContent('3 unread');
    await userEvent.click(screen.getByRole('button', { name: /^Sign out of mara as / }));
    expect(handleDisconnect).toHaveBeenCalledWith(MARA);
  });

  it('is found where the strip of chips was', () => {
    show(accounts({}));
    const list: HTMLElement = screen.getByTestId('previous-sessions-navbar');
    expect(within(list).getByTestId('sessions-scroll-container')).toContainElement(screen.getByTestId('session-icon-mara'));
    expect(screen.getByTestId('session-icon-mara')).toHaveAttribute('data-session-cid', '42');
  });

  it("names a workspace this device remembers by its own name, with its own initials, and keeps the address under it", () => {
    const given: FirstScreenAccounts = { ...accounts({}), workspaceOf: (): string | null => 'Tidewater Labs' };
    given.saved = [{ username: 'mara.lindqvist', server: 'harbor.example', person: 'Mara L.', workspace: 'Harbor Works', state: 'out' }];
    show(given);
    const cards: HTMLElement[] = within(screen.getByRole('list', { name: 'Your accounts' })).getAllByRole('listitem');
    expect(within(cards[0]).getByTestId('account-card-title')).toHaveTextContent('Tidewater Labs');
    expect(within(cards[0]).getByTestId('account-card-mark')).toHaveTextContent('TL');
    expect(within(cards[0]).getByTestId('account-card-detail')).toHaveTextContent('tidewater.example · Mara Lindqvist');
    expect(within(cards[1]).getByTestId('account-card-title')).toHaveTextContent('Harbor Works');
    expect(within(cards[1]).getByTestId('account-card-detail')).toHaveTextContent('harbor.example · Mara L.');
    expect(screen.getByTestId('saved-account-mara.lindqvist')).toHaveAccessibleName('Harbor Works, harbor.example, Mara L., signed out: sign in');
  });

  it('names one it does not remember by its address, as before', () => {
    show(accounts({}));
    const cards: HTMLElement[] = within(screen.getByRole('list', { name: 'Your accounts' })).getAllByRole('listitem');
    expect(within(cards[0]).getByTestId('account-card-title')).toHaveTextContent('tidewater.example');
    expect(within(cards[0]).getByTestId('account-card-detail')).toHaveTextContent(/^Mara Lindqvist$/);
  });
});
