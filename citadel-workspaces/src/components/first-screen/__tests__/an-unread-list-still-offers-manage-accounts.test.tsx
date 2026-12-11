/**
 * A saved list the agent could not give is not an empty one: there may be accounts this screen
 * cannot list, so "Manage accounts" stays (FirstScreen). The loader does not reject for that; it
 * reports `unreadable`, and the screen listened only for a rejection.
 *
 * Real: useFirstScreenAccounts, useSavedAccounts and the record of whether the list was read.
 * Doubled: the agent behind the connection manager, which a unit test does not have.
 */
import { describe, it, expect, vi, beforeEach, afterEach, type MockInstance } from 'vitest';
import type { ReactNode } from 'react';
import { act, renderHook, waitFor, type RenderHookResult } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { connectionManager } from '@/lib/connection';
import { markSessionsRead, resetSessionReadTracking } from '@/lib/connection/sessions-read-state';
import { ConfirmDialogProvider } from '@/components/shared/confirm-dialog';
import type { StoredSessions } from '@/types/session-types';
import { useFirstScreenAccounts, type FirstScreenAccounts } from '../use-first-screen-accounts';

let read: MockInstance<typeof connectionManager.reloadStoredSessions>;

beforeEach(() => {
  resetSessionReadTracking();
  read = vi.spyOn(connectionManager, 'reloadStoredSessions').mockResolvedValue({ sessions: [] });
  vi.spyOn(connectionManager, 'getActiveSessionsResult').mockResolvedValue({ ok: true, sessions: [], signedOut: [] });
});
afterEach(() => { vi.restoreAllMocks(); resetSessionReadTracking(); });

const Providers = ({ children }: { children: ReactNode }): JSX.Element => <MemoryRouter><ConfirmDialogProvider>{children}</ConfirmDialogProvider></MemoryRouter>;

const mount = (): RenderHookResult<FirstScreenAccounts, unknown> => renderHook((): FirstScreenAccounts => useFirstScreenAccounts(), { wrapper: Providers });

describe('the first screen, when the agent does not give the saved list', () => {
  it('says the list is unreadable', async () => {
    const { result } = mount();
    await waitFor((): void => expect(result.current.unreadable).toBe(true));
  });

  it('does not say so of a list that was read and is empty (a new device)', async () => {
    read.mockImplementation(async (): Promise<StoredSessions> => { markSessionsRead(); return { sessions: [] }; });
    const { result } = mount();
    await waitFor((): void => expect(read).toHaveBeenCalled());
    await act(async (): Promise<void> => { await read.mock.results[0]?.value; });
    expect(result.current.unreadable).toBe(false);
  });
});
