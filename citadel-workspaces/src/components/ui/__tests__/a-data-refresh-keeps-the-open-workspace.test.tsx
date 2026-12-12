/**
 * A refresh of the workspace's data never takes the open workspace off the screen.
 *
 * postAuthSetup reads the workspace, then its nodes, and it runs again on a claim, an attach or a
 * server reconnect. Each read raises a loading flag. The loader treated any raised flag as "not
 * loaded yet" and swapped the whole shell for its spinner, then mounted a fresh shell when the
 * answer came. Everything open went with it: on CI, an account menu that a second window had
 * just opened closed under the click (#433, batch 2/4), and the same unmount closes a running
 * app and an open dialog. Once the workspace is on screen, a refresh is shown inside it (the tree
 * has its own spinner) instead.
 *
 * Doubled at the I/O seams only, as in a-detached-window-offers-one-way-back: the start-up
 * claim, the post-auth read and the browser's storage.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { ConfirmDialogProvider } from '@/components/shared/confirm-dialog';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { WorkspaceProvider, type WorkspaceState } from '@/contexts/WorkspaceContext';

vi.mock('@/lib/session-startup-service', () => ({}));
vi.mock('../use-auto-claim-session', () => ({ useAutoClaimSession: (): void => undefined }));
vi.mock('@/lib/post-auth-setup', () => ({ postAuthSetup: async (): Promise<void> => undefined }));
vi.mock('@/lib/storage-utils', async (orig: () => Promise<Record<string, unknown>>) => ({
  ...(await orig()),
  dbGet: async (): Promise<unknown> => undefined,
  dbPut: async (): Promise<void> => undefined,
  dbDelete: async (): Promise<void> => undefined,
}));

import { WorkspaceLoader } from '../workspace-loader';
import WorkspaceService from '@/lib/workspace-service';

type Loading = { workspace: boolean; nodes: boolean };
const stateWith = (workspace: boolean, loading: Loading): WorkspaceState =>
  ({ workspace: workspace ? { id: 'w', name: 'Tidewater' } : undefined, nodes: workspace ? { root: { id: 'root' } } : {}, members: {}, loading: { ...loading, members: false } } as unknown as WorkspaceState);

function shell(state: WorkspaceState): JSX.Element {
  return (
    <MemoryRouter><ConfirmDialogProvider><WorkspaceProvider state={state}>
      <WorkspaceLoader>
        <DropdownMenu defaultOpen>
          <DropdownMenuTrigger>Account</DropdownMenuTrigger>
          <DropdownMenuContent><DropdownMenuItem data-testid="account-menu-settings">Settings</DropdownMenuItem></DropdownMenuContent>
        </DropdownMenu>
      </WorkspaceLoader>
    </WorkspaceProvider></ConfirmDialogProvider></MemoryRouter>
  );
}

describe('an open workspace while its data is read again', () => {
  // postAuthSetup's first step: the session whose workspace is about to be read.
  beforeEach((): void => { WorkspaceService.setConnectionId(7n); });

  it.each<[string, Loading]>([
    ['the node list', { workspace: false, nodes: true }],
    ['the workspace', { workspace: true, nodes: false }],
  ])('keeps an open menu open while %s is read again', (_what: string, refreshing: Loading) => {
    const { rerender } = render(shell(stateWith(true, { workspace: false, nodes: false })));
    const item: HTMLElement = screen.getByTestId('account-menu-settings');

    rerender(shell(stateWith(true, refreshing)));
    expect(screen.queryByTestId('account-menu-settings'), 'the refresh took the workspace off the screen').toBe(item);

    rerender(shell(stateWith(true, { workspace: false, nodes: false })));
    expect(screen.getByTestId('account-menu-settings')).toBe(item);
  });

  it('starts from the spinner when another session reads (an account switch)', () => {
    const { rerender } = render(shell(stateWith(true, { workspace: false, nodes: false })));
    expect(screen.getByTestId('account-menu-settings')).toBeTruthy();
    WorkspaceService.setConnectionId(8n);
    rerender(shell(stateWith(true, { workspace: true, nodes: false })));
    expect(screen.queryByTestId('account-menu-settings'), "the first account's workspace stayed up while the second loaded").toBeNull();
  });

  it('still shows the spinner before the workspace has ever been read', () => {
    render(shell(stateWith(false, { workspace: true, nodes: false })));
    expect(screen.queryByTestId('account-menu-settings')).toBeNull();
  });
});
