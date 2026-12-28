/**
 * The workspace home is edited and saved like any page, once its server stores one.
 *
 * Real: the page, the edit gate, the home's store and the events the wire handler emits.
 * Mocked: `usePermission` (it asks the server) and the two requests, at the workspace service.
 */
import { createHash } from 'node:crypto';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { WorkspaceProvider, type WorkspaceState } from '@/contexts/WorkspaceContext';
import { ConfirmDialogProvider } from '@/components/shared/confirm-dialog';
import type { DomainNode } from '@/components/layout/sidebar/tree-node-types';
import type { UsePermissionResult } from '@/hooks/use-permission-result';
import { eventEmitter } from '@/lib/event-emitter';
import { storedHome } from '@/lib/home/stored-home-device';
import WorkspaceService from '@/lib/workspace-service';
import { WORKSPACE_ROOT_ID } from '@/lib/workspace-constants';

const h: { allowed: boolean } = vi.hoisted(() => ({ allowed: true }));
vi.mock('@/hooks/use-permission', () => ({
  usePermission: (): UsePermissionResult => ({ allowed: h.allowed, loading: false, unanswered: false, answered: true, reason: null, refresh: async (): Promise<void> => {} }),
}));

import { BaseOffice } from '../BaseOffice';

const TODAY: string = 'Welcome to Acme';
const mdxContentHash = (mdx: string): string => createHash('sha256').update(mdx).digest('hex');
let cid: bigint = 100n;
let read: MockInstance<typeof WorkspaceService.getNode>;
let write: MockInstance<typeof WorkspaceService.updateNode>;

const root = (mdx: string): DomainNode => ({ id: WORKSPACE_ROOT_ID, name: 'Acme', entity_type: 'Workspace', mdx_content: mdx, mdx_content_hash: mdxContentHash(mdx) }) as unknown as DomainNode;
const serverSays = (storesHomePage: boolean): void => act((): void => { eventEmitter.emit('server:capabilities:loaded', { storesHomePage }); });
const homeArrives = (mdx: string): void => act((): void => { eventEmitter.emit('node:loaded', { node: root(mdx), connection: {} }); });
const editPage = (): HTMLElement => screen.getByRole('button', { name: 'Edit Page' });

function openHome(): void {
  const state: WorkspaceState = {
    workspace: { id: WORKSPACE_ROOT_ID, name: 'Acme', acceptedDomains: [] }, members: {}, nodes: {},
    loading: { workspace: false, members: false, nodes: false }, messages: { byPeer: {} }, typing: { peerIds: [], lastUpdated: 0 },
  } as unknown as WorkspaceState;
  const generated = (): string => TODAY;
  render(
    <MemoryRouter><ConfirmDialogProvider><WorkspaceProvider state={state}>
      <BaseOffice title="Acme" getInitialContent={generated} />
    </WorkspaceProvider></ConfirmDialogProvider></MemoryRouter>,
  );
}

beforeEach(() => {
  h.allowed = true;
  read = vi.spyOn(WorkspaceService, 'getNode').mockResolvedValue(undefined);
  write = vi.spyOn(WorkspaceService, 'updateNode').mockResolvedValue(undefined);
  cid += 1n;
  storedHome.begin(cid);
});
afterEach(() => { vi.restoreAllMocks(); });

describe('the workspace home', () => {
  it('reads as it always did until somebody saves it, and is then saved to the workspace root', async () => {
    openHome();
    serverSays(true);
    expect(read).toHaveBeenCalledWith(WORKSPACE_ROOT_ID);
    homeArrives('');
    expect(await screen.findByText(TODAY)).toBeInTheDocument();

    await userEvent.click(editPage());
    const editor: HTMLElement = screen.getByRole('textbox');
    await userEvent.clear(editor);
    await userEvent.type(editor, 'Our own words');
    await userEvent.click(screen.getByTestId('office-save-content'));
    expect(write).toHaveBeenCalledWith(WORKSPACE_ROOT_ID, { mdxContent: 'Our own words' });
    homeArrives('Our own words');
    expect(await screen.findByText('Our own words')).toBeInTheDocument();
    expect(screen.queryByText(TODAY)).toBeNull();
  });

  it('follows a colleague\'s save, but not over what is being typed', async () => {
    openHome();
    serverSays(true);
    homeArrives('First');
    expect(await screen.findByText('First')).toBeInTheDocument();
    const theirs = (mdx: string): void => act((): void => { eventEmitter.emit('node:content-updated', { nodeId: WORKSPACE_ROOT_ID, mdxContent: mdx, mdxContentHash: mdxContentHash(mdx) }); });
    theirs('Second');
    expect(await screen.findByText('Second')).toBeInTheDocument();
    await userEvent.click(editPage());
    theirs('Third');
    expect(screen.getByRole('textbox')).toHaveValue('Second');
  });

  it('shows nothing in place of a stored page that is still on its way', () => {
    openHome();
    serverSays(true);
    expect(screen.queryByText(TODAY)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Edit Page' })).toBeNull();
  });

  it('is as before with an older server, and says the server needs an update', async () => {
    openHome();
    expect(await screen.findByText(TODAY)).toBeInTheDocument();
    serverSays(false);
    expect(read).not.toHaveBeenCalled();
    expect(editPage()).toHaveAttribute('aria-disabled', 'true');
    await userEvent.click(editPage());
    expect((await screen.findAllByText(/update the server/)).length).toBeGreaterThan(0);
    expect(screen.queryByRole('textbox')).toBeNull();
  });

  it('is refused to someone who may not edit it, whatever the server stores', async () => {
    h.allowed = false;
    openHome();
    serverSays(true);
    homeArrives('First');
    await waitFor((): void => expect(editPage()).toHaveAttribute('aria-disabled', 'true'));
    await userEvent.click(editPage());
    expect((await screen.findAllByText(/can't edit this page\. Ask an admin/)).length).toBeGreaterThan(0);
  });
});
