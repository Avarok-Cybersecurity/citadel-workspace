/**
 * The first screen as the page draws it, with the accounts passed in. Real: FirstScreen and all it draws.
 * The live sessions are a plain object: the hook behind them is a round trip to the agent.
 */
import { vi } from 'vitest';
import { render, type RenderResult } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { TooltipProvider } from '@/components/ui/tooltip';
import { ConfirmDialogProvider } from '@/components/shared/confirm-dialog';
import type { UseOrphanSessionsResult } from '@/components/useOrphanSessions-types';
import type { SavedAccountCard } from '@/lib/first-screen/saved-accounts';
import { FirstScreen } from '../FirstScreen';
import type { FirstScreenAccounts } from '../use-first-screen-accounts';

const NO_LIVE: UseOrphanSessionsResult = {
  sessions: [], answered: true, disconnectTarget: null, setDisconnectTarget: vi.fn(), glowingSessionCid: null, notificationCounts: new Map<string, number>(),
  loadingModal: { open: false, status: 'disconnecting', workspaceName: '' }, loadActiveSessions: vi.fn(), handleNavigate: vi.fn(), handleDisconnect: vi.fn(),
  handleConfirmDisconnect: vi.fn(), handleLoadingComplete: vi.fn(), signInRequest: null, clearTakeover: vi.fn(),
} as unknown as UseOrphanSessionsResult;

export const MARA: SavedAccountCard = { username: 'mara', server: 'tidewater.example', person: 'Mara Lindqvist', workspace: null, state: 'out' };

export function accountsOf(saved: SavedAccountCard[], settled: boolean): FirstScreenAccounts {
  return { live: NO_LIVE, saved, personOf: (): string => '', workspaceOf: (): string | null => null, isLive: (): boolean => false, unreadable: false, count: saved.length, settled };
}

/**
 * The sign-in form as the page hands it to the card: a stand-in with the real one's first field, so
 * these tests read where the card draws it. The form itself is Login's (components/__tests__).
 */
export const SIGN_IN_FORM: JSX.Element = <form data-testid="stub-sign-in"><label htmlFor="username">Username</label><input id="username" /></form>;

export interface ScreenHandlers {
  onSignIn: () => void;
  onSignInAs: (username: string, server: string) => void;
  onCreateAccount: () => void;
}

export function handlers(): ScreenHandlers {
  return { onSignIn: vi.fn(), onSignInAs: vi.fn(), onCreateAccount: vi.fn() };
}

/** Where the page is: a computer unless said otherwise, and whether "Use another account" asked for the form. */
export interface ScreenPlace { computer: boolean; formOpen: boolean }
const COMPUTER: ScreenPlace = { computer: true, formOpen: false };

export function drawFirstScreen(accounts: FirstScreenAccounts, on: ScreenHandlers, place: ScreenPlace = COMPUTER): (next: FirstScreenAccounts, nextPlace?: ScreenPlace) => void {
  const tree = (a: FirstScreenAccounts, p: ScreenPlace): JSX.Element => (
    <MemoryRouter><ConfirmDialogProvider><TooltipProvider><FirstScreen accounts={a} signIn={SIGN_IN_FORM} {...p} {...on} /></TooltipProvider></ConfirmDialogProvider></MemoryRouter>
  );
  const view: RenderResult = render(tree(accounts, place));
  return (next: FirstScreenAccounts, nextPlace: ScreenPlace = place): void => view.rerender(tree(next, nextPlace));
}
