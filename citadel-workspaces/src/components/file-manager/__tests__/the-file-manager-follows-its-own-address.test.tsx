/**
 * The file manager reads its place from an address and writes it back there: the page's, or a
 * desktop window's own. Real: the place hook, the location codec, the router. Nothing is mocked.
 */
import { describe, expect, it } from 'vitest';
import { act, renderHook, type RenderHookResult } from '@testing-library/react';
import { useCallback, type ReactNode } from 'react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { useExplorerNav, type ExplorerNav } from '@/components/desktop/explorer/use-explorer-nav';
import { MY_FILES, folderPlace, type ExplorerPlace } from '@/lib/explorer/place';
import { WindowAddressProvider } from '../file-manager-address';
import { useFileManagerPlace, type FileManagerPlace } from '../useFileManagerPlace';

interface Seen { place: FileManagerPlace; page: string; nav: ExplorerNav | null }
let nav: ExplorerNav | null = null;
const useSeen = (): Seen => ({ place: useFileManagerPlace(7n), page: useLocation().search, nav });

function Window({ start, moves, children }: { start: ExplorerPlace; moves: ExplorerPlace[]; children: ReactNode }): JSX.Element {
  nav = useExplorerNav(start, 7n, useCallback((place: ExplorerPlace): void => { moves.push(place); }, [moves]));
  return <WindowAddressProvider address={nav.address}>{children}</WindowAddressProvider>;
}
function inWindow(start: ExplorerPlace, moves: ExplorerPlace[]): RenderHookResult<Seen, unknown> {
  return renderHook(useSeen, { wrapper: ({ children }: { children: ReactNode }): JSX.Element => (
    <MemoryRouter initialEntries={['/workspace?nodeId=n1&tab=desktop']}><Window start={start} moves={moves}>{children}</Window></MemoryRouter>
  ) });
}
const PEER: bigint = 18446744073709551557n;

describe('the file manager in a window', () => {
  it('opens folders and storages in its own address and leaves the page where it was', () => {
    const moves: ExplorerPlace[] = [];
    const { result } = inWindow(MY_FILES, moves);
    expect(result.current.place.storage).toEqual({ kind: 'server' });
    act((): void => result.current.place.openFolder('/Plans'));
    expect(result.current.place.path).toBe('/Plans');
    act((): void => result.current.place.openStorage({ kind: 'peer', cid: PEER }));
    expect(result.current.place.storage).toEqual({ kind: 'peer', cid: PEER });
    expect(result.current.place.path).toBe('/');
    expect(result.current.page).toBe('?nodeId=n1&tab=desktop');
    expect(moves).toEqual([folderPlace({ kind: 'server' }, '/Plans'), folderPlace({ kind: 'peer', cid: PEER }, '/')]);
  });

  it('starts where it was left, and goes back and forward through every place it visited', () => {
    const { result } = inWindow(folderPlace({ kind: 'server' }, '/Plans'), []);
    expect(result.current.place.path).toBe('/Plans');
    expect(result.current.nav?.back).toBeNull();
    act((): void => result.current.place.openFolder('/Plans/Q1'));
    act((): void => result.current.nav?.go({ kind: 'people' }));
    // A list the file manager does not have: it stays where it was.
    expect(result.current.place.path).toBe('/Plans/Q1');
    act((): void => result.current.nav?.back?.());
    act((): void => result.current.nav?.back?.());
    expect(result.current.place.path).toBe('/Plans');
    act((): void => result.current.nav?.forward?.());
    expect(result.current.place.path).toBe('/Plans/Q1');
  });
});

describe('the file manager as the page', () => {
  it('writes its place to the page address', () => {
    const { result } = renderHook(useSeen, { wrapper: ({ children }: { children: ReactNode }): JSX.Element => <MemoryRouter initialEntries={['/workspace']}>{children}</MemoryRouter> });
    act((): void => result.current.place.openFolder('/Plans'));
    expect(result.current.place.path).toBe('/Plans');
    expect(new URLSearchParams(result.current.page).get('path')).toBe('/Plans');
  });
});
