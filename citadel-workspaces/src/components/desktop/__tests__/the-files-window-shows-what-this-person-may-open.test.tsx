/**
 * The Files window over the file manager's own storages and actions: what stands in its lists is
 * what they hold, and what is done there reaches them.
 *
 * Mocked: `useRegisteredPeers` and `getCurrentCid` query the agent, the two tree hooks open RE-VFS
 * sessions, and `revfsService`'s two readers ask the agent for a list. Real: the window, its
 * places, its address, the file manager's hook, its rules and its actions.
 */
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { RevfsFileState, type RevfsNode } from '@/types/revfs-types';

interface Agent { own: unknown; adas: unknown; move: Mock; rename: Mock }
const agent: Agent = vi.hoisted((): Agent => ({ own: null, adas: null, move: vi.fn(async (): Promise<boolean> => true), rename: vi.fn(async (): Promise<boolean> => true) }));
const treeOf = (tree: unknown): Record<string, unknown> => {
  const ok = (): Promise<boolean> => Promise.resolve(true);
  return {
    tree, loading: false, error: null, storageUsed: 0, storageQuota: 0, storageOffer: { kind: 'offered' }, mkdir: ok, rmdir: ok, uploadFile: ok, downloadFile: (): Promise<undefined> => Promise.resolve(undefined),
    removeFile: ok, rename: agent.rename, move: agent.move, copy: ok, refresh: (): Promise<void> => Promise.resolve(), pendingPaths: new Set<string>(),
  };
};
vi.mock('@/hooks/use-registered-peers', () => {
  const answer: Record<string, unknown> = { registeredPeers: [{ cid: '42', username: 'ada', displayName: 'Ada Lovelace', isOnline: true, isConnected: true, connectionPath: null }], isLoading: false, refreshPeers: (): Promise<void> => Promise.resolve() };
  return { useRegisteredPeers: (): Record<string, unknown> => answer };
});
vi.mock('@/lib/p2p/current-cid', () => ({ getCurrentCid: (): Promise<bigint> => Promise.resolve(7n) }));
vi.mock('@/hooks/useRevfsTree', () => {
  let own: Record<string, unknown> | null = null;
  let adas: Record<string, unknown> | null = null;
  return { useServerRevfsTree: (): Record<string, unknown> => (own ??= treeOf(agent.own)), useRevfsTree: (): Record<string, unknown> => (adas ??= treeOf(agent.adas)) };
});

import { ConfirmDialogProvider } from '@/components/shared/confirm-dialog';
import { PromptDialogProvider } from '@/components/shared/prompt-dialog';
import type { MapNode } from '@/lib/desktop/desk-map';
import { mapOf } from '@/lib/desktop/page-map';
import { revfsService } from '@/lib/revfs';
import { WORKSPACE_ROOT_ID } from '@/lib/workspace-constants';
import { domainNode } from '@/components/layout/sidebar/__tests__/render-hierarchy';
import { DeskPortsProvider, type DeskMap, type DeskPorts, type FilesDesk } from '../desk-ports';
import { FilesWindow } from '../FilesWindow';
import { PAGE_DESK_PORTS } from '../desk-ports-page';

const WHEN: number = new Date(2026, 11, 1, 9, 0).getTime();
const dir = (path: string, children: RevfsNode[]): RevfsNode => ({ name: path === '/' ? '/' : path.slice(path.lastIndexOf('/') + 1), type: 'directory', path, createdAt: WHEN, updatedAt: WHEN, children });
const file = (path: string, fileState: RevfsFileState): RevfsNode => ({
  name: path.slice(path.lastIndexOf('/') + 1), type: 'file', path, createdAt: WHEN, updatedAt: WHEN, fileState,
  fileMetadata: { fileId: path, fileName: path.slice(path.lastIndexOf('/') + 1), fileSize: 2_048, fileType: '', virtualDirectory: '/', uploadedByCid: 7n },
});
agent.own = dir('/', [dir('/Plans', [file('/Plans/q1.txt', RevfsFileState.ServerStored)]), file('/notes.txt', RevfsFileState.ServerStored)]);
agent.adas = dir('/', [file('/girders.pdf', RevfsFileState.Remote)]);

/** What this person may see of the organisation: the tree has nothing else to give, and the workspace is not in it. */
const ORGANISATION: (id: string) => MapNode | null = mapOf({ ops: domainNode('ops', WORKSPACE_ROOT_ID, 'Office', [], 'Operations') }, 'Halden Works');
const goTo: Mock = vi.fn();
const MAP: DeskMap = { node: ORGANISATION, goTo };
const PORTS: DeskPorts = { ...PAGE_DESK_PORTS, recentFiles: { ...PAGE_DESK_PORTS.recentFiles, list: (): Promise<[]> => Promise.resolve([]), subscribe: () => (): void => {} }, useMap: () => MAP };

beforeEach((): void => {
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(900);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(600);
  vi.spyOn(revfsService, 'getServerTree').mockResolvedValue(agent.own as RevfsNode);
  vi.spyOn(revfsService, 'getTree').mockResolvedValue(agent.adas as RevfsNode);
});
afterEach((): void => { cleanup(); vi.restoreAllMocks(); agent.move.mockClear(); agent.rename.mockClear(); });

async function openWindow(): Promise<{ folders: Mock; stood: string[] }> {
  const folders: Mock = vi.fn();
  const stood: string[] = [];
  const desk: FilesDesk = {
    openers: [], makerOf: (): null => null, open: (): void => undefined,
    cardFor: (path: string): (() => void) | null => (path.endsWith('.txt') ? (): void => { stood.push(path); } : null),
  };
  render(
    <MemoryRouter initialEntries={['/workspace?nodeId=ops']}><ConfirmDialogProvider><PromptDialogProvider><DeskPortsProvider value={PORTS}>
      <FilesWindow account={7n} spaceId="ops" folder={null} onFolder={folders} ask={null} onAsked={(): void => undefined} desk={desk} />
    </DeskPortsProvider></PromptDialogProvider></ConfirmDialogProvider></MemoryRouter>,
  );
  await waitFor((): void => { expect(names()).toEqual(['Plans', 'notes.txt']); });
  return { folders, stood };
}
const names = (): (string | null)[] => screen.queryAllByTestId('files-entry').map((el: HTMLElement): string | null => el.getAttribute('data-key')?.split('/').pop() ?? null).sort();
const row = (name: string): HTMLElement => within(screen.getByTestId('files-list')).getByText(name).closest('[data-testid="files-entry"]') as HTMLElement;
const place = (name: string): HTMLElement => within(screen.getByTestId('files-places')).getByText(name);

describe('the Files window', () => {
  it('opens a folder with two clicks, remembers it, and shows its path', async () => {
    const { folders } = await openWindow();
    fireEvent.doubleClick(row('Plans'));
    await waitFor((): void => expect(names()).toEqual(['q1.txt']));
    expect(folders).toHaveBeenLastCalledWith({ storage: { kind: 'server' }, path: '/Plans' });
    expect(screen.getByTestId('files-path').textContent).toContain('My filesPlans');
  });

  it('lists the people a folder is shared with, and what that folder holds', async () => {
    await openWindow();
    fireEvent.click(place('Shared'));
    expect(row('Ada Lovelace').textContent).toContain('Connected');
    fireEvent.doubleClick(row('Ada Lovelace'));
    await waitFor((): void => expect(names()).toEqual(['girders.pdf']));
  });

  it('walks the spaces this person may see, and leads to one', async () => {
    await openWindow();
    fireEvent.click(place('Halden Works'));
    expect(row('Operations').textContent).toContain('Space');
    fireEvent.click(screen.getByRole('button', { name: 'Go to Halden Works' }));
    expect(goTo).toHaveBeenCalledWith(WORKSPACE_ROOT_ID);
  });

  it('renames through the file manager', async () => {
    await openWindow();
    fireEvent.click(row('notes.txt'));
    fireEvent.keyDown(screen.getByTestId('files-list'), { key: 'F2' });
    const field: HTMLElement = within(row('Plans').parentElement as HTMLElement).getByRole('textbox');
    fireEvent.change(field, { target: { value: 'minutes.txt' } });
    await act(async (): Promise<void> => { fireEvent.keyDown(field, { key: 'Enter' }); });
    expect(agent.rename).toHaveBeenCalledTimes(1);
    expect(agent.rename.mock.calls[0].slice(0, 2)).toEqual(['/notes.txt', 'minutes.txt']);
  });

  it('stands a file of this person\'s own on the desktop, and none of a folder shared with them', async () => {
    const { stood } = await openWindow();
    fireEvent.contextMenu(row('Plans'));
    expect(screen.queryByTestId('vfs-as-widget')).toBeNull();
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    fireEvent.contextMenu(row('notes.txt'));
    fireEvent.click(await screen.findByTestId('vfs-as-widget'));
    expect(stood).toEqual(['/notes.txt']);
  });

  it('moves a dragged file into the folder it is let go on, by the file manager\'s own move', async () => {
    await openWindow();
    const dataTransfer: Record<string, unknown> = { setData: vi.fn(), getData: (): string => '', types: [], files: [], items: [], effectAllowed: 'all', dropEffect: 'none', setDragImage: vi.fn() };
    fireEvent.dragStart(row('notes.txt'), { dataTransfer });
    fireEvent.dragOver(row('Plans'), { dataTransfer });
    await act(async (): Promise<void> => { fireEvent.drop(row('Plans'), { dataTransfer }); });
    expect(agent.move).toHaveBeenCalledTimes(1);
    expect(agent.move.mock.calls[0].slice(0, 2)).toEqual(['/notes.txt', '/Plans']);
  });
});
