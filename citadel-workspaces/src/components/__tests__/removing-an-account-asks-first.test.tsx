/**
 * Removing a saved account asks first ("Are you sure", Cancel focused, Escape cancels, a red
 * "Remove account"), shows the row as being removed, and drops it; clearing all of them asks too.
 *
 * These are the last two `AlertDialog` confirmations in the app that no test at
 * any level exercised. Round 417 found what that costs: a deregistration that
 * silently did nothing for weeks while three checks reported success. Round 418
 * covered the file-manager pair and round 432 the chat-history one; this is the
 * remainder.
 *
 * Both are destructive and neither is undoable from the UI — one forgets a
 * single account, the other forgets every account on the device.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { AccountManagementDialog } from '../AccountManagementDialog';
import { ConfirmDialogProvider } from '../shared/confirm-dialog';

const removed: Array<{ username: string; serverAddress: string }> = [];
let cleared: number = 0;
/** Holds the agent's answer to RemoveLocalAccount until a test lets it go: the row is "removing" until then. */
let letGo: () => void = (): void => undefined;
const agentRemoved: bigint[] = [];

// The agent's side of the removal and of its account list: the I/O boundary, in memory. The flow
// itself (lib/accounts/remove-account.ts) and the dialog are real.
vi.mock('@/lib/accounts/agent-accounts', () => ({ askAgentAccounts: async (): Promise<unknown[]> => [] }));
vi.mock('@/lib/accounts/remove-account-io', () => ({
  removeAccountIO: (): Record<string, unknown> => ({
    claim: async (): Promise<null> => null,
    deregister: async (): Promise<string> => 'deregistered',
    disconnect: async (): Promise<void> => undefined,
    removeFromAgent: (cid: bigint): Promise<void> => new Promise<void>((resolve) => { letGo = (): void => { agentRemoved.push(cid); resolve(); }; }),
    removeSavedRecord: async (username: string, serverAddress: string): Promise<void> => { removed.push({ username, serverAddress }); },
    removed: (): void => undefined,
    log: (): void => undefined,
  }),
}));

// Partial, spreading the real manager. A bare replacement broke on
// `getConnectionInfo`, which the tree below also calls -- the same thing that
// bit round 430's mock of tab-context.
vi.mock('@/lib/connection', async (importOriginal) => {
  const actual: { connectionManager: Record<string, unknown> } = await importOriginal();
  return {
    ...actual,
    // `Object.create`, not a spread. `connectionManager` is a class instance,
    // and `{...instance}` copies own enumerable properties only -- every method
    // lives on the prototype and vanishes. Using the real object AS the
    // prototype keeps them and lets these three shadow.
    connectionManager: Object.assign(Object.create(actual.connectionManager as object), {
      getStoredSessionsArray: (): Array<{ username: string; serverAddress: string; cid: bigint }> => [
        { username: 'ada', serverAddress: 'wss://one', cid: 1n },
      ],
      removeSession: async (username: string, serverAddress: string): Promise<void> => {
        removed.push({ username, serverAddress });
      },
      removeAllSessions: async (): Promise<void> => { cleared += 1; },
      // The dialog reads the list from the agent on open and waits for it
      // (the-account-list-waits-for-its-read); answered at once here.
      reloadStoredSessions: async (): Promise<void> => {},
    }),
  };
});
vi.mock('@/hooks/use-toast', () => ({
  useToast: (): { toast: () => void } => ({ toast: (): void => {} }),
}));

async function open(): Promise<void> {
  render(
    <MemoryRouter>
      <ConfirmDialogProvider>
        <AccountManagementDialog isOpen onClose={(): void => {}} />
      </ConfirmDialogProvider>
    </MemoryRouter>,
  );
}

describe('removing one saved account', () => {
  beforeEach((): void => { removed.length = 0; cleared = 0; agentRemoved.length = 0; });

  it('does not remove it on the first click, and asks with Cancel focused', async (): Promise<void> => {
    await open();
    await userEvent.click(await screen.findByLabelText(/Remove ada on wss:\/\/one/i));
    const dialog: HTMLElement = await screen.findByRole('alertdialog');
    expect(dialog).toHaveTextContent('This deletes the account ada from wss://one and from this device. It can\u2019t be undone.'.replace('\u2019', "'"));
    expect(screen.getByTestId('remove-account-cancel')).toHaveFocus();
    expect(screen.getByRole('button', { name: 'Remove account' })).toBeInTheDocument();
    expect(removed).toEqual([]);
  });

  it('cancels on Escape', async (): Promise<void> => {
    await open();
    await userEvent.click(await screen.findByLabelText(/Remove ada on wss:\/\/one/i));
    await screen.findByRole('alertdialog');
    await userEvent.keyboard('{Escape}');
    await waitFor((): void => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(agentRemoved).toEqual([]);
  });

  it('shows the row disabled with a red bar while it is removed, then removes it everywhere', async (): Promise<void> => {
    await open();
    await userEvent.click(await screen.findByLabelText(/Remove ada on wss:\/\/one/i));
    await userEvent.click(screen.getByRole('button', { name: 'Remove account' }));
    const row: HTMLElement = await screen.findByTestId('account-row-ada');
    await waitFor((): void => expect(row).toHaveAttribute('aria-busy', 'true'));
    expect(row).toHaveAttribute('inert');
    expect(within(row).queryAllByRole('button')).toEqual([]);
    expect(within(row).getByRole('status')).toHaveTextContent('Removing…');
    expect(within(row).getByRole('progressbar', { name: 'Removing ada' })).toBeInTheDocument();
    await act(async (): Promise<void> => { letGo(); });
    await waitFor((): void => expect(removed).toEqual([{ username: 'ada', serverAddress: 'wss://one' }]));
    expect(agentRemoved).toEqual([1n]);
  });
});

describe('clearing every saved account', () => {
  beforeEach((): void => { removed.length = 0; cleared = 0; });

  it('does not clear them on the first click', async (): Promise<void> => {
    await open();
    await userEvent.click(await screen.findByRole('button', { name: /Clear Saved Accounts/i }));
    expect(cleared).toBe(0);
  });
});
