/**
 * A space's bar has one "…" and nothing in it competes with the page: Edit, Share and Settings
 * are its rows. Before, Edit was an outlined button beside three icons, and the tab row
 * under it had a second "…" of its own.
 *
 * MOCKS, and why: the permission answer, which is the server's (as in edit-waits-for-a-known-answer).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { WorkspaceProvider, type WorkspaceState } from '@/contexts/WorkspaceContext';
import { ConfirmDialogProvider } from '@/components/shared/confirm-dialog';
import type { UsePermissionResult } from '@/hooks/use-permission-result';

const h: { result: Omit<UsePermissionResult, 'refresh'> } = vi.hoisted(() => ({
  result: { allowed: true, loading: false, unanswered: false, answered: true, reason: null } as Omit<UsePermissionResult, 'refresh'>,
}));
vi.mock('@/hooks/use-permission', () => ({
  usePermission: (): UsePermissionResult => ({ ...h.result, refresh: async (): Promise<void> => {} }),
}));

import { BaseOffice } from '../BaseOffice';

const NODE: string = 'space-1';

function renderSpace(): void {
  const state: WorkspaceState = {
    members: {}, nodes: { [NODE]: { id: NODE, name: 'Engineering', mdx_content: '# Hi' } },
    loading: { workspace: false, members: false, nodes: false }, messages: { byPeer: {} }, typing: { peerIds: [], lastUpdated: 0 },
  } as unknown as WorkspaceState;
  render(
    <MemoryRouter><ConfirmDialogProvider><WorkspaceProvider state={state}>
      <BaseOffice title="Engineering" getInitialContent={(): string => '# Hi'} nodeId={NODE} />
    </WorkspaceProvider></ConfirmDialogProvider></MemoryRouter>,
  );
}

beforeEach((): void => { h.result = { allowed: true, loading: false, unanswered: false, answered: true, reason: null }; });
afterEach(cleanup);

describe('a space\'s bar', () => {
  it('draws one menu button and no Edit, Share or Settings button of its own', () => {
    renderSpace();
    const bar: HTMLElement = screen.getByTestId('office-header-actions');
    expect(bar.querySelectorAll('button')).toHaveLength(1);
    expect(screen.getByTestId('office-more')).toHaveAccessibleName('More actions');
  });

  it('offers Edit, Share and Settings in that menu, and no way to the direct messages, which are not this space\'s', async () => {
    renderSpace();
    await userEvent.click(screen.getByTestId('office-more'));
    const rows: string[] = screen.getAllByRole('menuitem').map((row: HTMLElement): string => row.textContent ?? '');
    // Then the open tab's own rows (tabs/TabMenu), under a separator.
    expect(rows.slice(0, 3)).toEqual(['Edit', 'Share Engineering', 'Settings']);
    expect(rows).not.toContain('Messages');
    expect(screen.getByTestId('office-edit-content')).not.toHaveAttribute('aria-disabled');
  });

  it('says why Edit cannot be used, in the row itself', async () => {
    h.result = { allowed: false, loading: false, unanswered: false, answered: true, reason: 'Your role (Member) does not include Edit Content' };
    renderSpace();
    await userEvent.click(screen.getByTestId('office-more'));
    const edit: HTMLElement = screen.getByTestId('office-edit-content');
    expect(edit).toHaveAttribute('aria-disabled', 'true');
    expect(edit).toHaveTextContent('Your role (Member) does not include Edit Content');
  });
});
