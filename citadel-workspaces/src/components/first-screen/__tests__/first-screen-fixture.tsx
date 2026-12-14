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
  return { live: NO_LIVE, saved, personOf: (): string => '', workspaceOf: (): string | null => null, unreadable: false, count: saved.length, settled };
}

export interface ScreenHandlers {
  onSignIn: () => void;
  onSignInAs: (username: string, server: string) => void;
  onCreateAccount: () => void;
}

export function handlers(): ScreenHandlers {
  return { onSignIn: vi.fn(), onSignInAs: vi.fn(), onCreateAccount: vi.fn() };
}

export function drawFirstScreen(accounts: FirstScreenAccounts, on: ScreenHandlers): (next: FirstScreenAccounts) => void {
  const tree = (a: FirstScreenAccounts): JSX.Element => (
    <MemoryRouter><ConfirmDialogProvider><TooltipProvider><FirstScreen accounts={a} {...on} /></TooltipProvider></ConfirmDialogProvider></MemoryRouter>
  );
  const view: RenderResult = render(tree(accounts));
  return (next: FirstScreenAccounts): void => view.rerender(tree(next));
}
