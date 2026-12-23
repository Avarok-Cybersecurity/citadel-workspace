/**
 * Under the Files row: the files this account opened last, newest first, at most RECENT_FILES_SHOWN,
 * each saying whose storage it is in. A row opens the file at its address in the file manager (its
 * storage and path), and a file can be taken off the list. With none, there is no row at all.
 *
 * Stubbed at I/O boundaries only, and why: the IndexedDB helpers (jsdom has none; a Map that stores
 * through structuredClone, as IndexedDB does), which session this tab is (read from IndexedDB and
 * the agent), the peer list (fetched from the agent), the confirm dialog, and Web Locks (jsdom has
 * none; one window needs no turn-taking). The opens are recorded
 * through the page's real recordOpen, store and hook.
 */
import { beforeEach, describe, it, expect, vi } from 'vitest';
import { render, screen, act, within, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, useLocation } from 'react-router-dom';
import type { ReactNode } from 'react';
import type { ExclusiveLocks } from '@/lib/storage/web-locks';

const kv: Map<string, unknown> = new Map();
vi.mock('@/lib/storage-utils', async (importOriginal: () => Promise<Record<string, unknown>>) => ({
  ...(await importOriginal()),
  dbGet: async (_store: string, key: string): Promise<unknown> => structuredClone(kv.get(key)),
  dbPut: async (_store: string, key: string, value: unknown): Promise<void> => { kv.set(key, structuredClone(value)); },
}));
vi.mock('@/lib/storage/web-locks', () => ({ webLocks: (): ExclusiveLocks => ({ run: <T,>(_name: string, step: () => Promise<T>): Promise<T> => step() }) }));
vi.mock('@/lib/p2p/current-cid', () => ({ getCurrentCid: async (): Promise<bigint> => 7n }));
// One stable answer, as the real hook gives between fetches.
const peers: { registeredPeers: { cid: string; username: string; displayName: string }[]; isLoading: boolean } = {
  registeredPeers: [{ cid: '4', username: 'dana', displayName: 'Dana E' }], isLoading: false,
};
vi.mock('@/hooks/use-registered-peers', () => ({ useRegisteredPeers: (): typeof peers => peers }));
vi.mock('@/components/shared/confirm-dialog', () => ({ useConfirm: () => async (): Promise<boolean> => true }));
vi.mock('@/components/ui/sidebar', () => {
  type Props = { children?: ReactNode; 'data-testid'?: string; 'aria-label'?: string };
  const Pass = ({ children, ...rest }: Props): JSX.Element => <div data-testid={rest['data-testid']} aria-label={rest['aria-label']}>{children}</div>;
  const Button = ({ children, onClick, ...rest }: Props & { onClick?: () => void }): JSX.Element =>
    <button onClick={onClick} data-testid={rest['data-testid']} aria-label={rest['aria-label']}>{children}</button>;
  return { SidebarGroup: Pass, SidebarGroupContent: Pass, SidebarGroupLabel: Pass, SidebarMenu: Pass, SidebarMenuItem: Pass, SidebarMenuButton: Button };
});

const { FilesSection } = await import('../FilesSection');
const { recordOpen } = await import('@/lib/recent-files/page-recent-files');
const { RECENT_FILES_SHOWN } = await import('@/lib/recent-files/recent-file');
const { parseFileManagerLocation } = await import('@/lib/file-manager-location');

function Where(): JSX.Element {
  const { pathname, search } = useLocation();
  return <output data-testid="where">{pathname}{search}</output>;
}

const ME: bigint = 7n;
const DANA = { kind: 'peer', cid: 4n } as const;
/** A peer the roster does not know (yet, or any more). */
const PRIYA = { kind: 'peer', cid: 5n } as const;
const SERVER = { kind: 'server' } as const;
let n: number = 0;
/** A path no other test opened: the page's store counts one file reported twice in a moment once. */
const fresh = (name: string): string => `/t${(n += 1)}/${name}`;

async function opened(account: bigint, target: typeof DANA | typeof PRIYA | typeof SERVER, path: string, peerName: string | null = null): Promise<void> {
  await act(async (): Promise<void> => {
    recordOpen(account, { target, path, name: path.slice(path.lastIndexOf('/') + 1), peerName, app: 'docs' });
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

const rows = (): string[] => within(screen.getByTestId('recent-files')).getAllByRole('button')
  .map((b: HTMLElement): string => b.getAttribute('aria-label') ?? '').filter((l: string): boolean => !l.startsWith('Remove'));

beforeEach(() => { kv.clear(); });

describe('Files, and the files opened last under it', () => {
  it('is one row, Files, when nothing was opened: no heading and no placeholder', async () => {
    render(<MemoryRouter><FilesSection /></MemoryRouter>);
    const section: HTMLElement = await screen.findByTestId('files-section');
    expect(Array.from(section.querySelectorAll('button')).map((b: Element): string => b.textContent ?? '')).toEqual(['Files']);
    expect(screen.queryByTestId('recent-files')).toBeNull();
  });

  it('lists a file as soon as it is opened, inside the Files row, saying whose storage it is in', async () => {
    render(<MemoryRouter><FilesSection /></MemoryRouter>);
    await opened(ME, DANA, fresh('Q3.docx'));
    const row: HTMLElement = await screen.findByRole('button', { name: "Q3.docx, Dana E's files" });
    expect(screen.getByTestId('file-manager-button').parentElement).toContainElement(row);
    expect(row.querySelector('[data-testid^="member-avatar-"]')).not.toBeNull();
  });

  it("names a peer by the roster, and by the name the file manager showed when the roster does not know them", async () => {
    render(<MemoryRouter><FilesSection /></MemoryRouter>);
    await opened(ME, DANA, fresh('a.docx'), 'Dana (as opened)');
    await opened(ME, PRIYA, fresh('b.docx'), 'Priya Raman');
    expect(await screen.findByRole('button', { name: "a.docx, Dana E's files" })).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: "b.docx, Priya Raman's files" })).toBeInTheDocument();
  });

  it('says a file on the server is yours', async () => {
    render(<MemoryRouter><FilesSection /></MemoryRouter>);
    await opened(ME, SERVER, fresh('plan.pdf'));
    expect(await screen.findByRole('button', { name: 'plan.pdf, your files' })).toBeInTheDocument();
  });

  it(`shows the ${RECENT_FILES_SHOWN} opened last, newest first`, async () => {
    render(<MemoryRouter><FilesSection /></MemoryRouter>);
    const names: string[] = Array.from({ length: RECENT_FILES_SHOWN + 2 }, (_: unknown, i: number): string => `f${i}.txt`);
    for (const name of names) {
      await opened(ME, SERVER, fresh(name));
      // Wall-clock order: each open after the last.
      await act(async (): Promise<void> => { await new Promise((resolve) => setTimeout(resolve, 2)); });
    }
    await screen.findByRole('button', { name: `f${RECENT_FILES_SHOWN + 1}.txt, your files` });
    expect(rows()).toEqual(names.slice(2).reverse().map((name: string): string => `${name}, your files`));
  });

  it("does not show another account's files", async () => {
    render(<MemoryRouter><FilesSection /></MemoryRouter>);
    await opened(8n, SERVER, fresh('theirs.txt'));
    await opened(ME, SERVER, fresh('mine.txt'));
    await screen.findByRole('button', { name: 'mine.txt, your files' });
    expect(screen.queryByRole('button', { name: /theirs\.txt/ })).toBeNull();
  });

  it('opens the file at its storage and path in the file manager', async () => {
    render(<MemoryRouter initialEntries={['/workspace?nodeId=space-1']}><FilesSection /><Where /></MemoryRouter>);
    const path: string = fresh('Q3.docx');
    await opened(ME, DANA, path);
    await userEvent.click(await screen.findByRole('button', { name: "Q3.docx, Dana E's files" }));
    // The row navigates once mayLeaveEditor has answered, which can be after the click resolves:
    // reading the location at once saw the starting URL on a loaded runner (#542).
    const params: URLSearchParams = await waitFor((): URLSearchParams => {
      const where: string = screen.getByTestId('where').textContent ?? '';
      expect(where.startsWith('/workspace?')).toBe(true);
      const search: URLSearchParams = new URLSearchParams(where.slice(where.indexOf('?')));
      expect(search.get('section')).toBe('files');
      return search;
    });
    expect(parseFileManagerLocation(params)).toMatchObject({ storage: { kind: 'peer', cid: 4n }, path, recent: false });
  });

  it('takes a file off the list, and only that one', async () => {
    render(<MemoryRouter><FilesSection /></MemoryRouter>);
    await opened(ME, SERVER, fresh('keep.txt'));
    await opened(ME, SERVER, fresh('gone.txt'));
    await userEvent.click(await screen.findByRole('button', { name: 'Remove gone.txt from recent files' }));
    await vi.waitFor(() => { expect(screen.queryByRole('button', { name: 'gone.txt, your files' })).toBeNull(); });
    expect(rows()).toEqual(['keep.txt, your files']);
  });
});
