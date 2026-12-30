/**
 * The file manager reads its place from an address and writes it back there: the page's, or a
 * desktop window's own. Real: the place hook, the location codec, the router. Nothing is mocked.
 */
import { describe, expect, it } from 'vitest';
import { act, renderHook, type RenderHookResult } from '@testing-library/react';
import type { ReactNode } from 'react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { WindowAddressProvider, searchOf } from '../file-manager-address';
import { useFileManagerPlace, type FileManagerPlace } from '../useFileManagerPlace';

interface Seen { place: FileManagerPlace; page: string }
const useSeen = (): Seen => ({ place: useFileManagerPlace(7n), page: useLocation().search });

function inWindow(initialSearch: string, moves: string[]): RenderHookResult<Seen, unknown> {
  return renderHook(useSeen, { wrapper: ({ children }: { children: ReactNode }): JSX.Element => (
    <MemoryRouter initialEntries={['/workspace?nodeId=n1&tab=desktop']}>
      <WindowAddressProvider initialSearch={initialSearch} onMove={(search: string): void => { moves.push(search); }}>{children}</WindowAddressProvider>
    </MemoryRouter>
  ) });
}

describe('the file manager in a window', () => {
  it('opens folders and storages in its own address and leaves the page where it was', () => {
    const moves: string[] = [];
    const { result } = inWindow('', moves);
    expect(result.current.place.storage).toEqual({ kind: 'server' });
    act((): void => result.current.place.openFolder('/Plans'));
    expect(result.current.place.path).toBe('/Plans');
    act((): void => result.current.place.openStorage({ kind: 'peer', cid: 18446744073709551557n }));
    expect(result.current.place.storage).toEqual({ kind: 'peer', cid: 18446744073709551557n });
    expect(result.current.place.path).toBe('/');
    expect(result.current.page).toBe('?nodeId=n1&tab=desktop');
    expect(moves).toHaveLength(2);
    expect(new URLSearchParams(moves[1]).get('peer_id')).toBe('18446744073709551557');
  });

  it('starts where it was left, and goes back through the folders it visited', () => {
    const { result } = inWindow('?peer_id=server&path=%2FPlans', []);
    expect(result.current.place.path).toBe('/Plans');
    expect(result.current.place.back).toBeNull();
    act((): void => result.current.place.openFolder('/Plans/Q1'));
    act((): void => result.current.place.back?.());
    expect(result.current.place.path).toBe('/Plans');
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

describe('a window keeps the query of an address', () => {
  it('and nothing of its path', () => {
    expect(searchOf('/workspace?peer_id=server&path=%2F')).toBe('?peer_id=server&path=%2F');
    expect(searchOf('/workspace')).toBe('');
  });
});
