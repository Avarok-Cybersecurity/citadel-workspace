/**
 * "Manage accounts" is offered where there is an account to manage, or where the saved list could
 * not be read (there may be some this screen cannot show). A brand-new device has nothing to
 * manage and does not offer it.
 *
 * Real: FirstScreen and everything it draws. The accounts are passed in, as the page passes them.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { TooltipProvider } from '@/components/ui/tooltip';
import { ConfirmDialogProvider } from '@/components/shared/confirm-dialog';
import type { UseOrphanSessionsResult } from '@/components/useOrphanSessions-types';
import { FirstScreen } from '../FirstScreen';
import type { FirstScreenAccounts } from '../use-first-screen-accounts';
import { SIGN_IN_FORM } from './first-screen-fixture';

const NO_LIVE: UseOrphanSessionsResult = {
  sessions: [], answered: true, disconnectTarget: null, setDisconnectTarget: vi.fn(), glowingSessionCid: null, notificationCounts: new Map<string, number>(),
  loadingModal: { open: false, status: 'disconnecting', workspaceName: '' }, loadActiveSessions: vi.fn(), handleNavigate: vi.fn(), handleDisconnect: vi.fn(),
  handleConfirmDisconnect: vi.fn(), handleLoadingComplete: vi.fn(), signInRequest: null, clearTakeover: vi.fn(),
} as unknown as UseOrphanSessionsResult;

function firstScreen(over: Partial<FirstScreenAccounts>): void {
  const accounts: FirstScreenAccounts = { live: NO_LIVE, saved: [], personOf: (): string => '', workspaceOf: (): string | null => null, isLive: (): boolean => false, unreadable: false, count: 0, settled: true, ...over };
  render(<MemoryRouter><ConfirmDialogProvider><TooltipProvider><FirstScreen accounts={accounts} computer={true} signIn={SIGN_IN_FORM} formOpen={false} onSignIn={vi.fn()} onSignInAs={vi.fn()} onCreateAccount={vi.fn()} /></TooltipProvider></ConfirmDialogProvider></MemoryRouter>);
}

afterEach(cleanup);

describe('"Manage accounts" on the first screen', () => {
  it('is not offered on a device with no account on it (control: its sign-in and "Create an account" are)', () => {
    firstScreen({});
    expect(screen.queryByTestId('manage-accounts-button')).toBeNull();
    expect(screen.getByTestId('stub-sign-in')).toBeInTheDocument();
    expect(screen.getByTestId('create-account-button')).toBeInTheDocument();
  });

  it('is offered once the device has an account', () => {
    firstScreen({ saved: [{ username: 'mara', server: 'tidewater.example', person: 'Mara Lindqvist', workspace: null, state: 'out' }], count: 1 });
    expect(screen.getByTestId('manage-accounts-button')).toBeInTheDocument();
  });

  it('is offered when the saved accounts could not be read', () => {
    firstScreen({ unreadable: true });
    expect(screen.getByTestId('manage-accounts-button')).toBeInTheDocument();
  });
});
