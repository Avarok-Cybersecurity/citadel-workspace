/**
 * Search is one field in the top bar, reachable by Ctrl or ⌘ K from anywhere. Typing finds spaces,
 * people, files on this device and actions; Enter or a click goes there and closes it. Nothing about
 * messages is shown until messages can be searched.
 *
 * MOCKS, and why: the contact list and the device's files, which are the agent's to answer.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { WorkspaceProvider, type WorkspaceState } from '@/contexts/WorkspaceContext';
import { ConfirmDialogProvider } from '@/components/shared/confirm-dialog';

vi.mock('@/hooks/use-registered-peers', () => ({ useRegisteredPeers: (): { registeredPeers: never[] } => ({ registeredPeers: [] }) }));
vi.mock('@/components/layout/sidebar/use-downloaded-files', () => ({
  useDownloadedFiles: (): { id: string; name: string; provenance: string }[] => [{ id: 'f1', name: 'east-restarts-notes.pdf', provenance: 'Sent by Priya Raman' }],
}));

import { TopBarSearch } from '../TopBarSearch';

const space = (id: string, parent: string, name: string): Record<string, unknown> => ({ id, parent_id: parent, name, entity_type: { Child: 'Space' } });
const STATE: WorkspaceState = {
  workspace: { id: 'workspace-root', name: 'Tidewater Labs' },
  nodes: { eng: space('eng', 'workspace-root', 'Engineering'), rel: space('rel', 'eng', 'Platform reliability') },
  members: { priya: { id: 'priya', username: 'priya', displayName: 'Priya Raman' } },
  currentUser: { id: 'mara', username: 'mara', name: 'Mara Lindqvist' },
  loading: { workspace: false, members: false, nodes: false }, messages: { byPeer: {} }, typing: { peerIds: [], lastUpdated: 0 },
} as unknown as WorkspaceState;

function Where(): JSX.Element {
  const { pathname, search } = useLocation();
  return <output data-testid="where">{pathname}{search}</output>;
}

function open(): void {
  render(
    <MemoryRouter initialEntries={['/workspace?nodeId=eng']}><ConfirmDialogProvider><WorkspaceProvider state={STATE}>
      <TopBarSearch /><Where />
    </WorkspaceProvider></ConfirmDialogProvider></MemoryRouter>,
  );
}

afterEach(cleanup);

describe('search', () => {
  it('opens from its button and from Ctrl K, with the field focused', async () => {
    open();
    await userEvent.click(screen.getByRole('button', { name: 'Search' }));
    expect(screen.getByRole('combobox', { name: 'Search spaces, people, files and actions' })).toHaveFocus();
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    await userEvent.keyboard('{Control>}k{/Control}');
    expect(screen.getByRole('dialog', { name: 'Search' })).toBeInTheDocument();
  });

  it('finds a space as it is typed and goes there on Enter', async () => {
    open();
    await userEvent.keyboard('{Control>}k{/Control}');
    await userEvent.keyboard('reliab');
    const list: HTMLElement = screen.getByRole('listbox');
    expect(within(list).getByRole('option', { name: /Platform reliability/ })).toHaveAttribute('aria-selected', 'true');
    await userEvent.keyboard('{Enter}');
    // Guarded navigation lands after the event that asked for it (mayLeaveEditor awaits first): #542.
    await waitFor((): void => { expect(screen.getByTestId('where')).toHaveTextContent('/workspace?nodeId=rel'); });
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('moves through the results with the arrow keys, and a click picks one', async () => {
    open();
    await userEvent.keyboard('{Control>}k{/Control}');
    const options = (): HTMLElement[] => screen.getAllByRole('option');
    expect(options()[0]).toHaveAttribute('aria-selected', 'true');
    await userEvent.keyboard('{ArrowDown}');
    expect(options()[1]).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('combobox')).toHaveAttribute('aria-activedescendant', options()[1].id);
    await userEvent.click(screen.getByRole('option', { name: 'Open files' }));
    // Guarded navigation lands after the event that asked for it (mayLeaveEditor awaits first): #542.
    await waitFor((): void => { expect(screen.getByTestId('where')).toHaveTextContent(/section=files/); });
  });

  it('lists people and files, says so when nothing matches, and never mentions messages it cannot search', async () => {
    open();
    await userEvent.keyboard('{Control>}k{/Control}');
    await userEvent.keyboard('r');
    expect(screen.getAllByRole('group').map((g: HTMLElement): string | null => g.getAttribute('aria-label'))).toEqual(['Spaces', 'People', 'Files', 'Actions']);
    expect(screen.getByRole('option', { name: /east-restarts-notes\.pdf/ })).toBeInTheDocument();
    await userEvent.keyboard('zzzz');
    expect(screen.getByRole('status')).toHaveTextContent('Nothing matches “rzzzz”.');
    expect(screen.getByRole('dialog')).not.toHaveTextContent(/message/i);
  });
});
