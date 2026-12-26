/**
 * Edit on an office page is offered on a known yes, and says why otherwise.
 *
 * A member whose Settings -> Permissions read "Edit Content: Denied" still got
 * an enabled Edit after a reload -- the gate treated "no answer stored yet" as
 * yes -- and on a page with no node behind it, Save answered "This page is
 * still loading" forever.
 *
 * It is a button at the end of the tab row, only while the Page tab is on screen; refused, it is
 * greyed and says why to a pointer, the keyboard and a press.
 *
 * Mocked: `usePermission`, which fetches from the workspace server. The states
 * it can report are the input under test.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { WorkspaceProvider, type WorkspaceState } from '@/contexts/WorkspaceContext';
import { ConfirmDialogProvider } from '@/components/shared/confirm-dialog';
import type { DomainNode } from '@/components/layout/sidebar/tree-node-types';
import type { UsePermissionResult } from '@/hooks/use-permission-result';

const h: { result: Omit<UsePermissionResult, 'refresh'> } = vi.hoisted(() => ({
  result: { allowed: false, loading: false, unanswered: false, answered: false, reason: null } as Omit<UsePermissionResult, 'refresh'>,
}));
vi.mock('@/hooks/use-permission', () => ({
  usePermission: (): UsePermissionResult => ({ ...h.result, refresh: async (): Promise<void> => {} }),
}));

import { BaseOffice } from '../BaseOffice';

const NODE: string = 'office-1';
const REFUSED: string = "Your role (Member) can't edit this page. Ask an admin for “Edit documents”.";

function renderOffice(nodeId: string | undefined, nodesLoading: boolean = false, more: Partial<DomainNode> = {}): void {
  const state: WorkspaceState = {
    members: {},
    nodes: { [NODE]: { id: NODE, name: 'Engineering', mdx_content: '# Hi', ...more } },
    loading: { workspace: false, members: false, nodes: nodesLoading },
    messages: { byPeer: {} },
    typing: { peerIds: [], lastUpdated: 0 },
    currentUser: { role: 'Member' },
  } as unknown as WorkspaceState;
  render(
    <MemoryRouter><ConfirmDialogProvider><WorkspaceProvider state={state}>
      <BaseOffice title="Engineering" getInitialContent={(): string => '# Hi'} nodeId={nodeId} />
    </WorkspaceProvider></ConfirmDialogProvider></MemoryRouter>,
  );
}

const editPage = (): HTMLElement => screen.getByRole('button', { name: 'Edit Page' });

/** Refused, and a press says why instead of opening the editor. */
async function expectRefused(reason: string | RegExp): Promise<void> {
  expect(editPage()).toHaveAttribute('aria-disabled', 'true');
  expect(editPage()).toBeEnabled(); // aria-disabled only: it keeps the focus and the press
  await userEvent.click(editPage());
  expect((await screen.findAllByText(reason)).length).toBeGreaterThan(0);
  expect(screen.queryByRole('textbox')).toBeNull();
  expect(screen.queryByTestId('office-save-content')).toBeNull();
}

beforeEach(() => {
  h.result = { allowed: false, loading: false, unanswered: false, answered: false, reason: null };
});

describe('Edit Page on a space\'s tab row', () => {
  it('is not offered before the permission has been answered', async () => {
    renderOffice(NODE);
    await expectRefused('Checking your permissions…');
  });

  it('is not offered on a known no, and gives the reason', async () => {
    h.result = { ...h.result, answered: true, reason: 'You don\'t have the "Edit documents" permission here.' };
    renderOffice(NODE);
    await expectRefused(REFUSED);
  });

  it('is offered on a known yes', async () => {
    h.result = { ...h.result, allowed: true, answered: true };
    renderOffice(NODE);
    expect(editPage()).not.toHaveAttribute('aria-disabled');
    await userEvent.click(editPage());
    expect(screen.getByTestId('office-save-content')).toBeInTheDocument();
    // Cancel and Save stand in for it while the page is edited, and it is back after them.
    expect(screen.queryByRole('button', { name: 'Edit Page' })).toBeNull();
    await userEvent.click(screen.getByTestId('office-cancel-edit'));
    expect(editPage()).toBeInTheDocument();
  });

  it('gives its reason on keyboard focus', async () => {
    h.result = { ...h.result, answered: true, reason: 'You don\'t have the "Edit documents" permission here.' };
    renderOffice(NODE);
    for (let i: number = 0; i < 20 && document.activeElement !== editPage(); i += 1) await userEvent.tab();
    expect(editPage()).toHaveFocus();
    expect((await screen.findAllByText(REFUSED)).length).toBeGreaterThan(0);
  });

  it('is there only while the Page tab is the one on screen', async () => {
    h.result = { ...h.result, allowed: true, answered: true };
    renderOffice(NODE, false, { chat_enabled: true, chat_channel_id: 'c1' });
    expect(editPage()).toBeInTheDocument();
    await userEvent.click(screen.getByRole('tab', { name: 'Chat' }));
    expect(screen.queryByRole('button', { name: 'Edit Page' })).toBeNull();
    await userEvent.click(screen.getByRole('tab', { name: 'Page' }));
    expect(editPage()).toBeInTheDocument();
  });

  it('on a page with no node, says there is nothing to save to rather than "still loading"', async () => {
    h.result = { ...h.result, allowed: true, answered: true };
    renderOffice(undefined);
    await expectRefused(/nothing to save to/);
  });
});
