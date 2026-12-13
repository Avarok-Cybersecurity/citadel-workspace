/**
 * The FILES list shows a file pulled out of RE-VFS storage.
 *
 * It listed completed incoming P2P transfers only, so a pull that had landed in
 * the agent's data dir left it saying "No downloaded files yet".
 *
 * Stubbed at I/O boundaries only: the IndexedDB helpers (an in-memory map),
 * which session this tab is, and the peer list's network fetch. The history,
 * the section, its event subscription and the mapping are the real ones.
 */
import { describe, it, expect, vi } from 'vitest';
import { render, screen, act } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, useLocation } from 'react-router-dom';
import type { ReactNode } from 'react';

const kv: Map<string, unknown> = new Map();
vi.mock('@/lib/storage-utils', async (importOriginal: () => Promise<Record<string, unknown>>) => ({
  ...(await importOriginal()),
  dbGet: async (_store: string, key: string): Promise<unknown> => kv.get(key),
  dbPut: async (_store: string, key: string, value: unknown): Promise<void> => { kv.set(key, value); },
}));
vi.mock('@/lib/p2p/current-cid', () => ({ getCurrentCid: async (): Promise<bigint> => 7n }));
// One stable answer, as the real hook gives between fetches: a fresh [] per
// render re-creates the section's loader every render.
const noPeers: { registeredPeers: never[]; isLoading: boolean } = { registeredPeers: [], isLoading: false };
vi.mock('@/hooks/use-registered-peers', () => ({ useRegisteredPeers: (): typeof noPeers => noPeers }));
vi.mock('@/components/shared/confirm-dialog', () => ({ useConfirm: () => async (): Promise<boolean> => true }));
vi.mock('@/components/ui/sidebar', () => {
  const Pass = ({ children, ...rest }: { children?: ReactNode; 'data-testid'?: string }): JSX.Element => <div data-testid={rest['data-testid']}>{children}</div>;
  const Button = ({ children, onClick, ...rest }: { children?: ReactNode; onClick?: () => void; 'data-testid'?: string }): JSX.Element =>
    <button onClick={onClick} data-testid={rest['data-testid']}>{children}</button>;
  return { SidebarGroup: Pass, SidebarGroupContent: Pass, SidebarGroupLabel: Pass, SidebarMenu: Pass, SidebarMenuItem: Pass, SidebarMenuButton: Button };
});

const { FilesSection } = await import('../FilesSection');
const { revfsDownloadHistory } = await import('@/lib/revfs/download-history');
const { AppStoreHost } = await import('@/components/citadel-apps/store/AppStoreHost');

/** Where the router is, for a row that goes somewhere. */
function Where(): JSX.Element {
  const { pathname, search } = useLocation();
  return <output data-testid="where">{pathname}{search}</output>;
}

describe('the top of the sidebar', () => {
  it('is three rows, Home, Files and Apps, with no heading and no "nothing yet" row', async () => {
    render(<MemoryRouter initialEntries={['/workspace?nodeId=space-1']}><FilesSection /><Where /></MemoryRouter>);
    const section: HTMLElement = await screen.findByTestId('files-section');
    expect(Array.from(section.querySelectorAll('button')).map((b: Element): string => b.textContent ?? '')).toEqual(['Home', 'Files', 'Apps']);
    expect(section).not.toHaveTextContent(/FILES|No downloaded files/);
  });

  it('Apps opens the App Store page in place of the space (control: before the click, the space is on screen)', async () => {
    render(<MemoryRouter initialEntries={['/workspace?nodeId=space-1']}><FilesSection /><AppStoreHost /><Where /></MemoryRouter>);
    expect(screen.getByTestId('where')).toHaveTextContent('/workspace?nodeId=space-1');
    await userEvent.click(await screen.findByTestId('sidebar-apps'));
    expect(screen.getByTestId('where')).toHaveTextContent(/^\/workspace\?section=apps$/);
  });

  it('Home opens the workspace itself', async () => {
    render(<MemoryRouter initialEntries={['/workspace?nodeId=space-1']}><FilesSection /><Where /></MemoryRouter>);
    await userEvent.click(await screen.findByTestId('sidebar-home'));
    expect(screen.getByTestId('where')).toHaveTextContent(/^\/workspace(\?nodeId=workspace-root)?$/);
  });

  it('lists a RE-VFS download under Files as soon as it is recorded', async () => {
    render(<MemoryRouter><FilesSection /></MemoryRouter>);
    await screen.findByTestId('files-section');
    expect(screen.queryByText('notes.txt')).toBeNull();

    await act(async (): Promise<void> => {
      await revfsDownloadHistory.record(7n, {
        id: 'revfs:f1', fileName: 'notes.txt', fileSize: 12, fileType: 'text/plain',
        savedTo: '/data/transfers/2/notes.txt', sourceCid: 2n, sourceLabel: 'Bob Brown Storage', downloadedAt: 1,
      });
    });

    expect(await screen.findByText('notes.txt')).toBeInTheDocument();
  });
});
